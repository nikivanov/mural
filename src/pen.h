#ifndef Pen_h
#define Pen_h
#include <ESP32Servo.h>
#include <atomic>
const int RETRACT_DISTANCE = 20;
// The range the calibration screen offers
constexpr int MAX_PEN_DISTANCE = 70;
class Pen {
    private:
    Servo *servo;
    // Written by web requests while the main loop draws
    std::atomic<int> penDistance{-1};
    int slowSpeedDegPerSec = 90;
    int currentPosition = 90;
    bool down = false;
    public:
    Pen();
    void setRawValue(int rawValue);
    void setPenDistance(int value);
    // Fine-tunes an existing calibration while drawing. Doesn't move the pen, so it's safe to call
    // from a web request; followPenDistance does that. False if the pen isn't calibrated.
    bool adjustPenDistance(int value);
    // Moves a lowered pen to the pen distance if that was adjusted since. Main loop only.
    void followPenDistance();
    // Forgets the calibration, e.g. because the pen has to be swapped. Doesn't move the pen.
    void clearPenDistance();
    void slowUp();
    void slowDown();
    bool isDown();
    bool isReady() { return penDistance != -1; }
    int getPenDistance() { return penDistance; }
};
#endif