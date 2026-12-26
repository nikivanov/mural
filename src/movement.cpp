#include "movement.h"
#include "display.h"
#include "shiftregister.h"
#include "motion/ramp.h"
#include "motion/stepgenerator.h"
#include "motion/stepqueue.h"
#include "motion/tilt.h"
#include <stdexcept>
#include <algorithm>

namespace {
    constexpr const char* PREFS_NAMESPACE = "mural";
    constexpr const char* PULLEY_DIAMETER_KEY = "diameter";

    // While more moves are expected, the bot only sets off with this much buffered, and only carries on
    // without them once less than the second is left [slices]. Filling the buffer takes a fraction of
    // the time it lasts, so there's no need to set off early.
    constexpr uint32_t SLICES_TO_START = 56;
    constexpr uint32_t SLICES_RUNNING_LOW = 16;
    // Jogging has to stop soon after the button is released
    constexpr uint32_t JOG_SLICES = 5;
    // Slices worked out per call at most, so the main loop gets to do other things
    constexpr int SLICES_PER_CALL = 8;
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
#else
    // enable all motors
    pinMode(MOTOR_ENABLE_PIN, OUTPUT);
    digitalWrite(MOTOR_ENABLE_PIN, LOW);
#endif

    StepGenerator::begin();

    topDistance = -1;
    preferences.begin(PREFS_NAMESPACE, false);
    diameter = preferences.getDouble(PULLEY_DIAMETER_KEY, defaultDiameter);
    updatePulleyGeometry();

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
    leftSteps = rightSteps = lround(homedStepOffsetMM * stepsPerMm());
    homed = true;
};

void Movement::leftStepper(const int dir)
{
    jog(leftJog, dir);
};

void Movement::rightStepper(const int dir)
{
    jog(rightJog, dir);
};

void Movement::jog(JogState &state, const int direction) {
    if (moving && mode == Belts) {
        // Any jog command ends a move like extendBelts()
        beltStopRequested = true;
        return;
    }
    state.direction = direction > 0 ? 1 : direction < 0 ? -1 : 0;
    if (direction != 0 && !moving) {
        startJog();
    }
}

void Movement::startJog() {
    leftJog.speed = rightJog.speed = 0;
    leftJog.position = leftSteps;
    rightJog.position = rightSteps;
    mode = Jog;
    moving = true;
}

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
    checkTarget(homeCoordinates.x, homeCoordinates.y);
    X = homeCoordinates.x;
    Y = homeCoordinates.y;

    // The belts start out at their shortest, which isn't a place on the wall to draw a line from
    auto lengths = getBeltLengths(X, Y);
    setUpBeltMove(lround(lengths.left), lround(lengths.right));
    const double moveTime = Ramp::duration(beltMove.length, beltMoveSpeed, motion.acceleration);
    mode = Belts;
    moving = true;
    startedHoming = true;
    return int(ceil(moveTime));
};

void Movement::extendBelts(int distanceMm) {
    if (moving) {
        return;
    }
    const long steps = lround(distanceMm * stepsPerMm());
    setUpBeltMove(leftSteps + steps, rightSteps + steps);
    mode = Belts;
    moving = true;
}

void Movement::setUpBeltMove(const long left, const long right) {
    beltMove.leftStart = leftSteps;
    beltMove.rightStart = rightSteps;
    beltMove.leftDelta = left - leftSteps;
    beltMove.rightDelta = right - rightSteps;
    beltMove.length = std::max(labs(beltMove.leftDelta), labs(beltMove.rightDelta)) / stepsPerMm();
    beltMove.remaining = beltMove.length;
    beltMove.speed = 0;
    beltMove.active = beltMove.length > 0;
    beltStopRequested = false;
}

