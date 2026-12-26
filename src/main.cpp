#include <Arduino.h>
#include <WiFiManager.h>
#include <AsyncTCP.h>
#include <ESPAsyncWebServer.h>
#include <FS.h>
#include <SPI.h>
#include <SD.h>
#include <Wire.h>
#include <ESPmDNS.h>
#include "movement.h"
#include "runner.h"
#include "pen.h"
#include "display.h"
#include "sdcard.h"
#include "shiftregister.h"
#include "portalhtml.h"
#include "phases/phasemanager.h"
#include "drawingareastore.h"
#include "runstore.h"
#include "chunkedupload.h"
#include "webui.h"
#include "firmwareupdate.h"
#include "AsyncJson.h"
#include "ArduinoJson.h"

AsyncWebServer server(80);

Movement *movement;
Runner *runner;
Pen *pen;
Display *display;

PhaseManager* phaseManager;

void notFound(AsyncWebServerRequest *request)
{
    request->send(404, "text/plain", "Not found");
}

void handleUpload(AsyncWebServerRequest *request, String filename, size_t index, uint8_t *data, size_t len, bool final) {
    phaseManager->getCurrentPhase()->handleUpload(request, filename, index, data, len, final);
}

void handleGetState(AsyncWebServerRequest *request) {
    phaseManager->respondWithState(request);
}

// Reading or writing the SD card for the UI while Mural draws or moves makes the motors stutter
bool rejectIfBusy(AsyncWebServerRequest *request) {
    if (runner->isRunning() || movement->isMoving()) {
        request->send(409, "text/plain", "Mural is busy");
        return true;
    }
    if (FirmwareUpdate::isInstalling()) {
        request->send(409, "text/plain", "Mural is updating its firmware");
        return true;
    }
    return false;
}

bool isBeforeSetup() {
    return strcmp(phaseManager->getCurrentPhase()->getName(), "SelectDrawingArea") == 0;
}

// Updating restarts Mural, which loses its position, so it's only offered before setup
bool rejectUnlessUpdatable(AsyncWebServerRequest *request) {
    if (rejectIfBusy(request)) return true;
    if (!isBeforeSetup()) {
        request->send(409, "text/plain", "The firmware can only be updated from the first page. Restart Mural to get back to it.");
        return true;
    }
    return false;
}

void sendFirmwareStatus(AsyncWebServerRequest *request) {
    AsyncResponseStream *response = request->beginResponseStream("application/json");
    // Browsers may otherwise reuse an answer from before the update
    response->addHeader("Cache-Control", "no-store");
    DynamicJsonBuffer jsonBuffer;
    JsonObject &root = jsonBuffer.createObject();
    FirmwareUpdate::writeStatusJson(root);
    root.printTo(*response);
    request->send(response);
}

const char *HOTSPOT_SSID = "Mural";

// Survives ESP.restart() but not a power cycle, so "use without WiFi" only applies to the next boot.
// RTC memory holds garbage after power-on, hence the magic value rather than a plain bool.
const uint32_t HOTSPOT_BOOT_MAGIC = 0x4D555241; // "MURA"
RTC_NOINIT_ATTR uint32_t hotspotBootFlag;

