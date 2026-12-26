#include "movementtask.h"
const char* MovementTask::NAME = "MovementTask";

MovementTask::MovementTask(Movement *movement, Pen *pen, Movement::Point target) {
    this->movement = movement;
    this->pen = pen;
    this->target = target;
}

bool MovementTask::canStart() {
    return movement->canQueueMove();
}

// The pen only moves while the bot stands still, so it already is the way it will be during this move
void MovementTask::startRunning() {
    movement->queueMove(target.x, target.y, pen->isDown());
}

bool MovementTask::isDone() {
    return true;
}
