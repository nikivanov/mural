#ifndef MovementTask_h
#define MovementTask_h
#include "movement.h"
#include "pen.h"
#include "task.h"
// Adds a straight line to the path. It's done as soon as the line is queued, so that the bot knows
// what comes next while it is still drawing.
class MovementTask : public Task {
    private:
    Movement *movement;
    Pen *pen;
    Movement::Point target;
    public:
    static const char* NAME;
    MovementTask(Movement *movement, Pen *pen, Movement::Point target);
    bool canStart();
    bool isDone();
    void startRunning();
    const char* name() {
        return NAME;
    }
};
#endif
