#include "movement.h"
#include "display.h"
#include "shiftregister.h"
#include <stdexcept>
#include <algorithm>

namespace {
    constexpr const char* PREFS_NAMESPACE = "mural";
    constexpr const char* PULLEY_DIAMETER_KEY = "diameter";

    // Starts a constant-speed move to target. The speed's sign must match the direction of
    // travel: AccelStepper's FUNCTION interface (MKS DLC32) and stop() both rely on it.
    void moveAtSpeed(AccelStepper *motor, long target, float speed) {
        motor->moveTo(target);
        motor->setSpeed(target >= motor->currentPosition() ? fabs(speed) : -fabs(speed));
    }
}

Movement::Movement(Display *display)
{
    this->display = display;

#if MURAL_HAS_TMC_UART
    tmcSerial = new HardwareSerial(1);
    tmcSerial->begin(115200, SERIAL_8N1, TMC_UART_RX_PIN, TMC_UART_TX_PIN);
    delay(100); // Allow TMC2209 drivers to power-on and UART to settle

    leftDriver = new TMC2209Stepper(tmcSerial, TMC_R_SENSE, LEFT_UART_ADDR);
    leftDriver->begin();
    leftDriver->toff(5);
    leftDriver->rms_current(TMC_RMS_CURRENT_MA);
    leftDriver->microsteps(MICROSTEPS);
    leftDriver->pwm_autoscale(true);
    Serial.printf("Left driver: conn=%d microsteps=%d rms: %d \n",
                  leftDriver->test_connection(), leftDriver->microsteps(), leftDriver->rms_current());

    rightDriver = new TMC2209Stepper(tmcSerial, TMC_R_SENSE, RIGHT_UART_ADDR);
    rightDriver->begin();
    rightDriver->toff(5);
    rightDriver->rms_current(TMC_RMS_CURRENT_MA);
    rightDriver->microsteps(MICROSTEPS);
    rightDriver->pwm_autoscale(true);
    Serial.printf("Right driver: conn=%d microsteps=%d rms: %d \n",
                  rightDriver->test_connection(), rightDriver->microsteps(), rightDriver->rms_current());
#endif

#if defined(MURAL_BOARD_MKS_DLC32)
    // Standalone drivers: microsteps come from the DIP switches, current from the Vref pots.
    ShiftRegister::begin();
    ShiftRegister::setMotorsEnabled(true);

    leftMotor = new AccelStepper(ShiftRegisterSteps::leftForward, ShiftRegisterSteps::leftBackward);
    rightMotor = new AccelStepper(ShiftRegisterSteps::rightForward, ShiftRegisterSteps::rightBackward);
#else
    // enable all motors
    pinMode(MOTOR_ENABLE_PIN, OUTPUT);
    digitalWrite(MOTOR_ENABLE_PIN, LOW);
    leftMotor = new AccelStepper(AccelStepper::DRIVER, LEFT_STEP_PIN, LEFT_DIR_PIN);
    leftMotor->setPinsInverted(LEFT_DIR_INVERTED);
    rightMotor = new AccelStepper(AccelStepper::DRIVER, RIGHT_STEP_PIN, RIGHT_DIR_PIN);
    rightMotor->setPinsInverted(RIGHT_DIR_INVERTED);
#endif

    leftMotor->setMaxSpeed(moveSpeedSteps);
    leftMotor->disableOutputs();
    rightMotor->setMaxSpeed(moveSpeedSteps);
    rightMotor->disableOutputs();

    topDistance = -1;
    preferences.begin(PREFS_NAMESPACE, false);
    diameter = preferences.getDouble(PULLEY_DIAMETER_KEY, defaultDiameter);
    updatePulleyGeometry();

    moving = false;
    homed = false;
    startedHoming = false;
};

