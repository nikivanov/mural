#include "workspacephase.h"
#include "arearequest.h"
#include "SD.h"

namespace {
    constexpr double DEFAULT_MARK_ARM_MM = 10;
    constexpr double MAX_MARK_ARM_MM = 100;

    bool doubleParam(AsyncWebServerRequest *request, const char *name, double &out) {
        if (!request->hasParam(name, true)) {
            return false;
        }
        const String value = request->getParam(name, true)->value();
        if (value.length() == 0) {
            return false;
        }
        out = value.toDouble();
        return true;
    }
}

WorkspacePhase::WorkspacePhase(PhaseManager* manager, Movement* movement, Pen* pen, Runner* runner) {
    this->manager = manager;
    this->movement = movement;
    this->pen = pen;
    this->runner = runner;
}

bool WorkspacePhase::rejectUnlessReady(AsyncWebServerRequest *request) {
    if (!movement->isHomed()) {
        request->send(409, "text/plain", "Mural needs to be homed first");
        return true;
    }
    if (!pen->isReady()) {
        request->send(409, "text/plain", "The pen needs to be calibrated first");
        return true;
    }
    if (runner->isRunning() || movement->isMoving()) {
        request->send(409, "text/plain", "Mural is busy");
        return true;
    }
    return false;
}

// Upload is done in chunks
void WorkspacePhase::handleUpload(AsyncWebServerRequest *request, String filename, size_t index, uint8_t *data, size_t len, bool final)
{
    if (!index)
    {
        size_t offset = request->hasParam("offset")
            ? strtoul(request->getParam("offset")->value().c_str(), nullptr, 10)
            : 0;
        isLastChunk = request->hasParam("final") && request->getParam("final")->value() == "true";

        if (offset == 0)
        {
            manager->setHasCommands(false);
            if (SD.exists("/commands")) {
                SD.remove("/commands");
            }

            size_t totalBytes = request->hasParam("totalBytes")
                ? strtoul(request->getParam("totalBytes")->value().c_str(), nullptr, 10)
                : request->contentLength();

            Serial.printf("%d bytes total, %d bytes free\n",  SD.totalBytes(), SD.totalBytes() - SD.usedBytes());
            Serial.printf("Upload size: %d bytes\n", totalBytes);

            if (SD.totalBytes() -  SD.usedBytes() < totalBytes) {
                Serial.println("Not enough space on SD card");
                request->send(400, "text/plain", "Not enough space for upload");
                return;
            }

            request->_tempFile = SD.open("/commands", "w");
            Serial.println("Upload started");
        }
        else
        {
            request->_tempFile = SD.open("/commands", "r+");
            if (!request->_tempFile || !request->_tempFile.seek(offset)) {
                Serial.println("Failed to seek to chunk offset, ask client to restart upload");
                request->send(409, "text/plain", "Upload out of order, restart upload");
                return;
            }
        }
    }

    if (len && request->_tempFile)
    {
        // stream the incoming chunk to the opened file
        request->_tempFile.write(data, len);
    }

    if (final && request->_tempFile)
    {
        request->_tempFile.close();
        if (isLastChunk) {
            Serial.println("Upload finished");
            manager->updateFreeKb();
            manager->setHasCommands(true);
        }
    }
}

void WorkspacePhase::setDrawingArea(AsyncWebServerRequest *request) {
    if (runner->isRunning() || movement->isMoving()) {
        request->send(409, "text/plain", "Mural is busy");
        return;
    }
    AreaRequest req;
    if (!parseAreaRequest(request, req)) {
        return;
    }
    const bool distanceChanged = req.distance != movement->getTopDistance();
    if (!applyAreaRequest(request, movement, req)) {
        return;
    }
    if (distanceChanged) {
        // The belt geometry and home position depend on the hanger distance
        Serial.println("Hanger distance changed, Mural has to be homed again");
        movement->unhome();
        manager->clearMarkedRect();
    }
    manager->respondWithState(request);
}

void WorkspacePhase::saveDrawingArea(AsyncWebServerRequest *request) {
    handleSaveDrawingArea(request);
}

