#ifndef PenTask_h
#define PenTask_h
#include "movement.h"
#include "pen.h"
#include "task.h"
class PenTask : public Task {
    private:
    const char* NAME = "PenTask";
    Movement *movement;
    Pen *pen;
    bool up;
    public:
    PenTask(bool up, Movement *movement, Pen *pen);
    // Waits for the bot to stop
    bool canStart();
    bool isDone();
    void startRunning();
    const char* name() {
        return NAME;
    }
};
#endif