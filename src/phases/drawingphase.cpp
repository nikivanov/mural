#include "drawingphase.h"

DrawingPhase::DrawingPhase(PhaseManager* manager, Runner* runner) {
    this->manager = manager;
    this->runner = runner;
}

const char* DrawingPhase::getName() {
    return "Drawing";
}

void DrawingPhase::loopPhase() {
    if (!runner->isRunning()) {
        manager->setPhase(PhaseManager::Workspace);
    }
}
