#include "penswapphase.h"

PenSwapPhase::PenSwapPhase(PhaseManager* manager, Pen* pen, Movement* movement, Display* display, Runner* runner)
    : PenCalibrationPhase(manager, pen, movement, display) {
    this->runner = runner;
}

bool PenSwapPhase::rejectIfMoving(AsyncWebServerRequest *request) {
    if (movement->isMoving()) {
        request->send(409, "text/plain", "Wait for Mural to stop moving");
        return true;
    }
    return false;
}

// The main loop lifts the pen and moves Mural back. Resumes before leaving the phase, or
// DrawingPhase would find the runner still waiting and come straight back here.
void PenSwapPhase::resume(AsyncWebServerRequest *request) {
    runner->resumeAfterPenSwap();
    manager->setPhase(PhaseManager::Drawing);
    manager->respondWithState(request);
}

void PenSwapPhase::setPenDistance(AsyncWebServerRequest *request) {
    if (rejectIfMoving(request)) {
        return;
    }
    const int angle = request->hasParam("angle", true) ? request->getParam("angle", true)->value().toInt() : -1;
    if (angle < 0 || angle > MAX_PEN_DISTANCE) {
        request->send(400, "text/plain", "The pen position is out of range");
        return;
    }
    pen->setPenDistance(angle);
    resume(request);
}

void PenSwapPhase::keepPen(AsyncWebServerRequest *request) {
    if (rejectIfMoving(request)) {
        return;
    }
    resume(request);
}

// There's no setup to cancel: the drawing is still in progress
void PenSwapPhase::cancelSetup(AsyncWebServerRequest *request) {
    NotSupportedPhase::cancelSetup(request);
}

const char* PenSwapPhase::getName() {
    return "PenSwap";
}