bool Movement::validateDrawingArea(const int distance, const DrawingArea &area, String &error) {
    constexpr double tolerance = 0.5;   // [mm] allow for rounding on the client
    if (distance <= 0) {
        error = "Hanger distance must be positive";
        return false;
    }
    const double safeWidth = distance - 2 * safeXFraction * distance;
    if (area.x < 0 || area.y < 0) {
        error = "Offsets must not be negative";
        return false;
    }
    if (area.width <= 0) {
        error = "Width must be positive";
        return false;
    }
    if (area.x + area.width > safeWidth + tolerance) {
        error = "Drawing area exceeds the safe width of " + String(int(safeWidth)) + "mm";
        return false;
    }

    return true;
}

bool Movement::setDrawingArea(const int distance, const DrawingArea area, String &error) {
    if (!validateDrawingArea(distance, area, error)) {
        return false;
    }

    topDistance = distance;                         // = d_pins [mm]
    minSafeY = safeYFraction * topDistance;         // = top_margin * d_pins [mm]
    minSafeXOffset = safeXFraction * topDistance;   // = side_margin * d_pins [mm]
    width = topDistance - 2 * minSafeXOffset;       // width of the safe drawing area [mm]

    drawingArea = DrawingArea(area.x, area.y, std::min(area.width, width - area.x), area.hasMaxHeight() ? area.maxHeight : -1);
    Serial.printf("Drawing area set: topDistance=%d x=%.1f y=%.1f width=%.1f maxHeight=%.1f\n", topDistance,
                  drawingArea.x, drawingArea.y, drawingArea.width, drawingArea.maxHeight);
    return true;
}

DrawingArea Movement::getDrawingArea() {
    return drawingArea;
}

void Movement::setOrigin()
{
    const int homedStepsOffset = int((homedStepOffsetMM / circumference) * stepsPerRotation);
    leftMotor->setCurrentPosition(homedStepsOffset);
    rightMotor->setCurrentPosition(homedStepsOffset);
    homed = true;
};

void Movement::leftStepper(const int dir)
{
    if (dir > 0)
    {
        moveAtSpeed(leftMotor, leftMotor->currentPosition() + INFINITE_STEPS, printSpeedSteps);
    }
    else if (dir < 0)
    {
        moveAtSpeed(leftMotor, leftMotor->currentPosition() - INFINITE_STEPS, printSpeedSteps);
    }
    else
    {
        leftMotor->setAcceleration(acceleration);
        leftMotor->stop();
    }

    moving = true;
};

void Movement::rightStepper(const int dir)
{
    if (dir > 0)
    {
        moveAtSpeed(rightMotor, rightMotor->currentPosition() + INFINITE_STEPS, printSpeedSteps);
    }
    else if (dir < 0)
    {
        moveAtSpeed(rightMotor, rightMotor->currentPosition() - INFINITE_STEPS, printSpeedSteps);
    }
    else
    {
        rightMotor->setAcceleration(acceleration);
        rightMotor->stop();
    }

    moving = true;
};

Movement::Point Movement::getHomeCoordinates() {
    if (topDistance == -1) {
        return Point(0, 0);
    }

    return Point(width / 2, HOME_Y_OFFSET_MM);
}

int Movement::extendToHome()
{
    setOrigin();

    auto homeCoordinates = getHomeCoordinates();
    startedHoming = true;
    auto moveTime = beginLinearTravel(homeCoordinates.x, homeCoordinates.y, moveSpeedSteps);
    return int(ceil(moveTime));
};

void Movement::runSteppers()
{
    if (moving)
    {
        leftMotor->runSpeedToPosition();
        rightMotor->runSpeedToPosition();

        if (leftMotor->distanceToGo() == 0 && rightMotor->distanceToGo() == 0)
        {
            moving = false;
            //Serial.printf("Motion complete. Left steps: %ld, Right steps: %ld\n", leftMotor->currentPosition(), rightMotor->currentPosition());
        }
    }
};

