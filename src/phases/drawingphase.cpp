#include "drawingphase.h"

DrawingPhase::DrawingPhase(PhaseManager* manager, Runner* runner, Pen* pen) {
    this->manager = manager;
    this->runner = runner;
    this->pen = pen;
}

// Only stores the new distance: the main loop may be in the middle of moving the pen
void DrawingPhase::setPenDistance(AsyncWebServerRequest *request) {
    const int angle = request->hasParam("angle", true) ? request->getParam("angle", true)->value().toInt() : -1;
    if (angle < 0 || angle > MAX_PEN_DISTANCE) {
        request->send(400, "text/plain", "The pen position is out of range");
        return;
    }
    if (!pen->adjustPenDistance(angle)) {
        request->send(409, "text/plain", "The pen needs to be calibrated first");
        return;
    }
    manager->respondWithState(request);
}

void DrawingPhase::swapPen(AsyncWebServerRequest *request) {
    if (!runner->requestPenSwap()) {
        request->send(409, "text/plain", "The pen can't be swapped right now");
        return;
    }
    manager->respondWithState(request);
}

const char* DrawingPhase::getName() {
    return "Drawing";
}

void DrawingPhase::loopPhase() {
    if (!runner->isRunning()) {
        manager->setPhase(PhaseManager::Workspace);
        return;
    }
    if (runner->isWaitingForPenSwap()) {
        manager->setPhase(PhaseManager::PenSwap);
        return;
    }
    pen->followPenDistance();
}
