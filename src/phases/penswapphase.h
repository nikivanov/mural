#ifndef PenSwapPhase_h
#define PenSwapPhase_h
#include "pencalibrationphase.h"
#include "runner.h"

// Mural is parked in the middle of a drawing, waiting for its pen to be swapped. The new pen is
// calibrated like in PenCalibrationPhase, after which the drawing carries on.
class PenSwapPhase : public PenCalibrationPhase {
    private:
    Runner* runner;
    void resume(AsyncWebServerRequest *request);
    bool rejectIfMoving(AsyncWebServerRequest *request);
    public:
    PenSwapPhase(PhaseManager* manager, Pen* pen, Movement* movement, Display* display, Runner* runner);
    // The new pen is calibrated: carries on with the drawing
    void setPenDistance(AsyncWebServerRequest *request);
    // Carries on with the pen and the calibration Mural had
    void keepPen(AsyncWebServerRequest *request);
    void cancelSetup(AsyncWebServerRequest *request);
    const char* getName();
};
#endif