bool Movement::advanceBeltMove(double &left, double &right) {
    if (!beltMove.active) {
        return false;
    }
    if (beltStopRequested.exchange(false)) {
        // Only as far as it takes to stop. The belts then aren't where they were meant to go.
        const double stopped = std::min(beltMove.remaining, beltMove.speed * beltMove.speed / (2 * motion.acceleration));
        const double part = (beltMove.length - beltMove.remaining + stopped) / beltMove.length;
        beltMove.leftDelta = lround(beltMove.leftDelta * part);
        beltMove.rightDelta = lround(beltMove.rightDelta * part);
        beltMove.length *= part;
        beltMove.remaining = stopped;
    }
    double t = StepQueue::SLICE_SECONDS;
    Ramp::advance(beltMove.speed, beltMove.remaining, 0, beltMoveSpeed, motion.acceleration, t);
    beltMove.active = beltMove.remaining > 1e-9;
    const double part = beltMove.active ? 1 - beltMove.remaining / beltMove.length : 1;
    left = beltMove.leftStart + beltMove.leftDelta * part;
    right = beltMove.rightStart + beltMove.rightDelta * part;
    return true;
}

bool Movement::advanceJog(double &left, double &right) {
    const double change = motion.acceleration * StepQueue::SLICE_SECONDS;
    for (JogState *state : {&leftJog, &rightJog}) {
        const double target = state->direction * jogSpeed;
        const double before = state->speed;
        state->speed = std::max(before - change, std::min(before + change, target));
        state->position += (before + state->speed) / 2 * StepQueue::SLICE_SECONDS * stepsPerMm();
    }
    left = leftJog.position;
    right = rightJog.position;
    return leftJog.speed != 0 || rightJog.speed != 0 || leftJog.direction != 0 || rightJog.direction != 0;
}

bool Movement::advancePath(double &left, double &right) {
    if (planner.isFinished()) {
        return false;
    }
    planner.advance(StepQueue::SLICE_SECONDS);
    auto lengths = getBeltLengths(planner.getX(), planner.getY());
    left = lengths.left;
    right = lengths.right;
    return true;
}

bool Movement::advance(double &left, double &right) {
    switch (mode) {
        case Jog:
            return advanceJog(left, right);
        case Belts:
            return advanceBeltMove(left, right);
        default:
            return advanceBeltMove(left, right) || advancePath(left, right);
    }
}

