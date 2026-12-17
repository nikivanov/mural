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
    void queueMove(double safeX, double safeY);
    Movement::Point getParkCoordinates();
    public:
    Runner(Movement *movement, Pen *pen, Display *display);
    // Draws the commands uploaded to the SD card. Throws if the file is missing or malformed.
    // Once the drawing is finished Mural moves to park, then onDone is called from run().
    void start(int speed, ParkPosition park = ParkHome, std::function<void()> onDone = nullptr);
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
