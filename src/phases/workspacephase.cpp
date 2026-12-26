#include "workspacephase.h"
#include "arearequest.h"
#include "chunkedupload.h"
#include "runstore.h"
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

// Upload is done in chunks, see ChunkedUpload
void WorkspacePhase::handleUpload(AsyncWebServerRequest *request, String filename, size_t index, uint8_t *data, size_t len, bool final)
{
    ChunkedUpload::handle(request, "/commands", index, data, len, final,
        [this](AsyncWebServerRequest *request, size_t totalBytes) {
            manager->setHasCommands(false);
            if (SD.exists("/commands")) {
                SD.remove("/commands");
            }

            Serial.printf("%d bytes total, %d bytes free\n",  SD.totalBytes(), SD.totalBytes() - SD.usedBytes());
            Serial.printf("Upload size: %d bytes\n", totalBytes);

            if (SD.totalBytes() -  SD.usedBytes() < totalBytes) {
                Serial.println("Not enough space on SD card");
                request->send(400, "text/plain", "Not enough space for upload");
                return false;
            }
            Serial.println("Upload started");
            return true;
        },
        [this]() {
            Serial.println("Upload finished");
            manager->updateFreeKb();
            manager->setHasCommands(true);
        });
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
    // Whatever is missing keeps its default. The runner limits them to what Mural can do.
    MotionSettings motion;
    doubleParam(request, "drawSpeed", motion.drawSpeed);
    doubleParam(request, "travelSpeed", motion.travelSpeed);
    doubleParam(request, "acceleration", motion.acceleration);
    doubleParam(request, "cornerSpeed", motion.cornerSpeed);
    Runner::ParkPosition park = Runner::ParkHome;
    if (request->hasParam("park", true) && !Runner::parseParkPosition(request->getParam("park", true)->value(), park)) {
        request->send(400, "text/plain", "Unknown park position");
        return;
    }
    PenSwapInterval swapInterval;
    const String swapMode = request->hasParam("penSwap", true) ? request->getParam("penSwap", true)->value() : "off";
    if (swapMode != "off") {
        if (swapMode == "distance") {
            swapInterval.mode = PenSwapInterval::Distance;
        } else if (swapMode == "time") {
            swapInterval.mode = PenSwapInterval::Time;
        } else {
            request->send(400, "text/plain", "Unknown pen swap mode");
            return;
        }
        if (!doubleParam(request, "penSwapEvery", swapInterval.every) || !(swapInterval.every > 0)) {
            request->send(400, "text/plain", "The pen swap interval must be more than 0");
            return;
        }
    }
    // Layer of the multicolor run these commands draw, if any
    const String layer = request->hasParam("layer", true) ? request->getParam("layer", true)->value() : "";
    std::function<void()> onDone = nullptr;
    if (layer.length() > 0) {
        if (!RunStore::hasLayer(layer)) {
            request->send(409, "text/plain", "The multicolor drawing this layer belongs to is no longer saved on Mural");
            return;
        }
        // Saved before the drawing starts, so the SD card isn't written to while the runner reads it
        if (!RunStore::layerStarted(layer)) {
            request->send(500, "text/plain", "Failed to save the multicolor drawing's progress to the SD card");
            return;
        }
        onDone = [this, layer]() {
            RunStore::layerDone(layer);
            // Every layer has its own marker, so whatever is drawn next needs the pen swapped
            // and calibrated again. That goes for the last layer too.
            pen->clearPenDistance();
        };
    }
    try {
        runner->start(motion, park, swapInterval, onDone);
    } catch (...) {
        if (layer.length() > 0) {
            RunStore::layerNotStarted(layer);
        }
        request->send(500, "text/plain", "Failed to start drawing: the uploaded commands could not be read");
        return;
    }
    manager->setPhase(PhaseManager::Drawing);
    manager->respondWithState(request);
}

const char* WorkspacePhase::getName() {
    return "Workspace";
}
