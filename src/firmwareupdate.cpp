#include "firmwareupdate.h"
#include "board.h"
#include "firmwarechannels.h"
#include "githubroots.h"
#include <HTTPClient.h>
#include <NetworkClientSecure.h>
#include <Preferences.h>
#include <Update.h>
#include <WiFi.h>
#include <atomic>
#include <esp_ota_ops.h>
#include <memory>
#include <mutex>
#include <vector>

// Overrides the Arduino core's hook, which would keep a new firmware as soon as it boots.
// See confirmRunningFirmware().
extern "C" bool verifyRollbackLater() {
    return true;
}

namespace {
    // Released firmware keeps looking here, so neither the branch nor the file may move
    constexpr const char *RAW_BASE = "https://raw.githubusercontent.com/nikivanov/mural/";
    constexpr const char *CHANNELS_PATH = "firmware-channels/channels.ini";
    constexpr const char *PREFS_NAMESPACE = "firmware";
    constexpr const char *CHANNEL_KEY = "channel";
    constexpr const char *DEFAULT_CHANNEL = "stable";
    constexpr size_t MAX_CHANNEL_LENGTH = 32;
    constexpr int MAX_CHANNELS_FILE_SIZE = 16 * 1024;
    constexpr size_t BLOCK_SIZE = 4096;
    // How long GitHub may take to answer, or to send more data
    constexpr unsigned long NETWORK_TIMEOUT_MS = 15000;
    // Lets the response to the last request go out before Mural gets busy or restarts
    constexpr unsigned long RESPONSE_GRACE_MS = 500;
    constexpr unsigned long CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
    constexpr unsigned long CHECK_RETRY_MS = 10 * 60 * 1000;
    // Setting up a verified HTTPS connection needs more than the 8KB of the main loop
    constexpr uint32_t TASK_STACK_SIZE = 12 * 1024;

    enum Status {Idle, Installing, Failed};
    enum CheckStatus {Checking, Checked, CheckFailed};

    Preferences preferences;

    // Shared by web requests and the check on core 0, and the main loop and the install on core 1
    std::atomic<Status> status{Idle};
    std::atomic<int> progress{0};
    std::atomic<bool> installRequested{false};
    std::atomic<bool> taskDone{false};
    std::atomic<CheckStatus> checkStatus{CheckFailed};
    std::atomic<unsigned long> lastCheck{0};
    std::mutex dataMutex;   // Guards everything below
    String channel = DEFAULT_CHANNEL;
    std::vector<FirmwareChannels::Release> releases;
    FirmwareChannels::Release requestedRelease;
    String lastError;
    String checkError;

    // Call with dataMutex locked. Null if the channel isn't in channels.ini.
    const FirmwareChannels::Release *findRelease() {
        for (const auto &release : releases) {
            if (channel == release.id.c_str()) {
                return &release;
            }
        }
        return nullptr;
    }

    void fail(const String &message) {
        Serial.println("Firmware update failed: " + message);
        {
            std::lock_guard<std::mutex> lock(dataMutex);
            lastError = message;
        }
        status = Failed;
    }

    // Copies size bytes from the connection to the inactive slot. Returns why it failed, or an
    // empty string.
    String writeImage(NetworkClient &source, size_t size, Display *display) {
        std::unique_ptr<uint8_t[]> block(new (std::nothrow) uint8_t[BLOCK_SIZE]);
        if (!block) {
            return "Not enough memory";
        }
        size_t written = 0;
        unsigned long lastData = millis();
        while (written < size) {
            const int available = source.available();
            const int length = available > 0
                ? source.read(block.get(), min({BLOCK_SIZE, size - written, (size_t)available}))
                : 0;
            if (length <= 0) {
                if (!source.connected() || millis() - lastData > NETWORK_TIMEOUT_MS) {
                    return "The connection to GitHub was lost";
                }
                delay(1);
                continue;
            }
            lastData = millis();
            if (Update.write(block.get(), length) != (size_t)length) {
                return Update.errorString();
            }
            written += length;

            const int percent = (uint64_t)written * 100 / size;
            if (percent != progress) {
                progress = percent;
                display->showUpdating(percent);
            }
        }
        return "";
    }

