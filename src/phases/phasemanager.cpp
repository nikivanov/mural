#include "phasemanager.h"
#include "SD.h"
#include "retractbeltsphase.h"
#include "selectdrawingareaphase.h"
#include "extendtohomephase.h"
#include "pencalibrationphase.h"
#include "workspacephase.h"
#include "drawingphase.h"
#include "penswapphase.h"
#include "runstore.h"
#include "AsyncJson.h"
#include "ArduinoJson.h"
#include <stdexcept>

PhaseManager::PhaseManager(Movement* movement, Pen* pen, Runner* runner, AsyncWebServer* server, Display* display) {
    retractBeltsPhase = new RetractBeltsPhase(this, movement);
    selectDrawingAreaPhase = new SelectDrawingAreaPhase(this, movement, pen);
    extendToHomePhase = new ExtendToHomePhase(this, movement);
    penCalibrationPhase = new PenCalibrationPhase(this, pen, movement, display);
    workspacePhase = new WorkspacePhase(this, movement, pen, runner);
    drawingPhase = new DrawingPhase(this, runner, pen);
    penSwapPhase = new PenSwapPhase(this, pen, movement, display, runner);

    this->movement = movement;
    this->pen = pen;
    this->runner = runner;
    this->display = display;
    // Commands left on the card from before a restart were drawn with a drawing area that
    // may no longer apply, so they have to be uploaded again.
    hasCommands = false;
    reset();
    updateFreeKb();
}

void PhaseManager::updateFreeKb() {
    size_t free = SD.totalBytes() - SD.usedBytes();
    if (SD.exists("/commands")) {
        File f = SD.open("/commands");
        if (f) { free += f.size(); f.close(); }
    }
    Serial.printf("Free bytes: %d\n", free);
    cachedFreeKb = (int)(free / 1024);
    Serial.printf("Updated free KB: %d KB\n", cachedFreeKb);
}

Phase* PhaseManager::getCurrentPhase() {
    return currentPhase;
}

void PhaseManager::setPhase(PhaseNames name) {
    Serial.print("Switching current phase to ");
    switch (name) {
        case PhaseNames::RetractBelts:
            Serial.println("RetractBelts");
            currentPhase = retractBeltsPhase;
            break;
        case PhaseNames::SelectDrawingArea:
            Serial.println("SelectDrawingArea");
            currentPhase = selectDrawingAreaPhase;
            break;
        case PhaseNames::ExtendToHome:
            Serial.println("ExtendToHome");
            currentPhase = extendToHomePhase;
            break;
        case PhaseNames::PenCalibration:
            Serial.println("PenCalibration");
            currentPhase = penCalibrationPhase;
            break;
        case PhaseNames::Workspace:
            Serial.println("Workspace");
            currentPhase = workspacePhase;
            break;
        case PhaseNames::Drawing:
            Serial.println("Drawing");
            currentPhase = drawingPhase;
            break;
        case PhaseNames::PenSwap:
            Serial.println("PenSwap");
            currentPhase = penSwapPhase;
            break;
        default:
            throw std::invalid_argument("Invalid Phase");
    }
}

bool PhaseManager::getHasCommands() {
    return hasCommands;
}

void PhaseManager::setHasCommands(bool value) {
    hasCommands = value;
}

void PhaseManager::setMarkedRect(double x, double y, double width, double height) {
    hasMarkedRect = true;
    markedX = x;
    markedY = y;
    markedWidth = width;
    markedHeight = height;
}

void PhaseManager::clearMarkedRect() {
    hasMarkedRect = false;
}

void PhaseManager::respondWithState(AsyncWebServerRequest *request) {
    auto currentPhase = getCurrentPhase()->getName();
    auto moving = movement->isMoving();
    auto startedHoming = movement->hasStartedHoming();
    auto homePosition = movement->getHomeCoordinates();

    auto topDistance = movement->getTopDistance();
    auto safeWidth = topDistance != -1 ? movement->getWidth() : -1;

    AsyncResponseStream *response = request->beginResponseStream("application/json");
    DynamicJsonBuffer jsonBuffer;
    JsonObject &root = jsonBuffer.createObject();

    root["phase"] = currentPhase;
    root["moving"] = moving;
    root["startedHoming"] = startedHoming;
    root["homed"] = movement->isHomed();
    root["penReady"] = pen->isReady();
    root["penDistance"] = pen->getPenDistance();
    root["busy"] = runner->isRunning();
    auto job = runner->getJob();
    root["job"] = job == Runner::Drawing ? "draw" : job == Runner::Marking ? "mark" : "none";
    root["progress"] = runner->getProgress();
    if (job == Runner::Drawing) {
        // In the order of Runner::PenSwapStatus and PenSwapInterval::Mode
        static const char *statuses[] = {"none", "due", "moving", "waiting", "returning"};
        static const char *modes[] = {"off", "distance", "time"};
        const PenSwapInterval interval = runner->getPenSwapInterval();
        JsonObject &swap = root.createNestedObject("penSwap");
        swap["status"] = statuses[runner->getPenSwapStatus()];
        swap["mode"] = modes[interval.mode];
        swap["every"] = interval.every;
        swap["elapsed"] = runner->getPenSwapElapsed();
    }
    root["hasCommands"] = hasCommands;
    root["topDistance"] = topDistance;
    root["pulleyDiameter"] = movement->getPulleyDiameter();
    root["safeWidth"] = safeWidth;
    root["safeXFraction"] = safeXFraction;
    root["safeYFraction"] = safeYFraction;
    if (topDistance != -1) {
        auto area = movement->getDrawingArea();
        root["areaX"] = area.x;
        root["areaY"] = area.y;
        root["areaWidth"] = area.width;
        root["areaMaxHeight"] = area.hasMaxHeight() ? area.maxHeight : -1;
    }
    if (hasMarkedRect) {
        JsonObject &marked = root.createNestedObject("markedRect");
        marked["x"] = markedX;
        marked["y"] = markedY;
        marked["width"] = markedWidth;
        marked["height"] = markedHeight;
    }
    root["homeX"] = homePosition.x;
    root["homeY"] = homePosition.y;
    root["freeKb"] = cachedFreeKb;
    // From RAM: this is polled while Mural draws
    RunStore::writeStateJson(root);

    root.printTo(*response);
    request->send(response);
}

void PhaseManager::reset() {
    setPhase(PhaseManager::SelectDrawingArea);
}
