#include "stepgenerator.h"
#include "stepqueue.h"
#include "board.h"
#include "shiftregister.h"
#include <Arduino.h>
#include "soc/gpio_struct.h"

namespace {
    StepQueue queue;
    hw_timer_t *timer = nullptr;
    bool running = false;
    std::atomic<bool> ending{true};
    std::atomic<uint32_t> underruns{0};

    // Interrupt only
    StepQueue::Output output = {};
    bool pulsing = false;
    bool starved = false;

#if defined(MURAL_BOARD_MKS_DLC32)
    void beginPins() {
        ShiftRegister::begin();
    }

    STEP_INLINE void writeMotors(bool leftStep, bool leftDir, bool rightStep, bool rightDir) {
        ShiftRegister::writeMotors(leftStep, leftDir, rightStep, rightDir);
    }
#else
    static_assert(LEFT_STEP_PIN < 32 && LEFT_DIR_PIN < 32 && RIGHT_STEP_PIN < 32 && RIGHT_DIR_PIN < 32,
                  "The registers used below only cover the first 32 pins");

    void beginPins() {
        for (int pin : {LEFT_STEP_PIN, LEFT_DIR_PIN, RIGHT_STEP_PIN, RIGHT_DIR_PIN}) {
            pinMode(pin, OUTPUT);
            digitalWrite(pin, LOW);
        }
    }

    STEP_INLINE void writeMotors(bool leftStep, bool leftDir, bool rightStep, bool rightDir) {
        const uint32_t high = (uint32_t(leftStep) << LEFT_STEP_PIN) | (uint32_t(leftDir) << LEFT_DIR_PIN) |
                              (uint32_t(rightStep) << RIGHT_STEP_PIN) | (uint32_t(rightDir) << RIGHT_DIR_PIN);
        constexpr uint32_t all = (1u << LEFT_STEP_PIN) | (1u << LEFT_DIR_PIN) |
                                 (1u << RIGHT_STEP_PIN) | (1u << RIGHT_DIR_PIN);
        GPIO.out_w1tc = all & ~high;
        GPIO.out_w1ts = high;
    }
#endif

    void IRAM_ATTR onTick() {
        const bool leftForward = output.leftForward;
        const bool rightForward = output.rightForward;
        if (queue.tick(output)) {
            starved = false;
        } else if (!starved) {
            starved = true;
            if (!ending.load()) {
                underruns.fetch_add(1);
            }
        }
        const bool pulse = output.stepLeft || output.stepRight;
        if (pulse || pulsing || leftForward != output.leftForward || rightForward != output.rightForward) {
            writeMotors(output.stepLeft, output.leftForward != LEFT_DIR_INVERTED,
                        output.stepRight, output.rightForward != RIGHT_DIR_INVERTED);
        }
        pulsing = pulse;
    }
}

void StepGenerator::begin() {
    beginPins();
    timer = timerBegin(0, 80, true);    // counts microseconds
    timerStop(timer);
    timerAttachInterrupt(timer, &onTick, false);
    timerAlarmWrite(timer, 1000000 / StepQueue::TICKS_PER_SECOND, true);
}

void StepGenerator::push(int left, int right) {
    queue.push(left, right);
}

bool StepGenerator::isFull() {
    return queue.isFull();
}

uint32_t StepGenerator::size() {
    return queue.size();
}

void StepGenerator::start() {
    if (!running) {
        running = true;
        timerWrite(timer, 0);   // or it may be past the alarm already
        timerAlarmEnable(timer);
        timerStart(timer);
    }
}

bool StepGenerator::isRunning() {
    return running;
}

void StepGenerator::setEnding(bool value) {
    ending.store(value);
}

bool StepGenerator::isDone() {
    return queue.isDone();
}

void StepGenerator::stop() {
    if (running) {
        timerStop(timer);
        timerAlarmDisable(timer);
        running = false;
    }
}

uint32_t StepGenerator::takeUnderruns() {
    return underruns.exchange(0);
}
