// Runs the real hal/Stepper.cpp against a simulated clock and checks that
// the step pulses it would send make sense: it homes, lands exactly on its
// targets, stays within its speed limit, and follows a slowly moving target
// with evenly spaced steps.
//
// The timer interrupt is called at exactly the intervals it asks for, and
// setTarget() is called on a fixed "loop" period the way Motion::tick does.
// Nothing here models the motor itself, so this cannot tell whether the
// speed and acceleration limits suit the real arm.

#include <Arduino.h>

#include <functional>
#include <vector>

#include "hal/Board.h"
#include "hal/Stepper.h"

namespace StepperSim {
uint64_t nowUs = 0;
void (*timerIsr)() = nullptr;
uint64_t alarmIntervalUs = 1000;
int dirLevel = 0;
long signedPulses = 0;
long totalPulses = 0;

void onPinWrite(int pin, int level) {
  static int stepLevel = 0;
  if (pin == Board::kStepperDir) dirLevel = level;
  if (pin == Board::kStepperStep) {
    if (level && !stepLevel) {
      ++totalPulses;
      signedPulses += dirLevel ? 1 : -1;
    }
    stepLevel = level;
  }
}
}  // namespace StepperSim

namespace {

using StepperSim::nowUs;

constexpr double kStepsPerDeg = Stepper::kStepsPerDeg;
constexpr double kCentreDeg = 157.5;

uint64_t nextAlarmUs = 1000;
int failures = 0;

void check(bool ok, const char* what) {
  if (ok) return;
  printf("  FAIL: %s\n", what);
  ++failures;
}

int32_t stepsAt(double deg) { return (int32_t)lround(deg * kStepsPerDeg); }

struct Result {
  double peakSpeed = 0;   // steps/s, from the shortest gap between two steps
  double maxErrSteps = 0; // largest |target - position| seen at a loop pass
  std::vector<double> stepTimes;  // seconds from the start of the run
};

// Advance the clock by `seconds`, calling the interrupt when it is due and
// setting the target from `targetDeg(t)` every `loopMs`.
Result run(double seconds, const std::function<double(double)>& targetDeg, double loopMs) {
  Result r;
  const uint64_t start = nowUs;
  const uint64_t end = start + (uint64_t)(seconds * 1e6);
  uint64_t nextLoopUs = start;
  int32_t lastPos = Stepper::position();
  double lastStepT = -1;

  while (nowUs < end) {
    if (nextLoopUs <= nextAlarmUs) {
      nowUs = nextLoopUs;
      const int32_t target = stepsAt(targetDeg((double)(nowUs - start) / 1e6));
      Stepper::setTarget(target);
      Stepper::tick();
      r.maxErrSteps = fmax(r.maxErrSteps, fabs((double)(target - Stepper::position())));
      nextLoopUs += (uint64_t)(loopMs * 1000.0);
      continue;
    }
    nowUs = nextAlarmUs;
    StepperSim::timerIsr();
    nextAlarmUs = nowUs + StepperSim::alarmIntervalUs;

    const int32_t pos = Stepper::position();
    if (pos != lastPos) {
      const double t = (double)(nowUs - start) / 1e6;
      if (lastStepT >= 0) r.peakSpeed = fmax(r.peakSpeed, 1.0 / (t - lastStepT));
      r.stepTimes.push_back(t);
      lastStepT = t;
      lastPos = pos;
    }
  }
  return r;
}

double holdAt(double deg, double t) {
  (void)t;
  return deg;
}

}  // namespace