void WorkspacePhase::setPulleyDiameter(AsyncWebServerRequest *request) {
    const AsyncWebParameter* p = request->getParam(0);
    double diameter = p->value().toDouble();
    Serial.println("Setting pulley diameter to " + String(diameter));
    movement->setPulleyDiameter(diameter);
    request->send(200, "text/plain", "OK");
}

void WorkspacePhase::setServo(AsyncWebServerRequest *request) {
    if (runner->isRunning()) {
        request->send(409, "text/plain", "Mural is busy");
        return;
    }
    const AsyncWebParameter* p = request->getParam(0);
    pen->setRawValue(p->value().toInt());
    request->send(200, "text/plain", "OK");
}

// penOnly=true recalibrates the pen of a homed bot; otherwise the belts are retracted and
// the bot is homed from scratch, which forgets the current home position.
void WorkspacePhase::beginSetup(AsyncWebServerRequest *request) {
    if (runner->isRunning() || movement->isMoving()) {
        request->send(409, "text/plain", "Mural is busy");
        return;
    }
    if (movement->getTopDistance() == -1) {
        request->send(409, "text/plain", "Choose a drawing area first");
        return;
    }
    const bool penOnly = request->hasParam("penOnly", true) && request->getParam("penOnly", true)->value() == "true";
    if (penOnly) {
        if (!movement->isHomed()) {
            request->send(409, "text/plain", "Mural needs to be homed first");
            return;
        }
        manager->setPhase(PhaseManager::PenCalibration);
    } else {
        movement->unhome();
        manager->setPhase(PhaseManager::RetractBelts);
    }
    manager->respondWithState(request);
}

void WorkspacePhase::markCorners(AsyncWebServerRequest *request) {
    if (rejectUnlessReady(request)) {
        return;
    }
    double x, y, w, h;
    if (!doubleParam(request, "x", x) || !doubleParam(request, "y", y) ||
        !doubleParam(request, "width", w) || !doubleParam(request, "height", h)) {
        request->send(400, "text/plain", "x, y, width and height are required");
        return;
    }
    double arm = DEFAULT_MARK_ARM_MM;
    doubleParam(request, "arm", arm);
    if (!(arm > 0) || arm > MAX_MARK_ARM_MM) {
        request->send(400, "text/plain", "Mark length must be between 0 and " + String(int(MAX_MARK_ARM_MM)) + "mm");
        return;
    }

    // Keep the rectangle inside the drawing area
    const DrawingArea area = movement->getDrawingArea();
    const double maxY = area.hasMaxHeight() ? area.maxHeight : INFINITY;
    const double left = max(0.0, min(area.width, x));
    const double top = max(0.0, min(maxY, y));
    const double right = max(0.0, min(area.width, x + w));
    const double bottom = max(0.0, min(maxY, y + h));
    if (right - left < 1 || bottom - top < 1) {
        request->send(400, "text/plain", "The rectangle to mark is outside the drawing area");
        return;
    }

    const MarkRect rect(left, top, right - left, bottom - top);
    try {
        runner->startMarks(rect, arm);
    } catch (...) {
        request->send(500, "text/plain", "Failed to start marking");
        return;
    }
    manager->setMarkedRect(area.x + rect.x, area.y + rect.y, rect.width, rect.height);
    manager->setPhase(PhaseManager::Drawing);
    manager->respondWithState(request);
}

void WorkspacePhase::run(AsyncWebServerRequest *request) {
    if (rejectUnlessReady(request)) {
        return;
    }
    if (!manager->getHasCommands()) {
        request->send(409, "text/plain", "Upload a drawing first");
        return;
    }
    int speed = printSpeedSteps;
    if (request->hasParam("speed", true)) {
        speed = request->getParam("speed", true)->value().toInt();
        speed = max(300, min(3000, speed));
    }
    try {
        runner->start(speed);
    } catch (...) {
        request->send(500, "text/plain", "Failed to start drawing: the uploaded commands could not be read");
        return;
    }
    manager->setPhase(PhaseManager::Drawing);
    manager->respondWithState(request);
}

const char* WorkspacePhase::getName() {
    return "Workspace";
}
