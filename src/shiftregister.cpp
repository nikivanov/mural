#include "shiftregister.h"

#if defined(MURAL_BOARD_MKS_DLC32)

#include <Arduino.h>
#include "soc/gpio_struct.h"

namespace {
    // The registers used below only cover the first 32 pins
    static_assert(SR_DATA_PIN < 32 && SR_CLOCK_PIN < 32 && SR_LATCH_PIN < 32, "Pin not supported");

    portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
    uint8_t image = 0;
    bool initialized = false;

    // Written twice to hold each level long enough for the 74HC595, which needs up to ~25ns
    inline __attribute__((always_inline)) void setPin(int pin, bool high) {
        volatile uint32_t &reg = high ? GPIO.out_w1ts : GPIO.out_w1tc;
        reg = 1u << pin;
        reg = 1u << pin;
    }

    // Replaces the bits in mask. Shifts the image out MSB first so bit n ends up on Qn, then
    // latches it (RCLK rising edge).
    void IRAM_ATTR update(uint8_t mask, uint8_t bits, bool force = false) {
        portENTER_CRITICAL_SAFE(&mux);
        const uint8_t next = (image & ~mask) | bits;
        if (next != image || force) {
            image = next;
            for (int bit = 7; bit >= 0; bit--) {
                setPin(SR_DATA_PIN, next & (1 << bit));
                setPin(SR_CLOCK_PIN, true);
                setPin(SR_CLOCK_PIN, false);
            }
            setPin(SR_LATCH_PIN, true);
            setPin(SR_LATCH_PIN, false);
        }
        portEXIT_CRITICAL_SAFE(&mux);
    }
}

void ShiftRegister::begin() {
    if (initialized) {
        return;
    }
    pinMode(SR_DATA_PIN, OUTPUT);
    pinMode(SR_CLOCK_PIN, OUTPUT);
    pinMode(SR_LATCH_PIN, OUTPUT);
    digitalWrite(SR_CLOCK_PIN, LOW);
    digitalWrite(SR_LATCH_PIN, LOW);

    // EN is active low: start with drivers disabled
    update(0xff, 1 << SR_MOTOR_ENABLE_BIT, true);
    initialized = true;
}

void ShiftRegister::setMotorsEnabled(bool enabled) {
    update(1 << SR_MOTOR_ENABLE_BIT, enabled ? 0 : 1 << SR_MOTOR_ENABLE_BIT);
}

void IRAM_ATTR ShiftRegister::writeMotors(bool leftStep, bool leftDir, bool rightStep, bool rightDir) {
    constexpr uint8_t mask = (1 << SR_LEFT_STEP_BIT) | (1 << SR_LEFT_DIR_BIT) |
                             (1 << SR_RIGHT_STEP_BIT) | (1 << SR_RIGHT_DIR_BIT);
    update(mask, (leftStep << SR_LEFT_STEP_BIT) | (leftDir << SR_LEFT_DIR_BIT) |
                 (rightStep << SR_RIGHT_STEP_BIT) | (rightDir << SR_RIGHT_DIR_BIT));
}

#endif
