#ifndef Pen_h
#define Pen_h
#include <ESP32Servo.h>
const int RETRACT_DISTANCE = 20;
class Pen {
    private:
    Servo *servo;
    int penDistance = -1;
    int slowSpeedDegPerSec = 90;
    int currentPosition = 90;
    public:
    Pen();
    void setRawValue(int rawValue);
    void setPenDistance(int value);
    // Forgets the calibration, e.g. because the pen has to be swapped. Doesn't move the pen.
    void clearPenDistance();
    void slowUp();
    void slowDown();
    bool isDown();
    bool isReady() { return penDistance != -1; }
    int getPenDistance() { return penDistance; }
};
#endif