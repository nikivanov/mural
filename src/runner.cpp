#include "runner.h"
#include "tasks/movementtask.h"
#include "tasks/interpolatingmovementtask.h"
#include "tasks/pentask.h"
#include "pen.h"
#include "display.h"
#include "SD.h"
using namespace std;

Runner::Runner(Movement *movement, Pen *pen, Display *display) {
    stopped = true;
    currentTask = NULL;
    this->movement = movement;
    this->pen = pen;
    this->display = display;
}

void Runner::initTaskProvider() {
    openedFile = SD.open("/commands");
    if (!openedFile || !openedFile.available()) {
        Serial.println("Failed to open file");
        throw std::invalid_argument("No File");
    }

    auto line = openedFile.readStringUntil('\n');
    if (line.charAt(0) == 'd') {
        totalDistance = line.substring(1, line.length() - 1).toDouble();
    } else {
        Serial.println("Bad file - no distance");
        openedFile.close();
        throw std::invalid_argument("bad file");
    }

    auto heightLine = openedFile.readStringUntil('\n');
    if (heightLine.charAt(0) == 'h') {
        drawingHeight = heightLine.substring(1, heightLine.length() - 1).toDouble();
        auto area = movement->getDrawingArea();
        if (area.hasMaxHeight() && drawingHeight > area.maxHeight + 0.5) {
            Serial.printf("Drawing height %.1f exceeds the area's max height %.1f, it will be clamped\n", drawingHeight, area.maxHeight);
        }
    } else {
        Serial.println("Bad file - no height");
        openedFile.close();
        throw std::invalid_argument("bad file");
    }

    Serial.println("Total distance to travel: " + String(totalDistance));

    distanceSoFar = 0;
    progress = -1; // so 0% appears right away
    loggedClamp = false;
    startPosition = movement->getCoordinates();

    queue.clear();
    queueIx = 0;
    queue.push_back(new InterpolatingMovementTask(movement, getParkCoordinates(), speed));
}

bool Runner::parseParkPosition(const String &value, ParkPosition &out) {
    static const char *names[] = {"topLeft", "topCenter", "topRight",
                                  "middleLeft", "home", "middleRight",
                                  "bottomLeft", "bottomCenter", "bottomRight"};
    for (int i = 0; i < 9; i++) {
        if (value == names[i]) {
            out = ParkPosition(i);
            return true;
        }
    }
    return false;
}

// In safe-area coordinates. The bottom edge is the area's max height, or the drawing's
// height if the area has none.
Movement::Point Runner::getParkCoordinates() {
    if (park == ParkHome) {
        return movement->getHomeCoordinates();
    }
    const DrawingArea area = movement->getDrawingArea();
    const double height = area.hasMaxHeight() ? area.maxHeight : max(0.0, drawingHeight);
    const int col = park % 3;
    const int row = park / 3;
    return Movement::Point(area.x + area.width * col / 2, area.y + height * row / 2);
}

void Runner::start(int speed, ParkPosition park, std::function<void()> onDone) {
    if (!stopped) {
        throw std::invalid_argument("busy");
    }
    this->speed = speed;
    this->park = park;
    initTaskProvider();
    onDrawingDone = onDone;
    job = Drawing;
    currentTask = getNextTask();
    currentTask->startRunning();
    stopped = false;
}

void Runner::queueMove(double safeX, double safeY) {
    queue.push_back(new InterpolatingMovementTask(movement, Movement::Point(safeX, safeY), speed));
}

