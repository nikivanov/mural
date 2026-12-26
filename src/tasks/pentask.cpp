#include "pentask.h"
PenTask::PenTask(bool up, Movement *movement, Pen *pen) {
    this->up = up;
    this->movement = movement;
    this->pen = pen;
}

bool PenTask::canStart() {
    return movement->settle();
}

void PenTask::startRunning() {
    Serial.println("Starting pen task " + String(up));
    if (up) {
        Serial.println("Pen is going up");
        pen->slowUp();
    } else {
        Serial.println("Pen is going down");
        pen->slowDown();
    }
    Serial.println("Pen task ran");
}

bool PenTask::isDone() {
    Serial.println("Pen task is done");
    return true;
}