int main() {
  check(Stepper::begin(), "begin()");

  // Homing, with a centre target already waiting (as Motion::begin does).
  Stepper::setTarget(stepsAt(kCentreDeg));
  Stepper::home();
  const uint64_t homeStart = nowUs;
  while (Stepper::homing() && nowUs - homeStart < 10000000) {
    run(0.001, [](double t) { return holdAt(kCentreDeg, t); }, 1.0);
  }
  printf("homing: %.2f s, %ld step pulses towards the stop (sweep is %d)\n",
         (double)(nowUs - homeStart) / 1e6, StepperSim::totalPulses, (int)Stepper::kSweepSteps);
  check(Stepper::homed(), "homing finished");
  check(StepperSim::totalPulses >= Stepper::kSweepSteps, "homing covered a full sweep");
  check(StepperSim::signedPulses == -StepperSim::totalPulses, "homing ran towards the zero stop");
  // From here on the pulse count should agree with the position Stepper reports.
  const long pulsesAtZero = StepperSim::signedPulses;

  Result r = run(2.0, [](double t) { return holdAt(kCentreDeg, t); }, 10.0);
  printf("to centre: at step %d (want %d), peak %.0f deg/s\n", (int)Stepper::position(),
         (int)stepsAt(kCentreDeg), r.peakSpeed / kStepsPerDeg);
  check(Stepper::position() == stepsAt(kCentreDeg), "reached centre exactly");
  check(r.peakSpeed <= 365 * kStepsPerDeg, "stayed within the speed limit");

  // Slow sine like the emotion arm layer: +-10 deg over 4 s, loop pass every 30 ms.
  r = run(8.0, [](double t) { return kCentreDeg + 10.0 * sin(2.0 * M_PI * t / 4.0); }, 30.0);
  const double idealGapMs = 1000.0 / (10.0 * 2.0 * M_PI / 4.0 * kStepsPerDeg);
  double minGapMs = 1e9, maxGapMs = 0;
  for (size_t i = 1; i < r.stepTimes.size(); ++i) {
    // Only where the sine is near its fastest, at each zero crossing.
    const double phase = fmod(r.stepTimes[i], 2.0);
    if (phase > 0.25 && phase < 1.75) continue;
    const double gapMs = (r.stepTimes[i] - r.stepTimes[i - 1]) * 1000.0;
    minGapMs = fmin(minGapMs, gapMs);
    maxGapMs = fmax(maxGapMs, gapMs);
  }
  printf("slow sine: trails by at most %.2f deg; step gaps at full speed %.1f..%.1f ms (ideal %.1f)\n",
         r.maxErrSteps / kStepsPerDeg, minGapMs, maxGapMs, idealGapMs);
  check(r.maxErrSteps <= 1.5 * kStepsPerDeg, "slow sine followed within 1.5 deg");
  check(minGapMs > 0.7 * idealGapMs && maxGapMs < 1.3 * idealGapMs, "slow sine stepped evenly");

  // Fast eased jog like Motion::playJog: 45 deg in 250 ms, then hold.
  r = run(1.5, [](double t) {
    double u = t < 0.25 ? t / 0.25 : 1.0;
    u = u * u * (3.0 - 2.0 * u);
    return kCentreDeg + 45.0 * u;
  }, 15.0);
  printf("jog 45 deg in 250 ms: trails by at most %.1f deg, peak %.0f deg/s\n",
         r.maxErrSteps / kStepsPerDeg, r.peakSpeed / kStepsPerDeg);
  check(Stepper::position() == stepsAt(kCentreDeg + 45.0), "jog settled on its target");
  check(r.maxErrSteps <= 20.0 * kStepsPerDeg, "jog followed within 20 deg");

  // Change of mind at full speed: head one way, then send it the other.
  run(0.15, [](double t) { return holdAt(40.0, t); }, 10.0);
  r = run(3.0, [](double t) { return holdAt(280.0, t); }, 10.0);
  printf("reversal at speed: at step %d (want %d), peak %.0f deg/s\n", (int)Stepper::position(),
         (int)stepsAt(280.0), r.peakSpeed / kStepsPerDeg);
  check(Stepper::position() == stepsAt(280.0), "reversal settled on its target");
  check(r.peakSpeed <= 365 * kStepsPerDeg, "reversal stayed within the speed limit");
  check(StepperSim::signedPulses - pulsesAtZero == Stepper::position(),
        "pulses sent match the reported position");

  Stepper::setTarget(999999);
  check(Stepper::target() == Stepper::kSweepSteps, "targets clamp to the sweep");

  puts(failures ? "stepper sim: FAILED" : "stepper sim: ok");
  return failures ? 1 : 0;
}
