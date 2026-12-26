#ifndef PhaseManager_H
#define PhaseManager_H
#include "phase.h"
#include "movement.h"
#include "pen.h"
#include "runner.h"
#include "display.h"
#include <ESPAsyncWebServer.h>
class PhaseManager {
    private:
    Phase* currentPhase;
    Phase* retractBeltsPhase;
    Phase* selectDrawingAreaPhase;
    Phase* extendToHomePhase;
    Phase* penCalibrationPhase;
    Phase* workspacePhase;
    Phase* drawingPhase;
    Phase* penSwapPhase;
    Movement* movement;
    Pen* pen;
    Runner* runner;
    Display* display;
    int cachedFreeKb;
    bool hasCommands;
    // The rectangle whose corners were marked last, in safe-area coordinates [mm].
    bool hasMarkedRect = false;
    double markedX, markedY, markedWidth, markedHeight;
    public:
    enum PhaseNames {RetractBelts, SelectDrawingArea, ExtendToHome, PenCalibration, Workspace, Drawing, PenSwap};
    PhaseManager(Movement* movement, Pen* pen, Runner* runner, AsyncWebServer* server, Display* display);
    Phase* getCurrentPhase();
    void setPhase(PhaseNames name);
    void respondWithState(AsyncWebServerRequest *request);
    void updateFreeKb();
    void reset();
    bool getHasCommands();
    void setHasCommands(bool value);
    void setMarkedRect(double x, double y, double width, double height);
    void clearMarkedRect();
};
#endif
