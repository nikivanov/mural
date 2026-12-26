#include "retractbeltsphase.h"
#include "commandhandlingphase.h"
RetractBeltsPhase::RetractBeltsPhase(PhaseManager* manager, Movement* movement) : CommandHandlingPhase(movement) {
    this->manager = manager;
    this->movement = movement;
}

void RetractBeltsPhase::doneWithPhase(AsyncWebServerRequest *request) {
    // The next phase can't stop them
    movement->leftStepper(0);
    movement->rightStepper(0);
    manager->setPhase(PhaseManager::ExtendToHome);
    manager->respondWithState(request);
}

void RetractBeltsPhase::cancelSetup(AsyncWebServerRequest *request) {
    movement->leftStepper(0);
    movement->rightStepper(0);
    manager->setPhase(PhaseManager::Workspace);
    manager->respondWithState(request);
}

const char* RetractBeltsPhase::getName() {
    return "RetractBelts";
}