inline void Movement::getLeftTangentPoint(const double frameX, const double frameY, const double gamma, double& x_PL, double& y_PL) const {
    // Input frameX and frameY are the coordinates of the pen center.
    const double s_L = d_t / 2.0;   // Distance of left and right tangent point from point Q. [mm]
    const double P_LX = s_L * cos(gamma) - d_p * sin(gamma); // [mm] distance from pen center in x
    const double P_LY = s_L * sin(gamma) + d_p * cos(gamma); // [mm] .. and y
    x_PL = frameX - P_LX;    // [mm] Left pulley tangent point in frame coordinate system.
    y_PL = frameY - P_LY;    // [mm]
}

inline void Movement::getRightTangentPoint(const double frameX, const double frameY, const double gamma, double& x_PR, double& y_PR) const {
    // Coordinates of right pulley tangent point:
    const double s_R = d_t / 2.0;
    const double P_RX = s_R * cos(gamma) + d_p * sin(gamma); // [mm]
    const double P_RY = s_R * sin(gamma) - d_p * cos(gamma); // [mm]
    x_PR = frameX + P_RX;    // [mm] Right pulley tangent point in frame coordinate system.
    y_PR = frameY + P_RY;    // [mm]
}

// Compute angles of the belts and the forces on them.
// Input: - Mural coordinates X and Y in frame coordinate system [mm].
//        - Mural inclination gamma [rad].
// Output: - belt angles phi_L, phi_R [rad], measured against the line connecting the pins.
void Movement::getBeltAngles(const double frameX, const double frameY, const double gamma, double& phi_L, double& phi_R) const {
    double x_PL;
    double y_PL;
    getLeftTangentPoint(frameX, frameY, gamma, x_PL, y_PL);
    phi_L = atan2(y_PL, x_PL);     // Angle of left belt, measured from line connecting the pins. [rad]

    double x_PR;
    double y_PR;
    getRightTangentPoint(frameX, frameY, gamma, x_PR, y_PR);
    phi_R = atan2(y_PR, topDistance - x_PR);     // Angle of left belt, measured from line connecting the pins. [rad]
}

void Movement::getBeltForces(const double phi_L, const double phi_R, double& F_L, double&F_R) const {
    // Computing the Forces. 
    // Force vectors are parallel to their belts, so the direction is given by phi_R and phi_L.
    // We assume that the bot is in a stable state (no torque), which allows us for having
    // the force vectors of left (L) and right (R) pulley meet in a single point. 
    // In this stable state the pulley forces cancel out the gravity force in x and y.
    // Note this is an approximation which is refined due to iteratively updating the values (torque, angles, forces). 
    const double F_G = mass_bot * g_constant;       // [N] Gravity force is pulling bot down. No x component.
    F_R = F_G * cos(phi_L) / sin(phi_L + phi_R);    // [N] magnitude of the force vector
    F_L = F_G * cos(phi_R) / sin(phi_L + phi_R);    // [N]
    // double F_Ly = F_L * sin(phi_L);                         // [N] components in y and x
    // double F_Lx = F_L * sin(phi_L);                         // [N] ...
    // double F_Ry = F_R * sin(phi_R);                         // [N]
    // double F_Rx = F_R * sin(phi_R);                         // [N]
}