    // Requests a file of the GitHub repo. Returns why it failed, or an empty string.
    String get(NetworkClientSecure &client, HTTPClient &http, const String &path) {
        client.setCACert(GITHUB_ROOTS);
        client.setHandshakeTimeout(NETWORK_TIMEOUT_MS / 1000);
        http.setConnectTimeout(NETWORK_TIMEOUT_MS);
        http.setTimeout(NETWORK_TIMEOUT_MS);
        if (!http.begin(client, RAW_BASE + path)) {
            return "Mural couldn't reach GitHub";
        }
        const int code = http.GET();
        if (code != HTTP_CODE_OK) {
            Serial.printf("GET %s: %d\n", path.c_str(), code);
            return code < 0 ? String("Mural couldn't reach GitHub") : "GitHub answered " + String(code);
        }
        return "";
    }

    // Both numbers are the lowest since boot or since the task started
    void logMemory(const char *what) {
        Serial.printf("%s: lowest free heap %lu bytes, stack %u bytes\n", what, ESP.getMinFreeHeap(), uxTaskGetStackHighWaterMark(nullptr));
    }

    // Returns why it failed, or an empty string
    String check() {
        if (WiFi.status() != WL_CONNECTED) {
            return "Mural has to be connected to WiFi to look for updates";
        }
        NetworkClientSecure client;
        HTTPClient http;
        const String error = get(client, http, CHANNELS_PATH);
        if (error.length() > 0) {
            return error;
        }
        const int size = http.getSize();
        if (size <= 0 || size > MAX_CHANNELS_FILE_SIZE) {
            return "GitHub sent an invalid list of versions";
        }
        const String ini = http.getString();
        if (ini.length() != (size_t)size) {
            return "The connection to GitHub was lost";
        }
        auto found = FirmwareChannels::parse(ini.c_str(), BOARD_ID);
        std::lock_guard<std::mutex> lock(dataMutex);
        releases = std::move(found);
        return "";
    }

    void checkTask(void *) {
        {
            const String error = check();
            logMemory("Update check");
            if (error.length() > 0) {
                Serial.println("Update check failed: " + error);
            }
            std::lock_guard<std::mutex> lock(dataMutex);
            checkError = error;
            lastCheck = millis();
            checkStatus = error.length() > 0 ? CheckFailed : Checked;
        }
        vTaskDelete(nullptr);   // Doesn't return, so nothing above may be left to clean up
    }

    // Downloads the image and makes Mural boot from it if the hash matches. Returns why it failed,
    // or an empty string.
    String install(const FirmwareChannels::Release &release, Display *display) {
        NetworkClientSecure client;
        HTTPClient http;
        String error = get(client, http, String(release.ref.c_str()) + "/firmware/" + BOARD_ID + "/firmware.bin");
        if (error.length() > 0) {
            return error;
        }
        const int size = http.getSize();
        if (size <= 0) {
            return "GitHub didn't say how large the firmware is";
        }

        if (!Update.begin(size, U_FLASH)) {
            return Update.errorString();
        }
        // Without the hash, end() would accept any image that looks like a firmware
        if (!Update.setSHA256(release.sha256.c_str())) {
            Update.abort();
            return "Invalid firmware hash";
        }
        error = writeImage(http.getStream(), size, display);
        if (error.length() > 0) {
            Update.abort();
            return error;
        }
        return Update.end() ? "" : String(Update.errorString());
    }

    void installTask(void *display) {
        {
            FirmwareChannels::Release release;
            {
                std::lock_guard<std::mutex> lock(dataMutex);
                release = requestedRelease;
            }
            const String error = install(release, static_cast<Display *>(display));
            logMemory("Update install");
            if (error.length() > 0) {
                fail(error);
            }
        }
        taskDone = true;
        vTaskDelete(nullptr);
    }
}

void FirmwareUpdate::begin() {
    Serial.printf("Firmware %s for %s\n", FIRMWARE_VERSION, BOARD_ID);
    preferences.begin(PREFS_NAMESPACE, false);
    {
        std::lock_guard<std::mutex> lock(dataMutex);
        channel = preferences.getString(CHANNEL_KEY, DEFAULT_CHANNEL);
    }
}

