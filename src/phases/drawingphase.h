#ifndef DrawingPhase_h
#define DrawingPhase_h
#include "notsupportedphase.h"
#include "phasemanager.h"
#include "runner.h"
#include "pen.h"

// Mural is drawing or marking corners. Only /getState, /setPenDistance (to fine-tune the pen) and
// /swapPen are served. While Mural is parked for a pen swap the phase is PenSwap; when the job finishes the bot is parked (home, or where the drawing asked)
// and the phase returns to Workspace.
class DrawingPhase : public NotSupportedPhase {
    private:
    PhaseManager* manager;
    Runner* runner;
    Pen* pen;
    public:
    DrawingPhase(PhaseManager* manager, Runner* runner, Pen* pen);
    void setPenDistance(AsyncWebServerRequest *request);
    void swapPen(AsyncWebServerRequest *request);
    const char* getName();
    void loopPhase();
};
#endif