double Movement::solveTorqueEquilibrium(const double phi_L, const double phi_R, const double F_L, const double F_R, const double gamma_init) const {
    // Solve for torque equilibrium: As the belts are pulling on two distinct point, there's a torque rotating the
    // bot around a reference point. Here, we assume this reference point corresponds to Q, where tangent line d_t
    // and mass line d_m meet.
    // In the static case the residual torque is zero, which occurs at a certain inclination gamma. The goal here is
    // to find this gamma.
    const double s_L = d_t / 2.0;   // [mm] Lenght of the effective arm for the left pulley.
    const double s_R = d_t / 2.0;   // [mm]

    double gamma_best = 99999999;
    double T_delta_best = 99999999;

    // Solver parameters.
    constexpr double gamma_step = 0.20 * PI / 180.0;   // [rad] solver step width.
    constexpr double gamma_min = -90.0 * PI / 180.0;   // [rad] Solver search range: max and min values.
    constexpr double gamma_max = 90.0 * PI / 180.0;    // [rad]
    constexpr double gamma_search_window = 2.0 * PI / 180.0;    // [rad] Solver will focus on gamma_init +- gamma_search_window.
    
    // Simple solver: finding the minimum T_delta by searching over the range specified above:
    for (double gamma = gamma_init - gamma_search_window;
            gamma > gamma_min &&
            gamma < gamma_max &&
            gamma <= gamma_init + gamma_search_window;
            gamma += gamma_step){
        const double alpha = phi_L - gamma;   // [rad] Angle between left belt and line connecting tangent points (of pulleys and belts).
        const double beta = phi_R + gamma;    // [rad] Angle between right belt and line connecting tangent points.
    
        double T_L = /* s_L * F_L = */ s_L * sin(alpha) * F_L;  // [N * mm]
        double T_R = s_R * sin(beta) * F_R;                     // [N * mm]

        // The center of mass sits under the center of line connecting the tangent points.
        double s_m = d_m * tan(gamma);                          // [mm]
        const double F_G = mass_bot * g_constant;               // [N] Gravity force is pulling bot down. No x component.
        double F_m = F_G * cos(gamma);
        double T_m = s_m * F_m;                                 // [N * mm]

        // Left pulley tries to turn the bot clockwise. Right pulley ccw. Gravity ccw if gamma is positive (i.e. the bot inclined to the right).
        double T_delta = T_R - T_L + T_m;                       // [N * mm]
        // Solve gamma for T_delta = 0.0 .
        if (abs(T_delta) < abs(T_delta_best)){
            T_delta_best = T_delta;
            gamma_best = gamma;
            // Serial.printf("  solveTorqueEquilibrium: T_delta=%1.4f @ gamma=%1.4f, T_delta_best=%1.4f @ gamma_best=%1.4f\n",
            //     T_delta, gamma, T_delta_best, gamma_best);
        } else {
            // There is only one zero crossing: terminate early if T_delta gets worse than best one so far.

            // Serial.printf("  solveTorqueEquilibrium: T_delta=%1.4f @ gamma=%1.4f, T_delta_best=%1.4f @ gamma_best=%1.4f Exit function.\n",
            //     T_delta, gamma, T_delta_best, gamma_best);
            return gamma_best;
        }
    }

    return gamma_best;
}

inline double Movement::getDilationCorrectedBeltLength(double belt_length, double F_belt) const {
    // Apply belt length correction: The belts stretch because of Mural's mass. 
    // This function returns a (shorter) length of the belt, such that with gravity the belt
    // exactly as long as required.
    const double elongation_factor = 1 + belt_elongation_coefficient * F_belt;
    const double belth_length_corrected = belt_length / elongation_factor;
    return belth_length_corrected;
}