void setup()
{
#if defined(MURAL_BOARD_MKS_DLC32)
    // The 74HC595 driving STEP/DIR/EN powers up with random outputs; latch a safe state first.
    ShiftRegister::begin();
#endif
    delay(10);
    Serial.begin(115200);

    display = new Display();
    display->showStarting();
    Serial.println("Initialized display");

    // initialize movement right away or the motors can start creeping due to floating output
    movement = new Movement(display);
    Serial.println("Initialized steppers");

    initSdCardOrHalt(display);
    Serial.println("Initialized SD card");

    RunStore::load();
    FirmwareUpdate::begin();

    // Consume the flag so any later restart goes back to the normal WiFi flow
    bool hotspotMode = hotspotBootFlag == HOTSPOT_BOOT_MAGIC;
    hotspotBootFlag = 0;

    String ipAddress;
    if (hotspotMode) {
        Serial.println("Running without WiFi, starting hotspot");
        WiFi.mode(WIFI_AP);
        WiFi.softAP(HOTSPOT_SSID);
        ipAddress = WiFi.softAPIP().toString();
    } else {
        WiFiManager wifiManager;

        bool resetAfterConnect = false;
        std::function<void()> serverCallback = [&] () {
            resetAfterConnect = true;
            // Lets the user skip WiFi setup and run Mural off its own hotspot after a restart
            wifiManager.server->on("/offline", HTTP_POST, [&] () {
                hotspotBootFlag = HOTSPOT_BOOT_MAGIC;
                wifiManager.server->send(200, "text/html", OFFLINE_PAGE_HTML);
                wifiManager.stopConfigPortal();
            });
        };

        wifiManager.setConnectTimeout(20);
        applyPortalTheme(wifiManager);
        wifiManager.setWebServerCallback(serverCallback);
        wifiManager.setAPCallback([](WiFiManager*) {
            display->showHotspot();
            // Setting up WiFi ends in a restart, which mustn't undo an update
            FirmwareUpdate::confirmRunningFirmware();
        });

        display->showConnecting();
        Serial.println("Connecting to wifi");

        wifiManager.autoConnect(HOTSPOT_SSID);

        if (resetAfterConnect) {
            Serial.println(hotspotBootFlag == HOTSPOT_BOOT_MAGIC
                ? "Hotspot mode chosen in captive portal, restarting..."
                : "Connected to WiFi through captive portal, restarting...");
            ESP.restart();
        }

        Serial.println("Connected to wifi");
        ipAddress = WiFi.localIP().toString();
    }

    MDNS.begin("mural");

    Serial.println("Started mDNS for mural");

    pen = new Pen();
    Serial.println("Initialized servo");

    runner = new Runner(movement, pen, display);
    Serial.println("Initialized runner");

    server.addHandler(new WebUiHandler());

    server.on("/command", HTTP_POST, [](AsyncWebServerRequest *request)
              { phaseManager->getCurrentPhase()->handleCommand(request); });

    server.on("/setDrawingArea", HTTP_POST, [](AsyncWebServerRequest *request)
              { phaseManager->getCurrentPhase()->setDrawingArea(request); });

    server.on("/saveDrawingArea", HTTP_POST, [](AsyncWebServerRequest *request)
              { phaseManager->getCurrentPhase()->saveDrawingArea(request); });

    server.on("/drawingAreas", HTTP_GET, [](AsyncWebServerRequest *request)
              { request->send(200, "application/json", DrawingAreaStore::listJson()); });

    server.on("/deleteDrawingArea", HTTP_POST, [](AsyncWebServerRequest *request) {
        if (!request->hasParam("name", true)) {
            request->send(400, "text/plain", "name is required");
            return;
        }
        if (!DrawingAreaStore::remove(request->getParam("name", true)->value())) {
            request->send(500, "text/plain", "Failed to update the SD card");
            return;
        }
        request->send(200, "application/json", DrawingAreaStore::listJson());
    });

    server.on("/setPulleyDiameter", HTTP_POST, [](AsyncWebServerRequest *request)
              { phaseManager->getCurrentPhase()->setPulleyDiameter(request); });

    server.on("/extendToHome", HTTP_POST, [](AsyncWebServerRequest *request)
              { phaseManager->getCurrentPhase()->extendToHome(request); });

    server.on("/setServo", HTTP_POST, [](AsyncWebServerRequest *request)
              { phaseManager->getCurrentPhase()->setServo(request); });

    server.on("/setPenDistance", HTTP_POST, [](AsyncWebServerRequest *request)
              { phaseManager->getCurrentPhase()->setPenDistance(request); });

    server.on("/estepsCalibration", HTTP_POST, [](AsyncWebServerRequest *request)
              { phaseManager->getCurrentPhase()->estepsCalibration(request); });

    server.on("/doneWithPhase", HTTP_POST, [](AsyncWebServerRequest *request)
              { phaseManager->getCurrentPhase()->doneWithPhase(request); });

    server.on("/run", HTTP_POST, [](AsyncWebServerRequest *request)
              { phaseManager->getCurrentPhase()->run(request); });

    server.on("/beginSetup", HTTP_POST, [](AsyncWebServerRequest *request)
              { phaseManager->getCurrentPhase()->beginSetup(request); });

    server.on("/cancelSetup", HTTP_POST, [](AsyncWebServerRequest *request)
              { phaseManager->getCurrentPhase()->cancelSetup(request); });

    server.on("/markCorners", HTTP_POST, [](AsyncWebServerRequest *request)
              { phaseManager->getCurrentPhase()->markCorners(request); });

    server.on("/swapPen", HTTP_POST, [](AsyncWebServerRequest *request)
              { phaseManager->getCurrentPhase()->swapPen(request); });

    server.on("/keepPen", HTTP_POST, [](AsyncWebServerRequest *request)
              { phaseManager->getCurrentPhase()->keepPen(request); });

    server.on("/getState", HTTP_GET, [](AsyncWebServerRequest *request)
              { handleGetState(request); });

    server.on(
        "/uploadCommands", HTTP_POST,
        [](AsyncWebServerRequest *request) {
            if (ChunkedUpload::rejected(request)) return;
            handleGetState(request);
        }, 
        handleUpload
    );

    server.on(
        "/downloadCommands", HTTP_GET,
        [](AsyncWebServerRequest *request) {
            if (rejectIfBusy(request)) return;
            request->send(SD, "/commands", "text/plain");
        }
    );

    // Multicolor runs, see RunStore. The source image goes up in chunks like the commands.
    server.on(
        "/uploadRunSource", HTTP_POST,
        [](AsyncWebServerRequest *request) {
            if (ChunkedUpload::rejected(request)) return;
            request->send(200, "text/plain", "OK");
        },
        [](AsyncWebServerRequest *request, String filename, size_t index, uint8_t *data, size_t len, bool final) {
            ChunkedUpload::handle(request, RunStore::SOURCE_PATH, index, data, len, final,
                [](AsyncWebServerRequest *request, size_t totalBytes) {
                    if (rejectIfBusy(request)) return false;
                    if (!RunStore::prepareSource(totalBytes)) {
                        request->send(400, "text/plain", "Not enough space on the SD card for the image");
                        return false;
                    }
                    return true;
                },
                nullptr);
        }
    );

    server.on("/startRun", HTTP_POST, [](AsyncWebServerRequest *request) {
        if (rejectIfBusy(request)) return;
        if (!request->hasParam("meta", true) || !request->hasParam("layers", true)) {
            request->send(400, "text/plain", "meta and layers are required");
            return;
        }
        String error;
        if (!RunStore::start(request->getParam("meta", true)->value(), request->getParam("layers", true)->value(), error)) {
            request->send(400, "text/plain", error);
            return;
        }
        phaseManager->updateFreeKb();
        handleGetState(request);
    });

    server.on("/resumeRun", HTTP_POST, [](AsyncWebServerRequest *request) {
        if (!RunStore::resume()) {
            request->send(409, "text/plain", "There is no multicolor drawing to resume");
            return;
        }
        handleGetState(request);
    });

    server.on("/abandonRun", HTTP_POST, [](AsyncWebServerRequest *request) {
        if (rejectIfBusy(request)) return;
        RunStore::abandon();
        phaseManager->updateFreeKb();
        handleGetState(request);
    });

    server.on("/runSource", HTTP_GET, [](AsyncWebServerRequest *request) {
        if (rejectIfBusy(request)) return;
        if (!SD.exists(RunStore::SOURCE_PATH)) {
            request->send(404, "text/plain", "No multicolor drawing is saved");
            return;
        }
        request->send(SD, RunStore::SOURCE_PATH, "application/octet-stream");
    });

    // Firmware updates, see FirmwareUpdate
    server.on("/firmware", HTTP_GET, sendFirmwareStatus);

    server.on("/setUpdateChannel", HTTP_POST, [](AsyncWebServerRequest *request) {
        if (!request->hasParam("channel", true) || !FirmwareUpdate::setChannel(request->getParam("channel", true)->value())) {
            request->send(400, "text/plain", "Failed to save the update channel");
            return;
        }
        sendFirmwareStatus(request);
    });

    server.on("/checkForUpdates", HTTP_POST, [](AsyncWebServerRequest *request) {
        if (rejectUnlessUpdatable(request)) return;
        FirmwareUpdate::startCheck();
        sendFirmwareStatus(request);
    });

    server.on("/installFirmware", HTTP_POST, [](AsyncWebServerRequest *request) {
        if (rejectUnlessUpdatable(request)) return;
        if (!request->hasParam("version", true)) {
            request->send(400, "text/plain", "version is required");
            return;
        }
        String error;
        if (!FirmwareUpdate::requestInstall(request->getParam("version", true)->value(), error)) {
            request->send(400, "text/plain", error);
            return;
        }
        sendFirmwareStatus(request);
    });

    server.onNotFound(notFound);

    Serial.println("Finished setting up the server");

    phaseManager = new PhaseManager(movement, pen, runner, &server, display);

    server.begin();
    Serial.println("Server started");
    FirmwareUpdate::confirmRunningFirmware();
    FirmwareUpdate::startCheck();

    if (hotspotMode) {
        display->showHotspotReady(ipAddress);
    } else {
        display->showConnected(ipAddress);
    }
}

void loop()
{
    movement->runSteppers();
    runner->run();
    phaseManager->getCurrentPhase()->loopPhase();
    FirmwareUpdate::loop(display, !movement->isMoving() && isBeforeSetup());
}
