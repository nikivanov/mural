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
        throw std::invalid_argument("bad file");
    }

    auto heightLine = openedFile.readStringUntil('\n');
    if (heightLine.charAt(0) == 'h') {
        auto height = heightLine.substring(1, heightLine.length() - 1).toDouble();
        auto area = movement->getDrawingArea();
        if (area.hasMaxHeight() && height > area.maxHeight + 0.5) {
            Serial.printf("Drawing height %.1f exceeds the area's max height %.1f, it will be clamped\n", height, area.maxHeight);
        }
    } else {
        Serial.println("Bad file - no height");
        throw std::invalid_argument("bad file");
    }

    Serial.println("Total distance to travel: " + String(totalDistance));

    distanceSoFar = 0;
    progress = -1; // so 0% appears right away
    startPosition = movement->getCoordinates();

    auto homeCoordinates = movement->getHomeCoordinates();
    finishingSequence[0] = new InterpolatingMovementTask(movement, homeCoordinates, speed);
}

void Runner::start(int speed) {
    this->speed = speed;
    initTaskProvider();
    currentTask = getNextTask();
    currentTask->startRunning();
    stopped = false;
}

Task *Runner::getNextTask()
{
    if (openedFile.available())
    {
        auto line = openedFile.readStringUntil('\n');
        if (line.charAt(0) == 'p')
        {
            if (line.charAt(1) == '1')
            {
                //Serial.println("Pen down");
                return new PenTask(false, pen);
            }
            else
            {
                //Serial.println("Pen up");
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
    else
    {
        if (sequenceIx < (end(finishingSequence) - begin(finishingSequence))) {
            auto currentIx = sequenceIx;
            sequenceIx = sequenceIx + 1;
            return finishingSequence[currentIx];
        } else {
            // DistanceState::storeDistance(movement->getTopDistance());
            delay(200);
            ESP.restart();
            // unreachable
            return NULL;
        }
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
        if (currentTask->name() == InterpolatingMovementTask::NAME) {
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
            stopped = true;
        }
    }
}

void Runner::dryRun() {
    initTaskProvider();
    auto task = getNextTask();
    auto index = 1;
    while (task != NULL) {
        //Serial.println(String(index));
        index = index + 1;
        delete task;
        task = getNextTask();
    }
    Serial.println("All done");
}