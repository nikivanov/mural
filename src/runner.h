#ifndef Runner_h
#define Runner_h
#include <vector>
#include <functional>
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

class Runner {
    public:
    enum JobType {None, Drawing, Marking};

    private:
    Movement *movement;
    Pen *pen;
    Display *display;
    void initTaskProvider();
    Task* getNextTask();
    Task* getNextFileTask();
    void finish();
    Task* currentTask;
    bool stopped;
    JobType job = None;
    File openedFile;
    double totalDistance;
    double distanceSoFar;
    Movement::Point startPosition;
    Movement::Point targetPosition;
    int progress;
    int speed;
    // Tasks run after the file (drawing) or instead of it (marking), in order.
    std::vector<Task*> queue;
    size_t queueIx = 0;
    bool loggedClamp = false;
    // Called when the current drawing job runs to the end
    std::function<void()> onDrawingDone;
    Movement::Point toSafeCoordinates(double x, double y);
    void queueMove(double safeX, double safeY);
    public:
    Runner(Movement *movement, Pen *pen, Display *display);
    // Draws the commands uploaded to the SD card. Throws if the file is missing or malformed.
    // onDone is called from run() once the drawing is finished and Mural is back home.
    void start(int speed, std::function<void()> onDone = nullptr);
    // Draws an L-shaped mark of armLength mm pointing inwards at each corner of rect,
    // which is in drawing-area coordinates and must already lie inside the area.
    void startMarks(MarkRect rect, double armLength);
    void run();
    void dryRun();
    bool isRunning();
    JobType getJob();
    int getProgress();
};
#endif
