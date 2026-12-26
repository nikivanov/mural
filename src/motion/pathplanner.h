#ifndef PathPlanner_h
#define PathPlanner_h
#include "motionsettings.h"

// Follows a path of straight moves with limited acceleration: looks ahead over the queued moves to
// find out how fast the pen may go, speeding up on long lines and slowing down in time for corners.
// It always plans to stop at the end of the last queued move, so running out of moves is safe.
// Plain C++ so it can be tested on a computer, see test/test_motion.
class PathPlanner {
    public:
    static constexpr int CAPACITY = 256;

    // Forgets all moves: the pen is at rest at x, y.
    void reset(double x, double y);
    // Only call while there are no moves.
    void setLimits(double acceleration, double cornerSpeed);
    // Appends a straight move. False if the queue is full.
    bool add(double x, double y, double maxSpeed);
    // Moves the pen along the path for a time of dt [s]. Does nothing once the path is finished.
    void advance(double dt);

    bool isFinished() const { return count == 0; }
    bool isFull() const { return count == CAPACITY; }
    double getX() const { return x; }
    double getY() const { return y; }
    double getSpeed() const { return speed; }
    // Length of the path that is still to be covered [mm].
    double getRemaining() const { return remaining; }

    // How fast the pen may go from one move into the next.
    // turn: the change of direction, from 0 (straight on) to pi (reversal) [rad].
    // shorter: length of the shorter of the two moves [mm].
    static double getJunctionSpeed(double turn, double shorter, double acceleration, double cornerSpeed);

    private:
    struct Move {
        double x, y;            // End of the move [mm].
        float directionX, directionY;
        float length;
        float maxSpeed;
        float junctionSpeed;    // How fast the turn into this move allows [mm/s].
        float entrySpeed;       // The same, but also slow enough for everything that follows.
    };
    Move moves[CAPACITY];
    int first = 0;
    int count = 0;
    double x = 0, y = 0;
    double endX = 0, endY = 0;  // End of the last queued move.
    double speed = 0;
    double moveRemaining = 0;   // What is left of the first move.
    double remaining = 0;
    double acceleration = MotionSettings().acceleration;
    double cornerSpeed = MotionSettings().cornerSpeed;
    Move &at(int ix) { return moves[(first + ix) % CAPACITY]; }
};

#endif
