#ifndef Runner_h
#define Runner_h
#include <vector>
#include <functional>
#include <atomic>
#include "movement.h"
#include "tasks/task.h"
#include "pen.h"
#include "display.h"
#include "SD.h"

// A rectangle in drawing-area coordinates [mm].
struct MarkRect {
    double x = 0;
    double y = 0;
    double width = 0;
    double height = 0;
    MarkRect() {}
    MarkRect(double x, double y, double width, double height) : x(x), y(y), width(width), height(height) {}
};

// When Mural stops a drawing to have its pen swapped by itself.
struct PenSwapInterval {
    enum Mode {Off, Distance, Time};
    Mode mode = Off;
    double every = 0;   // Distance: drawn with the pen down [m]. Time: spent drawing [min].
};

class Runner {
    public:
    // A pen swap interrupts the drawing: Mural lifts the pen, moves to the park position and waits
    // there until resumeAfterPenSwap(), then returns to where it stopped and carries on.
    // SwapDue: waiting for the pen to be lifted, or for the current move to end if requested.
    enum PenSwapStatus {SwapNone, SwapDue, SwapMoving, SwapWaiting, SwapReturning};
    enum JobType {None, Drawing, Marking};
    // Where the bot goes once a drawing is done. Except for Home, these are the corners and
    // edge midpoints of the drawing area, in reading order.
    enum ParkPosition {ParkTopLeft, ParkTopCenter, ParkTopRight,
                       ParkMiddleLeft, ParkHome, ParkMiddleRight,
                       ParkBottomLeft, ParkBottomCenter, ParkBottomRight};
    // Parses a /run park parameter ("topLeft", "home", "bottomCenter"...). False if unknown.
    static bool parseParkPosition(const String &value, ParkPosition &out);

    private:
    Movement *movement;
    Pen *pen;
    Display *display;
    void initTaskProvider();
    Task* getNextTask();
    Task* getNextFileTask();
    void finish();
    Task* currentTask;      // NULL between two tasks
    bool taskStarted = false;
    bool stopped;
    JobType job = None;
    File openedFile;
    double totalDistance;
    double distanceSoFar;
    Movement::Point startPosition;
    Movement::Point targetPosition;
    int progress;
    ParkPosition park = ParkHome;
    // Height of the drawing being drawn, from its commands file [mm]
    double drawingHeight = 0;
    // Tasks run after the file (drawing) or instead of it (marking), in order.
    std::vector<Task*> queue;
    size_t queueIx = 0;
    bool loggedClamp = false;
    // Called when the current drawing job runs to the end
    std::function<void()> onDrawingDone;
    Movement::Point toSafeCoordinates(double x, double y);
    PenSwapInterval swapInterval;
    // Read by web requests while the main loop draws, as are the counters below
    std::atomic<PenSwapStatus> swapStatus{SwapNone};
    // Set by web requests, handled by run()
    std::atomic<bool> swapRequested{false};
    std::atomic<bool> resumeRequested{false};
    // Counted from the start of the drawing or the last swap
    std::atomic<float> drawnSinceSwap{0};           // [mm]
    std::atomic<unsigned long> swapTimerStart{0};   // millis()
    Movement::Point swapReturnPosition;
    bool swapReturnPenDown = false;
    // Moves of the swap in progress, run before anything else
    std::vector<Task*> swapQueue;
    size_t swapQueueIx = 0;
    bool isSwapIntervalOver();
    // Starts a swap if one is due and Mural may stop here. Called between two tasks.
    void updatePenSwap();
    void resetPenSwap();
    void queueMove(double safeX, double safeY);
    Movement::Point getParkCoordinates();
    public:
    Runner(Movement *movement, Pen *pen, Display *display);
    // Draws the commands uploaded to the SD card. Throws if the file is missing or malformed.
    // Once the drawing is finished Mural moves to park, then onDone is called from run().
    void start(const MotionSettings &motion, ParkPosition park = ParkHome, PenSwapInterval swapInterval = PenSwapInterval(),
               std::function<void()> onDone = nullptr);
    // Draws an L-shaped mark of armLength mm pointing inwards at each corner of rect,
    // which is in drawing-area coordinates and must already lie inside the area.
    void startMarks(MarkRect rect, double armLength);
    void run();
    void dryRun();
    bool isRunning();
    JobType getJob();
    int getProgress();
    // Swaps the pen as soon as the moves Mural has already planned end, usually just the current one,
    // even in the middle of a line. False if Mural isn't drawing or is already swapping the pen.
    // Safe to call from a web request.
    bool requestPenSwap();
    // Carries on drawing once the pen is swapped. Safe to call from a web request.
    void resumeAfterPenSwap();
    bool isWaitingForPenSwap();
    PenSwapStatus getPenSwapStatus();
    PenSwapInterval getPenSwapInterval();
    // How much of the interval is used up, in its unit. 0 if swaps are off.
    double getPenSwapElapsed();
};
#endif
