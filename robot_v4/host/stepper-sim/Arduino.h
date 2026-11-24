#pragma once
// Stand-in for the hardware calls hal/Stepper.cpp makes, so its interrupt
// logic can be run against a simulated microsecond clock. Used only by
// stepper_sim.cpp; the rest of the host build uses host/stubs/Arduino.h.

#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

#define ARDUINO_ISR_ATTR
#define OUTPUT 1
#define LOW 0
#define HIGH 1

struct hw_timer_t {
  int unused;
};

namespace StepperSim {
extern uint64_t nowUs;            // the simulated clock
extern void (*timerIsr)();        // handler given to timerAttachInterrupt
extern uint64_t alarmIntervalUs;  // interval given to the last timerAlarm
extern int dirLevel;              // level last written to the DIR pin
extern long signedPulses;         // STEP rising edges, counted +1 / -1 by DIR
extern long totalPulses;          // STEP rising edges
void onPinWrite(int pin, int level);
}  // namespace StepperSim

inline unsigned long micros() { return (unsigned long)StepperSim::nowUs; }
inline void delay(uint32_t) {}
inline void pinMode(int, int) {}
inline void digitalWrite(int pin, int level) { StepperSim::onPinWrite(pin, level); }

inline hw_timer_t* timerBegin(uint32_t) {
  static hw_timer_t timer;
  return &timer;
}
inline void timerAttachInterrupt(hw_timer_t*, void (*fn)()) { StepperSim::timerIsr = fn; }
inline void timerAlarm(hw_timer_t*, uint64_t intervalUs, bool, uint64_t) {
  StepperSim::alarmIntervalUs = intervalUs;
}

struct StepperSimSerial {
  int printf(const char*, ...) { return 0; }
};
inline StepperSimSerial Serial;
