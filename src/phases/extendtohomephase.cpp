#include "extendtohomephase.h"
void ExtendToHomePhase::extendToHome(AsyncWebServerRequest *request) {
    auto moveTime = movement->extendToHome() + 1; // extra second of waiting for good measure
    request->send(200, "text/plain", String(moveTime));
}

ExtendToHomePhase::ExtendToHomePhase(PhaseManager* manager, Movement* movement) {
    this->manager = manager;
    this->movement = movement;
}

void ExtendToHomePhase::cancelSetup(AsyncWebServerRequest *request) {
    if (movement->hasStartedHoming()) {
        request->send(409, "text/plain", "Mural is already moving to its home position");
        return;
    }
    manager->setPhase(PhaseManager::Workspace);
    manager->respondWithState(request);
}

const char* ExtendToHomePhase::getName() {
    return "ExtendToHome";
}

void ExtendToHomePhase::loopPhase() {
    if (movement->hasStartedHoming() && !movement->isMoving()) {
        manager->setPhase(PhaseManager::PenCalibration);
    }
}