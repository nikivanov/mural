#ifndef StepGenerator_h
#define StepGenerator_h
#include <cstdint>

// Makes the motors step. The main loop pushes the steps of the near future and a hardware timer
// emits them on time, so the main loop may be late by as much as is buffered.
namespace StepGenerator {
    // Sets up the pins and the timer. The timer's interrupt runs on the core this is called from.
    void begin();
    // Appends the steps for the next StepQueue::SLICE_SECONDS. Check isFull() first.
    void push(int left, int right);
    bool isFull();
    // Number of slices waiting.
    uint32_t size();
    // Starts emitting what was pushed.
    void start();
    bool isRunning();
    // Tells that nothing more follows what was pushed, so running out of steps is fine.
    void setEnding(bool ending);
    // True once every step was made.
    bool isDone();
    // Stops the timer.
    void stop();
    // How often the motors ran out of steps in the middle of a movement since the last call.
    uint32_t takeUnderruns();
}

#endif
