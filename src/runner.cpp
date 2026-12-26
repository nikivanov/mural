#include "runner.h"
#include "tasks/movementtask.h"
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
    targetPosition = startPosition;
    resetPenSwap();

    queue.clear();
    queueIx = 0;
    queue.push_back(new MovementTask(movement, pen, getParkCoordinates()));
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

void Runner::start(const MotionSettings &motion, ParkPosition park, PenSwapInterval swapInterval, std::function<void()> onDone) {
    if (!stopped) {
        throw std::invalid_argument("busy");
    }
    this->park = park;
    this->swapInterval = swapInterval;
    initTaskProvider();
    movement->setMotion(motion);
    onDrawingDone = onDone;
    job = Drawing;
    stopped = false;
}

void Runner::queueMove(double safeX, double safeY) {
    queue.push_back(new MovementTask(movement, pen, Movement::Point(safeX, safeY)));
}

void Runner::startMarks(MarkRect rect, double armLength) {
    if (!stopped) {
        throw std::invalid_argument("busy");
    }
    movement->setMotion(MotionSettings());
    swapInterval = PenSwapInterval();
    resetPenSwap();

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
    queue.push_back(new PenTask(true, movement, pen));
    for (auto &corner : corners) {
        const double cx = corner[0];
        const double cy = corner[1];
        const double towardsMiddleX = cx == left ? armX : -armX;
        const double towardsMiddleY = cy == top ? armY : -armY;
        queueMove(cx, cy + towardsMiddleY);
        queue.push_back(new PenTask(false, movement, pen));
        queueMove(cx, cy);
        queueMove(cx + towardsMiddleX, cy);
        queue.push_back(new PenTask(true, movement, pen));
    }
    auto home = movement->getHomeCoordinates();
    queueMove(home.x, home.y);

    Serial.printf("Marking corners of %.1f, %.1f, %.1f x %.1f (safe-area coordinates), arm %.1f\n",
                  left, top, rect.width, rect.height, armLength);

    totalDistance = 0;  // no progress reporting for marks
    progress = -1;
    job = Marking;
    stopped = false;
}

Task *Runner::getNextFileTask() {
    auto line = openedFile.readStringUntil('\n');
    if (line.charAt(0) == 'p')
    {
        if (line.charAt(1) == '1')
        {
            return new PenTask(false, movement, pen);
        }
        else
        {
            return new PenTask(true, movement, pen);
        }
    }
    else
    {
        auto x = line.substring(0, line.indexOf(" ")).toDouble();
        auto y = line.substring(line.indexOf(" ") + 1).toDouble();
        targetPosition = toSafeCoordinates(x, y);
        return new MovementTask(movement, pen, targetPosition);
    }
}

