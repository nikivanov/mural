#ifndef DrawingPhase_h
#define DrawingPhase_h
#include "notsupportedphase.h"
#include "phasemanager.h"
#include "runner.h"

// Mural is drawing or marking corners. Only /getState is served; when the job finishes the
// bot is back home and the phase returns to Workspace.
class DrawingPhase : public NotSupportedPhase {
    private:
    PhaseManager* manager;
    Runner* runner;
    public:
    DrawingPhase(PhaseManager* manager, Runner* runner);
    const char* getName();
    void loopPhase();
};
#endif