// Calculate the lengths of the left and right belt in mm based on the input coordinates.
// input: x [mm], y [mm] ; both in image coordinate system
// output: Struct containing the target stepper position for each motor to move.
Movement::Lengths Movement::getBeltLengths(const double x, const double y) {
    // Mural rotates as it moves towards the sides. As this happens, Mural's coordinate
    // system rotates as well, which would mean straight lines become curved. Therefore, 
    // a compensation in this rotated system is computed and applied.
    // !!!! Please see KinematicModel.md for a more detailed explanation !!!!
    //
    // This function works as follows:
    // 1 Compute the belt length in the wall plane first:
    //   {
    //      compute belt angles phi_L and phi_R
    //      compute forces on both belts
    //      compute torque on mural, solve for mural inclination gamma
    //      loop (if needed)
    //      result: mural inclination, x and y correction, and belt forces
    //   }
    // 2 Compute 3D belt length: Euclidean distance due to Pulleys not being in same (wall) plane
    //   as belt anchors (pins).
    // 3 Apply dilation correction to account for non-rigid belts.


    // Coordinate systems:
    // Frame coordinate system: Outer frame defined by the belt pins. Origin is the center of the left pin.
    //      x-axis points right towards the right pin. y-axis is perpendicular to x, pointing down.
    // Image coordinate system:
    //      This coordinate system defines the actual drawing area. The origin is in the top left corner 
    //      of the image to be drawn. It is shifted by safeYFraction * d_pins down from the line connecting the pins.
    //      Additionally, it's shifted safeXFraction to the right from the y-axis of the frame coordinate system.
    //      So, in frame coordinates the origin of the image coordinate system is 
    //      (safeYFraction * d_pins, safeXFraction * d_pins).
    //      See also /images/doc/muralbot_image_positioning.svg . 

    // Pen coordinates in frame coordinate system.
    const double frameX = x + minSafeXOffset;
    const double frameY = y + minSafeY;

    double gamma = gamma_last_position;              // Inclination of the bot [rad]. 0: Bot is horizontal. gamma>0: Bot tilts to the right.
    double phi_L = 0.0;
    double phi_R = 0.0;
    double F_L = 0.0;                               // [N] magnitude of the force vector (left belt)
    double F_R = 0.0;                               // [N] magnitude of the force vector (right belt)
    constexpr int solver_max_iterations = 20;       // Maximum number of outer loop iterations of the solver.
    constexpr double gamma_delta_termination = 0.25 / 180.0 * PI; // [rad] Outer loop of solver will stop if last update is smaller than this. 
                                                                  // Value should be greater than gamma step size in solveTorqueEquilibrium.

    // Solve for belt angles phi and bot inclination gamma by running a few rounds.
    int debug_step_count = 0;
    for (int i = 0; i < solver_max_iterations; i++){
        getBeltAngles(frameX, frameY, gamma, phi_L, phi_R);

        getBeltForces(phi_L, phi_R, F_L, F_R);

        const double gamma_last = gamma;
        gamma = solveTorqueEquilibrium(phi_L, phi_R, F_L, F_R, gamma);
        // Serial.printf(" Solver loop: i=%d, frameX=%1.2f, frameY=%1.2f, phi_L=%1.4f, phi_R=%1.4f, F_L=%1.2f, F_R=%1.2f, gamma=%1.4f\n", 
        //     i, frameX, frameY, phi_L, phi_R, F_L, F_R, gamma);
        debug_step_count = i;
        if (abs(gamma_last - gamma) < gamma_delta_termination) break;
    }
    gamma_last_position = gamma;
    // Serial.printf("Solver found: frameX=%1.2f, frameY=%1.2f, phi_L=%1.4f, phi_R=%1.4f, F_L=%1.2f, F_R=%1.2f, debug_step_count=%d, gamma=%1.4f\n", 
    //     frameX, frameY, phi_L, phi_R, F_L, F_R, debug_step_count, gamma);

    double leftX, leftY;
    double rightX, rightY;
    getLeftTangentPoint(frameX, frameY, gamma, leftX, leftY);
    getRightTangentPoint(frameX, frameY, gamma, rightX, rightY);

    // Left and right leg distances flush to the wall.
    const double leftLegFlat = sqrt(pow(leftX, 2) + pow(leftY, 2));
    const double rightLegFlat = sqrt(pow(topDistance - rightX, 2) + pow(rightY, 2));

    // Left and right leg distances including the standoff length.
    double leftLeg = sqrt(pow(leftLegFlat, 2) + pow(midPulleyToWall, 2));
    double rightLeg = sqrt(pow(rightLegFlat, 2) + pow(midPulleyToWall, 2));

    leftLeg = getDilationCorrectedBeltLength(leftLeg, F_L);
    rightLeg = getDilationCorrectedBeltLength(rightLeg, F_R);
    
    const double leftLegSteps = int((leftLeg / circumference) * stepsPerRotation);
    const double rightLegSteps = int((rightLeg / circumference) * stepsPerRotation);

    return Lengths(leftLegSteps, rightLegSteps);
}

