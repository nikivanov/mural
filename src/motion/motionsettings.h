#ifndef MotionSettings_h
#define MotionSettings_h

// How fast the bot moves, measured at the pen. The UI offers the same defaults, see ui/src/motion.ts.
struct MotionSettings {
    double drawSpeed = 25;      // [mm/s] Highest speed with the pen down.
    double travelSpeed = 40;    // [mm/s] Highest speed with the pen up.
    double acceleration = 200;  // [mm/s^2]
    // [mm/s] Speed the bot may keep through any change of direction, even a full reversal.
    // Lower is gentler and sharper, higher is faster.
    double cornerSpeed = 6.5;

    // Brings every setting into the range the bot can handle.
    void clamp() {
        drawSpeed = limit(drawSpeed, 1, 60);
        travelSpeed = limit(travelSpeed, 1, 60);
        acceleration = limit(acceleration, 20, 2000);
        cornerSpeed = limit(cornerSpeed, 0.5, drawSpeed < 30 ? drawSpeed : 30);
    }

    private:
    static double limit(double value, double low, double high) {
        // Written so that NaN ends up at low
        return value > low ? (value < high ? value : high) : low;
    }
};

#endif
