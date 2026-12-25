#ifndef DrawingPhase_h
#define DrawingPhase_h
#include "notsupportedphase.h"
#include "phasemanager.h"
#include "runner.h"
#include "pen.h"

// Mural is drawing or marking corners. Only /getState and /setPenDistance (to fine-tune the
// pen) are served; when the job finishes the bot is parked (home, or where the drawing asked)
// and the phase returns to Workspace.
class DrawingPhase : public NotSupportedPhase {
    private:
    PhaseManager* manager;
    Runner* runner;
    Pen* pen;
    public:
    DrawingPhase(PhaseManager* manager, Runner* runner, Pen* pen);
    void setPenDistance(AsyncWebServerRequest *request);
    const char* getName();
    void loopPhase();
};
#endif