void Movement::runSteppers()
{
    if (!moving) {
        return;
    }

    bool finished = false;
    for (int i = 0; i < SLICES_PER_CALL && !finished && !StepGenerator::isFull(); i++) {
        const uint32_t buffered = StepGenerator::size();
        if (mode == Jog && buffered >= JOG_SLICES) {
            break;
        }
        // With more moves to come the bot may not have to slow down as much, so wait for them if there's time
        if (mode == Path && expectingMoves && !beltMove.active && canQueueMove() &&
            (!StepGenerator::isRunning() || buffered >= SLICES_RUNNING_LOW)) {
            break;
        }

        const unsigned long start = micros();
        double left = leftSteps;
        double right = rightSteps;
        finished = !advance(left, right);
        // Anything beyond the most a slice can hold is made up for in the next ones
        constexpr long most = StepQueue::MAX_STEPS_PER_SLICE;
        const long leftDelta = std::max(-most, std::min(most, lround(left) - leftSteps));
        const long rightDelta = std::max(-most, std::min(most, lround(right) - rightSteps));
        if (!finished) {
            leftSteps += leftDelta;
            rightSteps += rightDelta;
            StepGenerator::push(leftDelta, rightDelta);
            longestSlice = std::max(longestSlice, uint32_t(micros() - start));
        }
    }

    const bool ending = finished && !(mode == Path && expectingMoves);
    // Whenever the planned path ends the bot stops there, so running out of steps then does no harm,
    // even if more moves follow
    const bool stopsAtEnd = finished || (mode == Path && !beltMove.active && planner.isFinished());
    StepGenerator::setEnding(stopsAtEnd || mode == Jog);
    if (ending || mode == Jog || StepGenerator::size() >= SLICES_TO_START) {
        StepGenerator::start();
    }

    if (ending && StepGenerator::isDone()) {
        StepGenerator::stop();
        moving = false;
        // A button may have been pressed just before that
        if (mode == Jog && (leftJog.direction != 0 || rightJog.direction != 0)) {
            startJog();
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
// output: Struct containing the target stepper position for each motor.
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
    constexpr double gamma_delta_termination = 1e-5;    // [rad] Solver will stop if last update is smaller than this. Moves the belts by
                                                        // less than 1/1000 mm, so the path stays smooth.

    // Solve for belt angles phi and bot inclination gamma by running a few rounds.
    int debug_step_count = 0;
    for (int i = 0; i < solver_max_iterations; i++){
        getBeltAngles(frameX, frameY, gamma, phi_L, phi_R);

        getBeltForces(phi_L, phi_R, F_L, F_R);

        const double gamma_last = gamma;
        // In the static case the residual torque is zero, which occurs at a certain inclination gamma.
        gamma = getEquilibriumTilt(phi_L, phi_R, F_L, F_R, mass_bot * g_constant, d_t, d_m);
        // Serial.printf(" Solver loop: i=%d, frameX=%1.2f, frameY=%1.2f, phi_L=%1.4f, phi_R=%1.4f, F_L=%1.2f, F_R=%1.2f, gamma=%1.4f\n", 
        //     i, frameX, frameY, phi_L, phi_R, F_L, F_R, gamma);
        debug_step_count = i;
        if (fabs(gamma_last - gamma) < gamma_delta_termination) break;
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
    
    return {leftLeg * stepsPerMm(), rightLeg * stepsPerMm()};
}

void Movement::checkTarget(const double x, const double y) {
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
}

void Movement::setMotion(const MotionSettings &settings) {
    motion = settings;
    motion.clamp();
}

bool Movement::canQueueMove() {
    if (!moving) {
        return true;
    }
    // Enough to brake from full speed, and to keep going until the main loop gets to the next move
    const double fastest = std::max(motion.drawSpeed, motion.travelSpeed);
    const double lookahead = fastest * fastest / (2 * motion.acceleration) + fastest * 0.5;
    return mode == Path && !planner.isFull() && planner.getRemaining() < lookahead;
}

void Movement::queueMove(const double x, const double y, const bool drawing) {
    checkTarget(x, y);

    if (!moving) {
        planner.reset(X, Y);
        planner.setLimits(motion.acceleration, motion.cornerSpeed);
        // The belts only have the wrong lengths if the pulley diameter was changed since the last move
        auto lengths = getBeltLengths(X, Y);
        beltMove.active = false;
        if (fabs(lengths.left - leftSteps) > 2 || fabs(lengths.right - rightSteps) > 2) {
            setUpBeltMove(lround(lengths.left), lround(lengths.right));
        }
        mode = Path;
    }
    planner.add(x, y, drawing ? motion.drawSpeed : motion.travelSpeed);
    // Only record the target once it has been validated, so a rejected move leaves the position intact
    X = x;
    Y = y;
    expectingMoves = true;
    moving = true;
}

bool Movement::settle() {
    expectingMoves = false;
    return !moving;
}

float Movement::beginLinearTravel(const double x, const double y)
{
    checkTarget(x, y);
    const double distance = distanceBetweenPoints(Point(X, Y), Point(x, y));
    queueMove(x, y, true);
    settle();
    return Ramp::duration(distance, motion.drawSpeed, motion.acceleration);
};

void Movement::logStats() {
    Serial.printf("Motion: ran out of steps %u times, took up to %u us to work out %d us\n",
                  unsigned(StepGenerator::takeUnderruns()), unsigned(longestSlice), int(StepQueue::SLICE_SECONDS * 1e6));
    longestSlice = 0;
}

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

Movement::Point Movement::getTargetCoordinates() {
    return Movement::Point(X, Y);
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
