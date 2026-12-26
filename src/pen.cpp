#include "pen.h"
#include "board.h"
#include <stdexcept>

bool shouldStop(int currentDegree, int targetDegree, bool positive) {
    if (positive) {
        return currentDegree > targetDegree;
    } else {
        return currentDegree < targetDegree;
    }
}

void doSlowMove(Pen* pen, int startDegree, int targetDegree, int speedDegPerSec) {
    if (startDegree == targetDegree) {
        return;
    }

    auto startTime = millis();

    bool positive;
    if (targetDegree > startDegree) {
        positive = true;
    } else {
        positive = false;
    }

    auto currentDegree = startDegree;

    while (!(shouldStop(currentDegree, targetDegree, positive))) {
        pen->setRawValue(currentDegree);
        delay(10);

        auto currentTime = millis();
        auto deltaTime = currentTime - startTime;
        auto progressDegrees = int(double(deltaTime) / 1000 * speedDegPerSec);

        if (!positive) {
            progressDegrees = progressDegrees * -1;
        }

        currentDegree = startDegree + progressDegrees;
    }
    pen->setRawValue(targetDegree);
    delay(200);
}


Pen::Pen()
{
    servo = new Servo();
    servo->attach(PEN_SERVO_PIN);
    servo->write(70);
    currentPosition = 70;
}

void Pen::setRawValue(int rawValue) {
    this->servo->write(rawValue);
    currentPosition = rawValue;
    down = false;
}

void Pen::setPenDistance(int value) {
    Serial.println("Pen distance angle set to " + String(value));
    this->penDistance = value;
}

bool Pen::adjustPenDistance(int value) {
    int current = penDistance;
    // Never brings back a calibration that the main loop clears at the same moment
    while (current != -1) {
        if (penDistance.compare_exchange_weak(current, value)) {
            return true;
        }
    }
    return false;
}

void Pen::followPenDistance() {
    const int target = penDistance;
    if (down && target != -1 && target != currentPosition) {
        setRawValue(target);
        down = true;
    }
}

void Pen::clearPenDistance() {
    Serial.println("Pen distance cleared, the pen has to be calibrated again");
    this->penDistance = -1;
}

// Works without a calibration, since the lifted position doesn't depend on it
void Pen::slowUp() {
    doSlowMove(this, currentPosition, 90, slowSpeedDegPerSec);
    currentPosition = 90;
    down = false;
}

void Pen::slowDown() {
    // The distance may be adjusted during the move, followPenDistance catches up with that
    const int target = penDistance;
    if (target == -1) {
        throw std::invalid_argument("not ready");
    }

    doSlowMove(this, currentPosition, target, slowSpeedDegPerSec);
    currentPosition = target;
    down = true;
}

bool Pen::isDown() {
    return down;
}