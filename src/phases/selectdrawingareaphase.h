#ifndef SelectDrawingAreaPhase_h
#define SelectDrawingAreaPhase_h
#include "commandhandlingphase.h"
#include "phasemanager.h"
#include "movement.h"
class SelectDrawingAreaPhase : public CommandHandlingPhase {
    private:
    PhaseManager* manager;
    Movement* movement;
    Pen* pen;
    public:
    SelectDrawingAreaPhase(PhaseManager* manager, Movement* movement, Pen* pen);
    void setDrawingArea(AsyncWebServerRequest *request);
    void saveDrawingArea(AsyncWebServerRequest *request);
    void setPulleyDiameter(AsyncWebServerRequest *request);
    void setServo(AsyncWebServerRequest *request);
    void estepsCalibration(AsyncWebServerRequest *request);
    const char* getName();
};
#endif
