#include "pathplanner.h"
#include "ramp.h"
#include <cmath>

void PathPlanner::reset(double x, double y) {
    first = 0;
    count = 0;
    this->x = endX = x;
    this->y = endY = y;
    speed = 0;
    moveRemaining = 0;
    remaining = 0;
}

void PathPlanner::setLimits(double acceleration, double cornerSpeed) {
    this->acceleration = acceleration;
    this->cornerSpeed = cornerSpeed;
}

double PathPlanner::getJunctionSpeed(double turn, double shorter, double acceleration, double cornerSpeed) {
    if (turn < 1e-4) {
        return INFINITY;
    }
    // A sharp corner is taken at once. The velocity changes by 2 * speed * sin(turn / 2), which may be
    // as much as reversing at cornerSpeed.
    const double corner = cornerSpeed / sin(turn / 2);
    // Many small turns in a row are a curve of radius shorter / turn: limit its centripetal acceleration
    const double curve = sqrt(acceleration * shorter / turn);
    return fmax(cornerSpeed, fmin(corner, curve));
}

bool PathPlanner::add(double x, double y, double maxSpeed) {
    const double dx = x - endX;
    const double dy = y - endY;
    const double length = sqrt(dx * dx + dy * dy);
    if (length < 1e-6) {
        return true;
    }
    if (isFull()) {
        return false;
    }

    Move &move = at(count);
    move.x = x;
    move.y = y;
    move.directionX = float(dx / length);
    move.directionY = float(dy / length);
    move.length = float(length);
    move.maxSpeed = float(maxSpeed);
    move.junctionSpeed = 0;
    if (count > 0) {
        const Move &previous = at(count - 1);
        const double dot = previous.directionX * move.directionX + previous.directionY * move.directionY;
        const double cross = previous.directionX * move.directionY - previous.directionY * move.directionX;
        const double turn = fabs(atan2(cross, dot));
        const double junction = getJunctionSpeed(turn, fmin(previous.length, length), acceleration, cornerSpeed);
        move.junctionSpeed = float(fmin(junction, fmin(previous.maxSpeed, maxSpeed)));
    } else {
        moveRemaining = length;
    }
    move.entrySpeed = 0;
    count++;
    endX = x;
    endY = y;
    remaining += length;

    // The path used to end where this move starts. Find out how much faster the moves before it may
    // go now, up to the one that isn't affected anymore. The first one is already under way.
    double exitSpeed = 0;
    for (int i = count - 1; i > 0; i--) {
        Move &m = at(i);
        const float entry = fminf(m.junctionSpeed, float(sqrt(exitSpeed * exitSpeed + 2 * acceleration * m.length)));
        if (entry == m.entrySpeed) {
            break;
        }
        m.entrySpeed = entry;
        exitSpeed = entry;
    }
    return true;
}

void PathPlanner::advance(double dt) {
    while (dt > 0 && count > 0) {
        const Move &move = at(0);
        const double before = moveRemaining;
        Ramp::advance(speed, moveRemaining, count > 1 ? at(1).entrySpeed : 0, move.maxSpeed, acceleration, dt);
        remaining -= before - moveRemaining;
        // Measured from the end, so that rounding errors don't add up
        x = move.x - move.directionX * moveRemaining;
        y = move.y - move.directionY * moveRemaining;
        if (moveRemaining <= 1e-9) {
            x = move.x;
            y = move.y;
            first = (first + 1) % CAPACITY;
            count--;
            moveRemaining = count > 0 ? at(0).length : 0;
        }
    }
    if (count == 0) {
        speed = 0;
        remaining = 0;
    }
}
