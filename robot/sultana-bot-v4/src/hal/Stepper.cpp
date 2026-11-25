#include "Stepper.h"

#include <driver/gpio.h>
#include <esp_rom_sys.h>

#include "../core/DebugLog.h"
#include "Board.h"

namespace Stepper {

namespace {

// ---- Tuning -------------------------------------------------------------------
// The X27.168 is rated for 600 deg/s with nothing on its shaft. These are
// deliberately gentler because the arm's weight is not known yet: if the
// motor is asked for more than it can do it skips steps silently. Raise
// them once the arm is fitted and the motion is reliable.

// Top speed, steps per second (4320 = 360 deg/s).
constexpr uint32_t kMaxSpeed = 360 * kStepsPerDeg;
// Speed limit while homing (2160 = 180 deg/s). The motor is driven into its
// end stop at this speed, so keep it moderate.
constexpr uint32_t kHomingSpeed = 180 * kStepsPerDeg;
// Acceleration, steps per second squared (36000 = 3000 deg/s^2).
constexpr uint32_t kAccel = 3000 * kStepsPerDeg;
// The motor can start, stop or change speed instantly below this speed.
constexpr uint32_t kPullInSpeed = 25 * kStepsPerDeg;
// Never step slower than this (keeps the timer interval bounded).
constexpr uint32_t kMinSpeed = 20;
// Following gain: target speed per step of distance left, in 1/s. With a
// steadily moving target the motor trails it by speed / kFollowGain steps.
// Lower is smoother, higher is tighter.
constexpr uint32_t kFollowGain = 60;

// Targets arrive from the main loop in jumps, one per loop pass. Each new
// target is approached as a straight ramp lasting one loop interval (as
// measured between calls, within these bounds), so the interrupt sees a
// target that moves continuously and steps evenly instead of in a burst
// per pass. The price is one loop interval of delay.
constexpr uint32_t kRampMinUs = 2000;
constexpr uint32_t kRampMaxUs = 50000;

// DIR level that moves the motor away from the zero stop. Flip this if
// homing drives the arm the wrong way.
constexpr int kDirLevelAwayFromZero = 1;

// Homing travel beyond a full sweep, so the stop is always reached.
constexpr int32_t kHomingOvertravel = 15 * kStepsPerDeg;

constexpr uint32_t kTimerHz = 1000000;   // 1 us ticks
constexpr uint32_t kIdlePollUs = 1000;   // how often a stopped motor checks for a new target
constexpr uint32_t kMinIntervalUs = 60;
constexpr uint32_t kStepPulseUs = 2;     // VID6606 needs 450 ns
constexpr uint32_t kTwoAccel = 2 * kAccel;
constexpr int32_t kMaxDistanceForMath = 20000;  // keeps kTwoAccel * distance inside 32 bits

// The target ramp is tracked in 1/16 steps. The motor can only be on whole
// steps, but knowing the target to a fraction lets the following speed vary
// smoothly instead of in jumps of kFollowGain.
constexpr int32_t kSub = 16;

hw_timer_t* timer = nullptr;
bool started = false;

// A target ramp: from `from` to `to` (both in 1/kSub steps), starting at
// `startUs` (micros) and lasting `durationUs`.
struct Ramp {
  int32_t from;
  int32_t to;
  uint32_t startUs;
  uint32_t durationUs;
};

inline int32_t ARDUINO_ISR_ATTR rampValue(const Ramp& r, uint32_t nowUs) {
  const uint32_t age = nowUs - r.startUs;
  if (age >= r.durationUs) return r.to;
  return r.from + (int32_t)(((int64_t)(r.to - r.from) * (int64_t)age) / (int64_t)r.durationUs);
}

// Written by the main loop, read by the interrupt. `ramp` is several words,
// so the interrupt only takes a copy when rampSeq is even and unchanged
// across the read (it is odd while the main loop is writing).
volatile Ramp ramp = {0, 0, 0, 1};
volatile uint32_t rampSeq = 0;
volatile uint32_t speedLimit = kMaxSpeed;
volatile bool homeRequest = false;

// Owned by the interrupt (the main loop only reads them).
volatile int32_t positionSteps = 0;
volatile bool isMoving = false;
uint32_t isrSpeed = 0;
int32_t isrDir = 1;
Ramp isrRamp = {0, 0, 0, 1};

// Main-loop state.
bool isHoming = false;
bool isHomed = false;
int32_t requestedTarget = 0;
Ramp mainRamp = {0, 0, 0, 1};
uint32_t lastSetUs = 0;
bool haveLastSet = false;

void publishRamp(const Ramp& r) {
  mainRamp = r;
  rampSeq = rampSeq + 1;
  ramp.from = r.from;
  ramp.to = r.to;
  ramp.startUs = r.startUs;
  ramp.durationUs = r.durationUs;
  rampSeq = rampSeq + 1;
}

// Go straight to `steps`, with no ramp.
void publishJump(int32_t steps) {
  publishRamp({steps * kSub, steps * kSub, (uint32_t)micros(), 1});
}

inline uint32_t ARDUINO_ISR_ATTR isqrt32(uint32_t n) {
  uint32_t root = 0;
  uint32_t bit = 1u << 30;
  while (bit > n) bit >>= 2;
  while (bit != 0) {
    if (n >= root + bit) {
      n -= root + bit;
      root = (root >> 1) + bit;
    } else {
      root >>= 1;
    }
    bit >>= 2;
  }
  return root;
}

// The speed to be doing with `distanceSub` (in 1/kSub steps, positive) left
// to go: no faster than the limit, slow enough to brake in the distance
// left, and proportional to the distance when close (which is what makes it
// follow a moving target).
inline uint32_t ARDUINO_ISR_ATTR speedFor(int32_t distanceSub, uint32_t limit) {
  if (distanceSub > kMaxDistanceForMath * kSub) return limit;
  uint32_t v = limit;
  const uint32_t brake = isqrt32((uint32_t)(((uint64_t)kTwoAccel * (uint32_t)distanceSub) / kSub));
  if (brake < v) v = brake;
  const uint32_t follow = (kFollowGain * (uint32_t)distanceSub) / kSub;
  if (follow < v) v = follow;
  return v;
}

void ARDUINO_ISR_ATTR onTimer() {
  if (homeRequest) {
    homeRequest = false;
    positionSteps = kSweepSteps + kHomingOvertravel;
    isMoving = false;
    isrSpeed = 0;
  }

  const uint32_t seq = rampSeq;
  if (!(seq & 1u)) {
    const Ramp copy = {ramp.from, ramp.to, ramp.startUs, ramp.durationUs};
    if (rampSeq == seq) isrRamp = copy;
  }
  const int32_t tgtSub = rampValue(isrRamp, (uint32_t)micros());
  const uint32_t limit = speedLimit;
  uint32_t nextUs = kIdlePollUs;

  if (!isMoving) {
    // Set off once the target is a whole step away.
    const int32_t distanceSub = tgtSub - positionSteps * kSub;
    if (distanceSub >= kSub || distanceSub <= -kSub) {
      isrDir = distanceSub > 0 ? 1 : -1;
      gpio_set_level((gpio_num_t)Board::kStepperDir,
                     isrDir > 0 ? kDirLevelAwayFromZero : !kDirLevelAwayFromZero);
      uint32_t v = speedFor(distanceSub * isrDir, limit);
      if (v > kPullInSpeed) v = kPullInSpeed;
      if (v < kMinSpeed) v = kMinSpeed;
      isrSpeed = v;
      isMoving = true;
      nextUs = kTimerHz / v;  // also gives DIR time to settle before the first step
    }
  } else {
    gpio_set_level((gpio_num_t)Board::kStepperStep, 1);
    esp_rom_delay_us(kStepPulseUs);
    gpio_set_level((gpio_num_t)Board::kStepperStep, 0);
    positionSteps = positionSteps + isrDir;

    // Keep going while the target is at least half a step ahead.
    const int32_t remainingSub = (tgtSub - positionSteps * kSub) * isrDir;
    const bool ahead = remainingSub >= kSub / 2;
    const uint32_t want = ahead ? speedFor(remainingSub, limit) : 0;
    uint32_t v = isrSpeed;
    if (want > v) {
      uint32_t reachable = isqrt32(v * v + kTwoAccel);
      if (reachable < kPullInSpeed) reachable = kPullInSpeed;
      v = want < reachable ? want : reachable;
    } else {
      uint32_t reachable = 0;
      if (v > kPullInSpeed) {
        const uint32_t v2 = v * v;
        reachable = v2 > kTwoAccel ? isqrt32(v2 - kTwoAccel) : 0;
      }
      v = want > reachable ? want : reachable;
    }

    if (!ahead && v < kPullInSpeed) {
      // Arrived (or overshot and slowed enough to turn round): stop. If the
      // target is behind us the next poll sets off the other way.
      isMoving = false;
      isrSpeed = 0;
    } else {
      if (v < kMinSpeed) v = kMinSpeed;
      isrSpeed = v;
      nextUs = kTimerHz / v;
    }
  }

  if (nextUs < kMinIntervalUs) nextUs = kMinIntervalUs;
  timerAlarm(timer, nextUs, true, 0);
}

int32_t clampSteps(int32_t steps) {
  if (steps < 0) return 0;
  if (steps > kSweepSteps) return kSweepSteps;
  return steps;
}

}  // namespace

bool begin() {
  if (started) return true;

  pinMode(Board::kStepperStep, OUTPUT);
  digitalWrite(Board::kStepperStep, LOW);
  pinMode(Board::kStepperDir, OUTPUT);
  digitalWrite(Board::kStepperDir, LOW);
  if (Board::kStepperReset >= 0) {
    pinMode(Board::kStepperReset, OUTPUT);
    digitalWrite(Board::kStepperReset, LOW);
    delay(2);
    digitalWrite(Board::kStepperReset, HIGH);
    delay(2);
  }

  timer = timerBegin(kTimerHz);
  if (!timer) {
    LOG_ERR("stepper: no hardware timer available");
    return false;
  }
  timerAttachInterrupt(timer, &onTimer);
  timerAlarm(timer, kIdlePollUs, true, 0);
  started = true;
  LOG_INFO("stepper: ready (step %d, dir %d)", Board::kStepperStep, Board::kStepperDir);
  return true;
}

bool ready() { return started; }

void home() {
  if (!started) return;
  isHoming = true;
  speedLimit = kHomingSpeed;
  publishJump(0);
  homeRequest = true;
}

bool homing() { return isHoming; }
bool homed() { return isHomed; }

void setTarget(int32_t steps) {
  steps = clampSteps(steps);
  const uint32_t now = (uint32_t)micros();
  uint32_t sinceLast = haveLastSet ? now - lastSetUs : kRampMaxUs;
  lastSetUs = now;
  haveLastSet = true;

  if (steps == requestedTarget) return;  // let the current ramp finish
  requestedTarget = steps;
  if (isHoming) return;                  // applied when homing completes

  if (sinceLast < kRampMinUs) sinceLast = kRampMinUs;
  if (sinceLast > kRampMaxUs) sinceLast = kRampMaxUs;
  // Start from wherever the current ramp has got to, so the target the
  // interrupt sees never jumps.
  publishRamp({rampValue(mainRamp, now), steps * kSub, now, sinceLast});
}

int32_t target() { return requestedTarget; }
int32_t position() { return positionSteps; }
bool moving() { return isMoving; }

void tick() {
  if (!isHoming) return;
  if (homeRequest || isMoving || positionSteps != 0) return;
  isHoming = false;
  isHomed = true;
  speedLimit = kMaxSpeed;
  publishJump(requestedTarget);
  LOG_INFO("stepper: homed");
}

}  // namespace Stepper
