// Host implementation of hal/Stepper.h: an ideal motor that is always
// homed and reaches its target at once. hal/Motion.cpp keeps the commanded
// arm offset itself; the host reads that through Motion::currentOffsetDeg().

#include "hal/Stepper.h"

namespace Stepper {

namespace {
int32_t gTarget = 0;
}

bool begin() { return true; }
bool ready() { return true; }
void home() {}
bool homing() { return false; }
bool homed() { return true; }

void setTarget(int32_t steps) {
  if (steps < 0) steps = 0;
  if (steps > kSweepSteps) steps = kSweepSteps;
  gTarget = steps;
}

int32_t target() { return gTarget; }
int32_t position() { return gTarget; }
bool moving() { return false; }
void tick() {}

}  // namespace Stepper
