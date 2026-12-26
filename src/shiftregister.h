#ifndef ShiftRegister_h
#define ShiftRegister_h

#include "board.h"

#if defined(MURAL_BOARD_MKS_DLC32)

// Drives the MKS DLC32's 74HC595 (STEP/DIR/EN for all drivers) by bit-banging its
// SER/SRCLK/RCLK lines. Every change is latched immediately.
namespace ShiftRegister {
    // Latches a safe state (drivers disabled, all STEP/DIR low). Call as early as possible
    // in setup(): until the first latch the 595 outputs are random. Safe to call again.
    void begin();
    void setMotorsEnabled(bool enabled);
    // Sets the STEP and DIR lines of both motors at once. Called from the step timer's interrupt.
    void writeMotors(bool leftStep, bool leftDir, bool rightStep, bool rightDir);
}

#endif

#endif
