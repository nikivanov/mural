#ifndef Movement_h
#define Movement_h

#include "AccelStepper.h"
#include "Arduino.h"
#include "display.h"
#include "board.h"
#include "Preferences.h"
#if MURAL_HAS_TMC_UART
#include "TMCStepper.h"
#endif

// Motor driver parameters.
constexpr int printSpeedSteps = 650;
constexpr int  moveSpeedSteps = 2000;
constexpr long INFINITE_STEPS = 999999999;
constexpr long acceleration = 999999999;  // Essentially infinite, causing instant stop / start
constexpr int stepsPerRotation = 200 * MICROSTEPS;

// Geometry parameters:
// Effective diameter of the pulley+belts. Settable from the UI (see Movement::setPulleyDiameter);
// this is only the starting value. Use EStep calibration to refine it.
constexpr double defaultDiameter = 10.14926;          // [mm]
constexpr double midPulleyToWall = 41.0;    // (Height) distance from mid of pulley to wall [mm].
constexpr float homedStepOffsetMM = 40.0;   // Length of fully retracted belt hitting stop screw.
                                            // Measured from outer edge of screw to the point
                                            // of tangency between belt and pulley. [mm]
constexpr double mass_bot = 0.55;   // Mass of the mural bot [kg].
constexpr double g_constant = 9.81; // Earth's gravitational acceleration constant [m/s^2]. Please adjust when running Mural on other planets!
constexpr double pulleyAxisDistance = 89.50;  // [mm] Distance between the two pulley axes.
constexpr double axesToCenterOfMass = 10.0;   // [mm] Distance from line connecting pulley axes to center of mass of bot (projected onto wall plane).
                                              
// The tangent-point geometry (d_t, d_p, d_m) depends on the pulley diameter, so it's derived from it
// at runtime in Movement::updatePulleyGeometry() - see KinematicModel.md.
constexpr double belt_elongation_coefficient = 5e-5; // [m/N] elongation of the belts under force.
const int HOME_Y_OFFSET_MM = 350;   // Y coordinate of mural home position in image coordinate system [mm].


// Margins used for transformations of the coordinate systems:
constexpr double safeYFraction = 0.25;           // Top Margin: Image top to topDistance line.
constexpr double safeXFraction = 0.2;           // Left and right margin: from draw area boundaries to line from each pin straight down.

// Variables used for debugging:
// constexpr int sleepDurationAfterMove_ms = 0;    // Delay after linear movement [ms], e.g. 50.

// A sub-rectangle of the safe drawing area the bot is restricted to, in safe-area coordinates [mm].
struct DrawingArea {
    double x = 0;           // Offset from the left edge of the safe area.
    double y = 0;           // Offset from the top edge of the safe area.
    double width = 0;
    double maxHeight = -1;  // <= 0 means unlimited.
    DrawingArea() {}
    DrawingArea(double x, double y, double width, double maxHeight) : x(x), y(y), width(width), maxHeight(maxHeight) {}
    bool hasMaxHeight() const { return maxHeight > 0; }
};

class Movement{
private:
    int topDistance;            // Distance between pins (d_pins) [mm].
    double diameter;             // Effective diameter of the pulley+belts [mm]. Settable from the UI, persisted in NVS.
    double circumference;        // = diameter * PI [mm]. Kept in sync with diameter.
    // Derived from diameter by updatePulleyGeometry(). q = diameter / (2 * sqrt(2)) is the offset of each
    // belt tangent point from its pulley center, in both x and y.
    double d_t;                  // [mm] Distance of tangent points, where belts touch the pulleys. = axis distance - 2q.
    double d_p;                  // [mm] Distance from Q to center of pen. = q.
    double d_m;                  // [mm] Distance from line connecting tangent points to center of mass of bot (projected onto wall plane).
                                 // The point where d_m and d_t meet shall be called Q. = axesToCenterOfMass + q.
    void updatePulleyGeometry(); // Recomputes circumference, d_t, d_p and d_m from diameter.
    Preferences preferences;
    double minSafeY;
    double minSafeXOffset;
    double width;               // width of the safe drawing area [mm]
    DrawingArea drawingArea;    // Sub-area the drawing is restricted to, within the safe area.
    volatile bool moving;
    bool homed;
    double X = -1;              // Location of Pen in x [mm].
    double Y = -1;              // Location of Pen in y [mm].
    bool startedHoming;
    AccelStepper *leftMotor;
    AccelStepper *rightMotor;
#if MURAL_HAS_TMC_UART
    HardwareSerial *tmcSerial;
    TMC2209Stepper *leftDriver;
    TMC2209Stepper *rightDriver;
#endif
    Display *display;
    void setOrigin();

    struct Lengths {
        int left;
        int right;
        Lengths(int left, int right) {
            this->left = left;
            this->right = right;
        }
        Lengths() {

        }
    };

    Lengths getBeltLengths(double x, double y);

    double gamma_last_position = 0.0;   // [rad] The last known inclination of the mural bot. As the angle changes only slowly 
                                        // with position we can compute updates faster by keeping track of the last solution.
    inline void getLeftTangentPoint(const double frameX, const double frameY, const double gamma, double& x_PL, double& y_PL) const;
    inline void getRightTangentPoint(const double frameX, const double frameY, const double gamma, double& x_PR, double& y_PR) const;
    void getBeltAngles(const double frameX, const double frameY, const double gamma, double& phi_L, double& phi_R) const;
    void getBeltForces(const double phi_L, const double phi_R, double& F_L, double&F_R) const;
    double solveTorqueEquilibrium(const double phi_L, const double phi_R, const double F_L, const double F_R, const double gamma_start) const;
    double getDilationCorrectedBeltLength(double belt_length, double F_belt) const;
    
public:
    Movement(Display *display);
    struct Point {
        double x;
        double y;
        Point(double x, double y) {
            this->x = x;
            this->y = y;
        }
        Point() {
        }
    };

    static double distanceBetweenPoints(Point point1, Point point2) {
        return sqrt(pow(point2.x - point1.x, 2) + pow(point2.y - point1.y, 2));
    }

    bool isMoving();
    bool hasStartedHoming();
    bool isHomed();
    // Forgets the home position, e.g. before the belts are retracted again or after the
    // hanger distance changes. Moves are refused until the bot is homed again.
    void unhome();
    double getWidth();
    Point getCoordinates();
    // Sets the hanger distance and the drawing area within the resulting safe area.
    // Returns false and leaves the current configuration untouched if the area is invalid.
    bool setDrawingArea(const int topDistance, const DrawingArea area, String &error);
    // Checks that the area fits in the safe area for the given hanger distance.
    static bool validateDrawingArea(const int topDistance, const DrawingArea &area, String &error);
    DrawingArea getDrawingArea();
    int getTopDistance();
    double getPulleyDiameter();
    void setPulleyDiameter(const double diameter);
    void leftStepper(const int dir);
    void rightStepper(const int dir);
    int extendToHome();
    void runSteppers();
    float beginLinearTravel(double x, double y, int speed);

    // Used for calibration of the esteps.
    void extendBelts(int distanceMm);

    Point getHomeCoordinates();
    void disableMotors();
};

#endif