void FirmwareUpdate::confirmRunningFirmware() {
    // Does nothing unless this is the first boot after an update
    esp_ota_mark_app_valid_cancel_rollback();
}

bool FirmwareUpdate::setChannel(const String &value) {
    if (value.length() == 0 || value.length() > MAX_CHANNEL_LENGTH) {
        return false;
    }
    std::lock_guard<std::mutex> lock(dataMutex);
    if (value != channel) {
        if (preferences.putString(CHANNEL_KEY, value) == 0) {
            return false;
        }
        channel = value;
    }
    return true;
}

void FirmwareUpdate::startCheck() {
    if (isInstalling() || checkStatus.exchange(Checking) == Checking) {
        return;
    }
    if (xTaskCreatePinnedToCore(checkTask, "updateCheck", TASK_STACK_SIZE, nullptr, 1, nullptr, 0) != pdPASS) {
        std::lock_guard<std::mutex> lock(dataMutex);
        checkError = "Not enough memory";
        lastCheck = millis();
        checkStatus = CheckFailed;
    }
}

bool FirmwareUpdate::requestInstall(const String &version, String &error) {
    std::lock_guard<std::mutex> lock(dataMutex);
    const FirmwareChannels::Release *release = findRelease();
    if (release == nullptr || version != release->version.c_str()) {
        error = "This version is no longer available. Check for updates again.";
        return false;
    }
    if (release->sha256.empty()) {
        error = "This version isn't available for this controller board";
        return false;
    }
    requestedRelease = *release;
    lastError = "";
    progress = 0;
    status = Installing;
    installRequested = true;
    return true;
}

bool FirmwareUpdate::isInstalling() {
    return status == Installing;
}

void FirmwareUpdate::loop(Display *display, bool idle) {
    // There isn't enough memory for two connections to GitHub
    if (checkStatus == Checking) {
        return;
    }
    if (!installRequested.exchange(false)) {
        const unsigned long interval = checkStatus == Checked ? CHECK_INTERVAL_MS : CHECK_RETRY_MS;
        if (idle && millis() - lastCheck > interval) {
            startCheck();
        }
        return;
    }

    display->showUpdating(0);
    delay(RESPONSE_GRACE_MS);
    taskDone = false;
    if (xTaskCreatePinnedToCore(installTask, "updateInstall", TASK_STACK_SIZE, display, 1, nullptr, 1) != pdPASS) {
        fail("Not enough memory");
        taskDone = true;
    }
    // Keeps the main loop from doing anything else meanwhile
    while (!taskDone) {
        delay(50);
    }
    if (status == Failed) {
        display->showAddress();
        return;
    }

    Serial.println("Firmware installed, restarting...");
    delay(RESPONSE_GRACE_MS);
    ESP.restart();
}

void FirmwareUpdate::writeStatusJson(JsonObject &root) {
    // In the order of Status, CheckStatus and FirmwareChannels::Order
    static const char *statuses[] = {"idle", "installing", "failed"};
    static const char *checkStatuses[] = {"checking", "done", "failed"};
    static const char *orders[] = {"unknown", "older", "same", "newer"};
    std::lock_guard<std::mutex> lock(dataMutex);
    root["version"] = FIRMWARE_VERSION;
    root["board"] = BOARD_ID;
    root["channel"] = channel;
    root["status"] = statuses[status];
    root["progress"] = progress.load();
    root["error"] = lastError;
    root["check"] = checkStatuses[checkStatus];
    root["checkError"] = checkError;

    const FirmwareChannels::Release *followed = findRelease();
    root["available"] = followed != nullptr && !followed->sha256.empty()
        && FirmwareChannels::compare(followed->version, FIRMWARE_VERSION) == FirmwareChannels::Newer;
    JsonArray &channels = root.createNestedArray("channels");
    for (const auto &release : releases) {
        JsonObject &item = channels.createNestedObject();
        item["id"] = String(release.id.c_str());
        item["name"] = String(release.name.c_str());
        item["version"] = String(release.version.c_str());
        item["order"] = orders[FirmwareChannels::compare(release.version, FIRMWARE_VERSION)];
        item["forThisBoard"] = !release.sha256.empty();
    }
}