void Runner::startMarks(MarkRect rect, double armLength) {
    if (!stopped) {
        throw std::invalid_argument("busy");
    }
    speed = printSpeedSteps;

    const DrawingArea area = movement->getDrawingArea();
    const double left = area.x + rect.x;
    const double top = area.y + rect.y;
    const double right = left + rect.width;
    const double bottom = top + rect.height;
    // Arms never cross the middle of the rectangle, so small rectangles still get distinct marks
    const double armX = min(armLength, rect.width / 2);
    const double armY = min(armLength, rect.height / 2);

    queue.clear();
    queueIx = 0;
    // Each corner: travel to the end of the vertical arm, lower the pen, draw through the corner
    // to the end of the horizontal arm, lift. Clockwise from the top left keeps travel short.
    const double corners[4][2] = {{left, top}, {right, top}, {right, bottom}, {left, bottom}};
    queue.push_back(new PenTask(true, pen));
    for (auto &corner : corners) {
        const double cx = corner[0];
        const double cy = corner[1];
        const double towardsMiddleX = cx == left ? armX : -armX;
        const double towardsMiddleY = cy == top ? armY : -armY;
        queueMove(cx, cy + towardsMiddleY);
        queue.push_back(new PenTask(false, pen));
        queueMove(cx, cy);
        queueMove(cx + towardsMiddleX, cy);
        queue.push_back(new PenTask(true, pen));
    }
    auto home = movement->getHomeCoordinates();
    queueMove(home.x, home.y);

    Serial.printf("Marking corners of %.1f, %.1f, %.1f x %.1f (safe-area coordinates), arm %.1f\n",
                  left, top, rect.width, rect.height, armLength);

    totalDistance = 0;  // no progress reporting for marks
    progress = -1;
    job = Marking;
    currentTask = getNextTask();
    currentTask->startRunning();
    stopped = false;
}

Task *Runner::getNextFileTask() {
    auto line = openedFile.readStringUntil('\n');
    if (line.charAt(0) == 'p')
    {
        if (line.charAt(1) == '1')
        {
            return new PenTask(false, pen);
        }
        else
        {
            return new PenTask(true, pen);
        }
    }
    else
    {
        auto x = line.substring(0, line.indexOf(" ")).toDouble();
        auto y = line.substring(line.indexOf(" ") + 1).toDouble();
        targetPosition = toSafeCoordinates(x, y);
        return new InterpolatingMovementTask(movement, targetPosition, speed);
    }
}

Task *Runner::getNextTask()
{
    if (job == Drawing && openedFile && openedFile.available())
    {
        return getNextFileTask();
    }

    if (queueIx < queue.size()) {
        return queue[queueIx++];
    }

    return NULL;
}

void Runner::finish() {
    if (openedFile) {
        openedFile.close();
    }
    // Every queued task has been handed out and deleted by run()
    queue.clear();
    queueIx = 0;
    stopped = true;
    Serial.println(job == Drawing ? "Drawing finished" : "Marking finished");
    std::function<void()> done;
    if (job == Drawing) {
        done = onDrawingDone;
        // Replace the progress bar, Mural is parked by now
        display->showAddress();
    }
    onDrawingDone = nullptr;
    job = None;
    if (done) {
        done();
    }
}

// Commands are in drawing-area coordinates. Keep them inside the drawing area, then
// shift them into the safe-area coordinates Movement works in.
Movement::Point Runner::toSafeCoordinates(double x, double y) {
    const DrawingArea area = movement->getDrawingArea();
    const double maxY = area.hasMaxHeight() ? area.maxHeight : INFINITY;
    const double clampedX = max(0.0, min(area.width, x));
    const double clampedY = max(0.0, min(maxY, y));
    if ((clampedX != x || clampedY != y) && !loggedClamp) {
        Serial.printf("Clamped %.1f, %.1f into the drawing area\n", x, y);
        loggedClamp = true;
    }
    return Movement::Point(area.x + clampedX, area.y + clampedY);
}

void Runner::run()
{
    if (stopped)
    {
        return;
    }

    if (currentTask->isDone())
    {
        if (job == Drawing && totalDistance > 0 && currentTask->name() == InterpolatingMovementTask::NAME) {
            auto distanceCovered = Movement::distanceBetweenPoints(startPosition, targetPosition);
            distanceSoFar += distanceCovered;
            startPosition = targetPosition;
            auto newProgress = int(floor(distanceSoFar / totalDistance * 100));
            if (newProgress > 100) {
                newProgress = 100;
            }
            if (progress != newProgress) {
                Serial.println("Progress: " + String(newProgress));
                progress = newProgress;
                display->showDrawing(progress);
            }
        }
        delete currentTask;
        currentTask = getNextTask();
        if (currentTask != NULL)
        {
            currentTask->startRunning();
        }
        else
        {
            finish();
        }
    }
}

bool Runner::isRunning() {
    return !stopped;
}

Runner::JobType Runner::getJob() {
    return job;
}

int Runner::getProgress() {
    return progress < 0 ? 0 : progress;
}

void Runner::dryRun() {
    park = ParkHome;
    initTaskProvider();
    job = Drawing;
    auto task = getNextTask();
    while (task != NULL) {
        delete task;
        task = getNextTask();
    }
    finish();
    Serial.println("All done");
}