float Movement::beginLinearTravel(double x, double y, int speed)
{
    if (topDistance == -1 || !homed) {
        Serial.println("Not ready");
        throw std::invalid_argument("not ready");
    }

    if (x < 0 || (x - 1) > width)
    {
        Serial.println("Invalid x");
        throw std::invalid_argument("Invalid x");
    }

    if (y < 0)
    {
        Serial.println("Invalid y");
        throw std::invalid_argument("Invalid y");
    }

    // Only record the target once it has been validated, so a rejected move leaves the position intact
    X = x;
    Y = y;

    auto lengths = getBeltLengths(x, y);
    auto leftLegSteps = lengths.left;
    auto rightLegSteps = lengths.right;

    auto deltaLeft = int(abs(abs(leftMotor->currentPosition()) - leftLegSteps));
    auto deltaRight = int(abs(abs(rightMotor->currentPosition()) - rightLegSteps));

    float leftSpeed, rightSpeed, moveTime;
    if (deltaLeft >= deltaRight)
    {
        leftSpeed = speed;
        moveTime = deltaLeft / leftSpeed;
        rightSpeed = deltaRight / moveTime;
    }
    else
    {
        rightSpeed = speed;
        moveTime = deltaRight / rightSpeed;
        leftSpeed = deltaLeft / moveTime;
    }

    //Serial.printf("Begin movement: X(%s) Y(%s) UnsafeX(%s) UnsafeY(%s) leftLeg(%s) rightLeg(%s) deltaLeft(%s) deltaRight(%s) leftSpeed(%s) rightSpeed(%s) \n", String(x), String(y), String(unsafeX), String(unsafeY), String(leftLeg), String(rightLeg), String(deltaLeft), String(deltaRight), String(leftSpeed), String(rightSpeed));
    moveAtSpeed(leftMotor, leftLegSteps, leftSpeed);
    moveAtSpeed(rightMotor, rightLegSteps, rightSpeed);

    //display->displayText(String(X) + ", " + String(Y));
    // delay(sleepDurationAfterMove_ms);

    moving = true;
    return moveTime;
};

double Movement::getWidth() {
    if (topDistance == -1) {
        throw std::invalid_argument("not ready");
    }
    return width;
}

Movement::Point Movement::getCoordinates() {
    if (X == -1 || Y == -1) {
        Serial.println("Not ready to get coordinates");
        throw std::invalid_argument("not ready");
    }

    if (moving) {
        Serial.println("Can't get coordinates while moving");
        throw std::invalid_argument("not ready");
    }
    return Movement::Point(X, Y);
}

void Movement::extendBelts(int distanceMm) {
    const int steps = int((distanceMm / circumference) * stepsPerRotation);

    moveAtSpeed(leftMotor, leftMotor->currentPosition() + steps, moveSpeedSteps);

    moveAtSpeed(rightMotor, rightMotor->currentPosition() + steps, moveSpeedSteps);

    moving = true;
}

void Movement::disableMotors() {
    leftMotor->disableOutputs();
    rightMotor->disableOutputs();
}

bool Movement::isMoving() {
    return moving;
}

bool Movement::hasStartedHoming() {
    return startedHoming;
}

bool Movement::isHomed() {
    return homed;
}

void Movement::unhome() {
    homed = false;
    startedHoming = false;
}

int Movement::getTopDistance() {
    return topDistance;
}

double Movement::getPulleyDiameter() {
    return diameter;
}

void Movement::setPulleyDiameter(const double diameter) {
    this->diameter = diameter;
    updatePulleyGeometry();
    preferences.putDouble(PULLEY_DIAMETER_KEY, diameter);
}

void Movement::updatePulleyGeometry() {
    circumference = diameter * PI;
    const double q = diameter / (2.0 * sqrt(2.0));  // [mm] Tangent point offset from pulley center in x and y.
    d_t = pulleyAxisDistance - 2.0 * q;
    d_p = q;
    d_m = axesToCenterOfMass + q;
    Serial.printf("Pulley geometry: diameter=%.4f d_t=%.4f d_p=%.4f d_m=%.4f [mm]\n", diameter, d_t, d_p, d_m);
}
