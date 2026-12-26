#ifndef Ramp_h
#define Ramp_h
#include <cmath>

// Straight-line motion with limited acceleration, shared by the pen's path and plain belt moves.
namespace Ramp {
    // Moves for up to time t along a stretch with remaining mm left, no faster than maxSpeed, and slow
    // enough to leave the stretch at exitSpeed or less. Expects that speed can still be brought down to
    // exitSpeed in time. Updates speed and remaining, and takes the time spent off t: what is left of
    // it once remaining is 0 belongs to the next stretch.
    inline void advance(double &speed, double &remaining, double exitSpeed, double maxSpeed, double acceleration, double &t) {
        const double half = acceleration * t / 2;
        double next = fmin(speed + acceleration * t, maxSpeed);
        // The speed at the end of t from which braking just about reaches exitSpeed:
        // next^2 = exitSpeed^2 + 2a * (remaining - (speed + next) / 2 * t), solved for next
        const double root = half * half - 2 * half * speed + exitSpeed * exitSpeed + 2 * acceleration * remaining;
        next = root > 0 ? fmin(next, sqrt(root) - half) : -1;

        const double distance = (speed + next) / 2 * t;
        if (next >= 0 && distance < remaining) {
            speed = next;
            remaining -= distance;
            t = 0;
            return;
        }

        // The end is less than t away: change speed evenly until there
        const double endSpeed = fmin(fmin(exitSpeed, maxSpeed), sqrt(speed * speed + 2 * acceleration * remaining));
        const double sum = speed + endSpeed;
        const double timeToEnd = sum > 0 ? 2 * remaining / sum : 0;
        if (timeToEnd <= t) {
            speed = endSpeed;
            remaining = 0;
            t -= timeToEnd;
            return;
        }
        const double change = (endSpeed * endSpeed - speed * speed) / (2 * remaining);
        remaining = fmax(0, remaining - (speed + change * t / 2) * t);
        speed += change * t;
        t = 0;
    }

    // Time it takes to cover distance from standstill to standstill.
    inline double duration(double distance, double maxSpeed, double acceleration) {
        return distance < maxSpeed * maxSpeed / acceleration
            ? 2 * sqrt(distance / acceleration)
            : distance / maxSpeed + maxSpeed / acceleration;
    }
}

#endif
