#pragma once

#include <Arduino.h>

/**
 * @file Stepper.h
 * @brief X27.168 gauge stepper through a VID6606 driver (STEP / DIR).
 *
 * The VID6606 moves the motor 1/12° per step pulse, and the X27.168 turns
 * 315° between its two internal end stops. Positions here are in steps
 * counted from the **zero stop**: 0 .. kSweepSteps.
 *
 * Step pulses come from a hardware timer interrupt, not from the main
 * loop, which is far too slow and uneven for them. The interrupt chases
 * the target set by setTarget(): it speeds up and slows down within the
 * acceleration limit, and when the target is being moved a little on
 * every loop pass it follows at a matching, even speed rather than in a
 * burst per pass. Expect the motor to trail a moving target by roughly
 * one loop pass plus a few tens of milliseconds.
 *
 * There is no position feedback. The motor is located once, by home(),
 * which drives it into the zero stop; after that the position is only
 * what has been counted. If the arm is forced or the motor is pushed past
 * what it can do, the count is wrong until the next home().
 */
namespace Stepper {

/// Step pulses per degree of motor shaft rotation (VID6606 microstepping).
static constexpr int32_t kStepsPerDeg = 12;
/// Travel between the X27.168's end stops, in steps (315°).
static constexpr int32_t kSweepSteps = 315 * kStepsPerDeg;

/**
 * Configure the pins and start the step timer. The motor does not move
 * until home() is called. Returns false if the timer cannot be claimed.
 */
bool begin();

/// True once begin() has succeeded.
bool ready();

/**
 * Start homing: run the motor towards the zero stop for slightly more than
 * a full sweep, so it ends pressed against the stop wherever it started,
 * and call that position 0. Takes about two seconds and does not block.
 * Targets set meanwhile are applied when homing finishes.
 */
void home();

/// True while a home() is in progress.
bool homing();

/// True once a home() has completed since begin().
bool homed();

/// Set the position to move to, in steps from the zero stop. Clamped to 0..kSweepSteps.
void setTarget(int32_t steps);

/// The last target given to setTarget().
int32_t target();

/// Where the motor is now, in steps from the zero stop (as counted).
int32_t position();

/// True while the motor is stepping.
bool moving();

/// Finish homing when the motor arrives. Call every loop.
void tick();

}  // namespace Stepper
