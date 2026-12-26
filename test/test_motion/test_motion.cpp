// Runs on the computer: pio test -e native
#include <unity.h>
#include <cmath>
#include <cstdio>
#include <vector>
#include "motion/pathplanner.h"
#include "motion/ramp.h"
#include "motion/stepqueue.h"
#include "motion/tilt.h"

void setUp() {}
void tearDown() {}

struct P { double x, y; };
constexpr double DT = StepQueue::SLICE_SECONDS;
constexpr double A = 200, CORNER = 6.5, VMAX = 40;

struct Result { double time, topSpeed, length; };

static double distanceToSegment(P p, P a, P b) {
    const double dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    double t = l2 > 0 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2 : 0;
    t = fmax(0, fmin(1, t));
    return hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

// Draws the path the way Movement does, checking the speed all along
static Result follow(const std::vector<P> &path, double vmax = VMAX, double a = A, double corner = CORNER) {
    static PathPlanner planner;
    planner.setLimits(a, corner);
    planner.reset(path[0].x, path[0].y);
    size_t next = 1;
    Result r{0, 0, 0};
    for (size_t i = 1; i < path.size(); i++) r.length += hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
    double speed = 0;
    P last = path[0];
    while (next < path.size() || !planner.isFinished()) {
        while (next < path.size() && planner.add(path[next].x, path[next].y, vmax)) next++;
        planner.advance(DT);
        r.time += DT;
        const double v = planner.getSpeed();
        TEST_ASSERT_TRUE(v >= 0 && v <= vmax + 1e-6);
        TEST_ASSERT_TRUE_MESSAGE(fabs(v - speed) <= a * DT + 1e-3, "accelerates too fast");
        const P p{planner.getX(), planner.getY()};
        TEST_ASSERT_TRUE_MESSAGE(hypot(p.x - last.x, p.y - last.y) <= vmax * DT + 1e-5, "jumps ahead");
        speed = v;
        last = p;
        r.topSpeed = fmax(r.topSpeed, v);
        TEST_ASSERT_TRUE_MESSAGE(r.time < 3600, "never arrives");
    }
    TEST_ASSERT_EQUAL_DOUBLE(path.back().x, planner.getX());
    TEST_ASSERT_EQUAL_DOUBLE(path.back().y, planner.getY());
    TEST_ASSERT_EQUAL_DOUBLE(0, planner.getSpeed());
    return r;
}

static std::vector<P> zigzag(int n, double amplitude, double step = 1) {
    std::vector<P> path;
    for (int i = 0; i < n; i++) path.push_back({i * step, i % 2 ? amplitude : -amplitude});
    return path;
}

static void test_long_line_gets_up_to_speed() {
    const Result r = follow({{0, 0}, {300, 0}});
    TEST_ASSERT_DOUBLE_WITHIN(1e-6, VMAX, r.topSpeed);
    TEST_ASSERT_DOUBLE_WITHIN(2 * DT, Ramp::duration(300, VMAX, A), r.time);
}

static void test_short_moves() {
    follow({{0, 0}, {0.01, 0}});
    follow({{0, 0}, {0.0001, 0}});
    const Result r = follow({{0, 0}, {1, 0}});
    TEST_ASSERT_DOUBLE_WITHIN(3 * DT, Ramp::duration(1, VMAX, A), r.time);
}

static void test_slows_down_for_corners() {
    static PathPlanner planner;
    // Out and back: the speed at the far end must be down to the corner speed
    for (double y : {0.0, 0.5}) {
        planner.setLimits(A, CORNER);
        planner.reset(0, 0);
        planner.add(100, 0, VMAX);
        planner.add(0, y, VMAX);
        double farthest = 0, speedThere = 0, top = 0;
        while (!planner.isFinished()) {
            planner.advance(DT);
            top = fmax(top, planner.getSpeed());
            if (planner.getX() > farthest) { farthest = planner.getX(); speedThere = planner.getSpeed(); }
        }
        TEST_ASSERT_DOUBLE_WITHIN(1e-6, VMAX, top);
        TEST_ASSERT_DOUBLE_WITHIN(A * DT + 0.01, CORNER, speedThere);
        TEST_ASSERT_DOUBLE_WITHIN(CORNER * DT, 100, farthest);
    }
}

// The pen never leaves the lines by more than it covers in a slice at corner speed
static void test_zigzag_stays_sharp() {
    static PathPlanner planner;
    for (double amplitude : {0.5, 3.0}) {
        const auto path = zigzag(200, amplitude);
        planner.setLimits(A, CORNER);
        planner.reset(path[0].x, path[0].y);
        std::vector<P> drawn{path[0]};
        size_t next = 1;
        while (next < path.size() || !planner.isFinished()) {
            while (next < path.size() && planner.add(path[next].x, path[next].y, VMAX)) next++;
            planner.advance(DT);
            drawn.push_back({planner.getX(), planner.getY()});
        }
        for (const P &corner : path) {
            double closest = 1e9;
            for (size_t i = 1; i < drawn.size(); i++) closest = fmin(closest, distanceToSegment(corner, drawn[i - 1], drawn[i]));
            TEST_ASSERT_TRUE_MESSAGE(closest < 0.03, "corner is cut");
        }
    }
}

static void test_curve_keeps_centripetal_acceleration() {
    std::vector<P> circle;
    for (int i = 0; i <= 600; i++) circle.push_back({5 * cos(i * 0.02), 5 * sin(i * 0.02)});   // 0.1 mm segments
    const Result r = follow(circle);
    TEST_ASSERT_TRUE(r.topSpeed > 25);
    // It may speed up a little between two points: by at most 2a * half a segment
    TEST_ASSERT_TRUE(r.topSpeed * r.topSpeed <= A * 5 + A * 0.1 + 1);
}

static void test_random_paths() {
    unsigned seed = 1;
    auto rnd = [&]() { seed = seed * 1103515245 + 12345; return ((seed >> 16) & 0x7fff) / 32768.0; };
    for (int n = 0; n < 200; n++) {
        std::vector<P> path{{0, 0}};
        const double scale = pow(10, rnd() * 4 - 2);
        for (int i = 0; i < 400; i++) path.push_back({path.back().x + (rnd() - .5) * scale, path.back().y + (rnd() - .5) * scale});
        follow(path, 5 + rnd() * 55, 50 + rnd() * 950, 1 + rnd() * 4);
    }
}

// Different speeds for moves with the pen up and down, and a queue that runs dry half way
static void test_running_dry_and_speed_changes() {
    static PathPlanner planner;
    planner.setLimits(A, CORNER);
    planner.reset(0, 0);
    planner.add(20, 0, 40);
    planner.add(40, 0, 10);
    while (planner.getX() < 20.5) planner.advance(DT);
    TEST_ASSERT_TRUE(planner.getSpeed() <= 10 + 1e-6);
    while (!planner.isFinished()) planner.advance(DT);
    TEST_ASSERT_EQUAL_DOUBLE(40, planner.getX());
    TEST_ASSERT_EQUAL_DOUBLE(0, planner.getSpeed());
    planner.advance(DT);
    planner.add(60, 0, 40);
    while (!planner.isFinished()) planner.advance(DT);
    TEST_ASSERT_EQUAL_DOUBLE(60, planner.getX());

    // More moves arriving while braking
    planner.reset(0, 0);
    planner.add(10, 0, 40);
    while (planner.getX() < 9) planner.advance(DT);
    const double slow = planner.getSpeed();
    planner.add(50, 0, 40);
    for (int i = 0; i < 20; i++) planner.advance(DT);
    TEST_ASSERT_TRUE(planner.getSpeed() > slow);
}

static void test_queue_limits() {
    static PathPlanner planner;
    planner.reset(0, 0);
    TEST_ASSERT_TRUE(planner.add(0, 0, VMAX));   // no move at all
    TEST_ASSERT_TRUE(planner.isFinished());
    for (int i = 1; i <= PathPlanner::CAPACITY; i++) TEST_ASSERT_TRUE(planner.add(i, 0, VMAX));
    TEST_ASSERT_TRUE(planner.isFull());
    TEST_ASSERT_FALSE(planner.add(1000, 0, VMAX));
}

static void test_settings_are_clamped() {
    MotionSettings s;
    s.drawSpeed = 5; s.cornerSpeed = 20; s.travelSpeed = 1e9; s.acceleration = NAN;
    s.clamp();
    TEST_ASSERT_EQUAL_DOUBLE(5, s.cornerSpeed);
    TEST_ASSERT_EQUAL_DOUBLE(60, s.travelSpeed);
    TEST_ASSERT_EQUAL_DOUBLE(20, s.acceleration);
}

static void test_steps_are_exact_and_even() {
    StepQueue queue;
    StepQueue::Output out{};
    TEST_ASSERT_FALSE(queue.tick(out));
    const int slices[][2] = {{8, -3}, {8, -3}, {8, 0}, {0, 1}, {-StepQueue::MAX_STEPS_PER_SLICE, 5}, {8, 8}};
    int left = 0, right = 0, wantLeft = 0, wantRight = 0;
    for (auto &s : slices) { queue.push(s[0], s[1]); wantLeft += s[0]; wantRight += s[1]; }
    int tick = 0, lastStep = -1;
    bool wasStep = false, wasForward = true;
    while (queue.tick(out)) {
        if (out.stepLeft) {
            left += out.leftForward ? 1 : -1;
            TEST_ASSERT_FALSE_MESSAGE(wasStep, "no low tick between two pulses");
            TEST_ASSERT_TRUE_MESSAGE(wasForward == out.leftForward, "direction set too late");
            if (lastStep >= 0 && tick < 3 * StepQueue::TICKS_PER_SLICE) TEST_ASSERT_INT_WITHIN(1, 20, tick - lastStep);
            lastStep = tick;
        }
        if (out.stepRight) right += out.rightForward ? 1 : -1;
        wasStep = out.stepLeft;
        wasForward = out.leftForward;
        tick++;
    }
    TEST_ASSERT_EQUAL(wantLeft, left);
    TEST_ASSERT_EQUAL(wantRight, right);
    TEST_ASSERT_EQUAL(6 * StepQueue::TICKS_PER_SLICE, tick);
    TEST_ASSERT_TRUE(queue.isDone());
}

static void test_tilt_balances_torques() {
    const double d_t = 82.3, d_m = 13.6, F_G = 5.4;
    for (double l = 0.3; l < 1.4; l += 0.05) for (double r = 0.3; r < 1.4; r += 0.05) {
        const double F_R = F_G * cos(l) / sin(l + r), F_L = F_G * cos(r) / sin(l + r);
        const double g = getEquilibriumTilt(l, r, F_L, F_R, F_G, d_t, d_m);
        auto torque = [&](double g) { return d_t / 2 * sin(r + g) * F_R - d_t / 2 * sin(l - g) * F_L + d_m * tan(g) * F_G * cos(g); };
        TEST_ASSERT_DOUBLE_WITHIN(1e-9, 0, torque(g));
        // The search this replaces picked the best angle of a 0.2 degree grid
        double best = 0;
        for (double k = -1.5; k < 1.5; k += 0.2 * M_PI / 180) if (fabs(torque(k)) < fabs(torque(best))) best = k;
        TEST_ASSERT_DOUBLE_WITHIN(0.11 * M_PI / 180, best, g);
    }
}

// Not a test: times to hold the UI's estimate (ui/src/motion.ts) against
static void test_print_times() {
    printf("line300 %.2f\n", follow({{0, 0}, {300, 0}}).time);
    printf("zigzag3 %.2f\n", follow(zigzag(800, 3)).time);
    printf("zigzag0.5 %.2f\n", follow(zigzag(800, 0.5)).time);
    std::vector<P> circle;
    for (int i = 0; i <= 1500; i++) circle.push_back({5 * cos(i * 0.06), 5 * sin(i * 0.06)});
    printf("circle5 %.2f\n", follow(circle).time);
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_long_line_gets_up_to_speed);
    RUN_TEST(test_short_moves);
    RUN_TEST(test_slows_down_for_corners);
    RUN_TEST(test_zigzag_stays_sharp);
    RUN_TEST(test_curve_keeps_centripetal_acceleration);
    RUN_TEST(test_random_paths);
    RUN_TEST(test_running_dry_and_speed_changes);
    RUN_TEST(test_queue_limits);
    RUN_TEST(test_settings_are_clamped);
    RUN_TEST(test_steps_are_exact_and_even);
    RUN_TEST(test_tilt_balances_torques);
    RUN_TEST(test_print_times);
    return UNITY_END();
}