Task *Runner::getNextTask()
{
    if (swapQueueIx < swapQueue.size()) {
        return swapQueue[swapQueueIx++];
    }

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
    resetPenSwap();
    // Whatever moves next isn't part of this job
    movement->setMotion(MotionSettings());
    movement->logStats();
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

    if (swapStatus == SwapWaiting) {
        if (!resumeRequested || movement->isMoving()) {
            return;
        }
        // The pen was moved to test it, and Mural may have been raised or lowered
        Serial.println("Pen swapped, returning to the drawing");
        swapQueue.clear();
        swapQueueIx = 0;
        swapQueue.push_back(new PenTask(true, movement, pen));
        swapQueue.push_back(new MovementTask(movement, pen, swapReturnPosition));
        if (swapReturnPenDown) {
            swapQueue.push_back(new PenTask(false, movement, pen));
        }
        swapStatus = SwapReturning;
        resumeRequested = false;
        display->showDrawing(getProgress());
        return;
    }

    if (currentTask == NULL) {
        // Moves are taken from the file only when the bot needs them. That way a pen swap doesn't have
        // to wait for moves that aren't due yet.
        if (!movement->canQueueMove()) {
            return;
        }
        // The last move of a swap is queued, but Mural may still be on its way to the park position
        if (swapStatus == SwapMoving && swapQueueIx >= swapQueue.size() && !movement->settle()) {
            return;
        }
        updatePenSwap();
        if (swapStatus == SwapWaiting) {
            return;
        }
        currentTask = getNextTask();
        if (currentTask == NULL) {
            if (movement->settle()) {
                finish();
            }
            return;
        }
        taskStarted = false;
    }

    if (!taskStarted) {
        if (!currentTask->canStart()) {
            return;
        }
        currentTask->startRunning();
        taskStarted = true;
    }

    if (currentTask->isDone())
    {
        // Counted once a move is queued, slightly ahead of the pen
        if (job == Drawing && totalDistance > 0 && currentTask->name() == MovementTask::NAME) {
            auto distanceCovered = Movement::distanceBetweenPoints(startPosition, targetPosition);
            distanceSoFar += distanceCovered;
            if (pen->isDown()) {
                drawnSinceSwap = drawnSinceSwap + float(distanceCovered);
            }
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
        currentTask = NULL;
    }
}

bool Runner::isSwapIntervalOver() {
    return swapInterval.mode != PenSwapInterval::Off && getPenSwapElapsed() >= swapInterval.every;
}

void Runner::resetPenSwap() {
    swapQueue.clear();
    swapQueueIx = 0;
    swapRequested = false;
    resumeRequested = false;
    drawnSinceSwap = 0;
    swapTimerStart = millis();
    swapStatus = SwapNone;
}

void Runner::updatePenSwap() {
    if (swapQueueIx < swapQueue.size()) {
        return;
    }
    if (swapStatus == SwapMoving) {
        Serial.println("Parked, waiting for the pen to be swapped");
        display->showPenSwap();
        swapStatus = SwapWaiting;
        return;
    }
    if (swapStatus == SwapReturning) {
        // Also forgets a swap requested in the meantime
        resetPenSwap();
        return;
    }

    // Once the file is drawn Mural is on its way to the park position anyway
    if (job != Drawing || !openedFile || !openedFile.available()) {
        swapStatus = SwapNone;
        return;
    }
    if (!swapRequested && !isSwapIntervalOver()) {
        return;
    }
    // A line is finished before a swap that came up by itself. A requested one can't wait for
    // that: the pen may be dry, and some drawings are a single line.
    if (!swapRequested && pen->isDown()) {
        swapStatus = SwapDue;
        return;
    }

    swapReturnPosition = movement->getTargetCoordinates();
    swapReturnPenDown = pen->isDown();
    Serial.printf("Pausing at %.1f, %.1f to swap the pen\n", swapReturnPosition.x, swapReturnPosition.y);
    swapQueue.clear();
    swapQueueIx = 0;
    swapQueue.push_back(new PenTask(true, movement, pen));
    swapQueue.push_back(new MovementTask(movement, pen, getParkCoordinates()));
    swapRequested = false;
    swapStatus = SwapMoving;
}

bool Runner::requestPenSwap() {
    const PenSwapStatus status = swapStatus;
    if (stopped || job != Drawing || (status != SwapNone && status != SwapDue)) {
        return false;
    }
    swapRequested = true;
    return true;
}

void Runner::resumeAfterPenSwap() {
    resumeRequested = true;
}

bool Runner::isWaitingForPenSwap() {
    return swapStatus == SwapWaiting && !resumeRequested;
}

Runner::PenSwapStatus Runner::getPenSwapStatus() {
    const PenSwapStatus status = swapStatus;
    return status == SwapNone && swapRequested ? SwapDue : status;
}

PenSwapInterval Runner::getPenSwapInterval() {
    return swapInterval;
}

double Runner::getPenSwapElapsed() {
    switch (swapInterval.mode) {
        case PenSwapInterval::Distance:
            return drawnSinceSwap / 1000.0;
        case PenSwapInterval::Time:
            return (millis() - swapTimerStart) / 60000.0;
        default:
            return 0;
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
    swapInterval = PenSwapInterval();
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
