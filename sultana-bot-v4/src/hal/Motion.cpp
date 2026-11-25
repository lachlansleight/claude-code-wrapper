#include "Motion.h"

#include <math.h>

#include "../core/DebugLog.h"
#include "Stepper.h"

namespace Motion {

namespace {

// ---- Arm geometry -------------------------------------------------------------
// Placeholders until the arm mechanism is final. Offsets everywhere else in
// this file are arm degrees from the arm's centre position.

// Motor shaft degrees per degree of arm offset. Set the gear ratio here;
// make it negative if the arm moves the wrong way.
constexpr float kMotorDegPerArmDeg = 1.0f;
// Motor angle, measured from its zero stop, at which the arm is centred.
// Half the X27.168's 315 degree sweep until the real figure is known.
constexpr float kCentreMotorDeg = 157.5f;
// Keep this far from either end stop so normal motion never hits one.
constexpr float kStopMarginDeg = 3.0f;
constexpr float kSweepDeg = (float)Stepper::kSweepSteps / (float)Stepper::kStepsPerDeg;

struct Keyframe {
  float offset;
  uint16_t dwellMs;
};

struct Pattern {
  const Keyframe* frames;
  uint8_t count;
};

static constexpr float kCentre = 0.0f;
static constexpr uint32_t kThinkEaseInMs = 1000;

bool attached = false;
int8_t safeMin = -90;
int8_t safeMax = 90;

Keyframe waggleFrames[5];
Pattern waggle = {waggleFrames, 5};

const Pattern* playing = nullptr;
uint8_t frameIdx = 0;
uint32_t frameStartMs = 0;

bool jogActive = false;
float jogStartOffset = kCentre;
float jogTargetOffset = kCentre;
uint32_t jogStartMs = 0;
uint32_t jogDurationMs = 250;

bool thinkingMode = false;
uint32_t thinkStartMs = 0;
float thinkStartOffset = kCentre;
int8_t thinkCenterOff = 0;
uint8_t thinkAmplitude = 5;
uint16_t thinkPeriodMs = 2000;

bool holdActive = false;
uint32_t holdUntilMs = 0;
bool holdExpiredEdge = false;
bool motionEnabled = true;

float commandedOffset = kCentre;

bool emotionArmEnabled = false;
int16_t emotionMinDeg = 0;
int16_t emotionMaxDeg = 0;
float emotionPeriodS = 1.0f;
float emotionIntervalS = 0.0f;
bool emotionInOsc = true;
float emotionOscAccum01 = 0.0f;
float emotionDwellRemainS = 0.0f;
uint32_t emotionLastAdvanceMs = 0;

float clampToSafe(float offsetDeg) {
  if (offsetDeg < (float)safeMin) offsetDeg = (float)safeMin;
  if (offsetDeg > (float)safeMax) offsetDeg = (float)safeMax;
  return offsetDeg;
}

int32_t offsetToSteps(float offsetDeg) {
  float motorDeg = kCentreMotorDeg + offsetDeg * kMotorDegPerArmDeg;
  if (motorDeg < kStopMarginDeg) motorDeg = kStopMarginDeg;
  if (motorDeg > kSweepDeg - kStopMarginDeg) motorDeg = kSweepDeg - kStopMarginDeg;
  return (int32_t)lroundf(motorDeg * (float)Stepper::kStepsPerDeg);
}

// Command the arm to an offset. The stepper follows on its own timer, so
// this can be called as often as the loop runs.
void writeOffset(float offsetDeg) {
  commandedOffset = clampToSafe(offsetDeg);
  Stepper::setTarget(offsetToSteps(commandedOffset));
}

void startPattern(const Pattern* p) {
  playing = p;
  frameIdx = 0;
  frameStartMs = millis();
  writeOffset(p->frames[0].offset);
}

void tickJog() {
  const uint32_t elapsed = millis() - jogStartMs;
  if (elapsed >= jogDurationMs) {
    writeOffset(jogTargetOffset);
    jogActive = false;
  } else {
    const float t = (float)elapsed / (float)jogDurationMs;
    const float eased = t * t * (3.0f - 2.0f * t);
    writeOffset(jogStartOffset + (jogTargetOffset - jogStartOffset) * eased);
  }
}

}  // namespace

void begin() {
  attached = Stepper::begin();
  if (!attached) {
    LOG_ERR("arm motor unavailable");
    return;
  }
  // Find the zero stop, then go to centre: the target set here is applied
  // as soon as homing finishes.
  Stepper::home();
  writeOffset(kCentre);
}

void setSafeRange(int8_t minOffsetDeg, int8_t maxOffsetDeg) {
  if (minOffsetDeg > maxOffsetDeg) {
    const int8_t tmp = minOffsetDeg;
    minOffsetDeg = maxOffsetDeg;
    maxOffsetDeg = tmp;
  }
  if (minOffsetDeg < -90) minOffsetDeg = -90;
  if (maxOffsetDeg > 90) maxOffsetDeg = 90;
  safeMin = minOffsetDeg;
  safeMax = maxOffsetDeg;
  LOG_INFO("arm safe range = [%d, %d]", (int)safeMin, (int)safeMax);
}

void tick() {
  if (!attached) return;
  Stepper::tick();
  if (!motionEnabled) {
    if (commandedOffset != kCentre) writeOffset(kCentre);
    return;
  }

  if (holdActive) {
    if ((int32_t)(millis() - holdUntilMs) >= 0) {
      holdActive = false;
      holdExpiredEdge = true;
    } else {
      if (jogActive) tickJog();
      return;
    }
  }

  if (jogActive) {
    tickJog();
    return;
  }

  if (playing) {
    const Keyframe& kf = playing->frames[frameIdx];
    if (millis() - frameStartMs < kf.dwellMs) return;
    frameIdx++;
    if (frameIdx >= playing->count) {
      playing = nullptr;
    } else {
      frameStartMs = millis();
      writeOffset(playing->frames[frameIdx].offset);
    }
    return;
  }

  if (emotionArmEnabled && !thinkingMode) {
    const uint32_t nowEm = millis();
    float dt_s = (emotionLastAdvanceMs == 0) ? 0.0f
                                             : (float)(nowEm - emotionLastAdvanceMs) / 1000.0f;
    emotionLastAdvanceMs = nowEm;
    if (dt_s > 0.5f) dt_s = 0.5f;

    int16_t lo = emotionMinDeg;
    int16_t hi = emotionMaxDeg;
    if (lo > hi) {
      const int16_t t = lo;
      lo = hi;
      hi = t;
    }
    const float period = emotionPeriodS < 0.05f ? 0.05f : emotionPeriodS;

    if (emotionInOsc) {
      emotionOscAccum01 += dt_s / period;
      const float oscDraw = emotionOscAccum01 >= 1.0f ? 1.0f : emotionOscAccum01;
      if (emotionOscAccum01 >= 1.0f) {
        emotionOscAccum01 = 0.0f;
        if (emotionIntervalS < 0.02f) {
          emotionInOsc = true;
        } else {
          emotionInOsc = false;
          emotionDwellRemainS = emotionIntervalS;
        }
      }
      if (lo != hi) {
        const float u = sinf((float)PI * oscDraw);
        writeOffset((float)lo + (float)(hi - lo) * u);
      } else {
        writeOffset((float)lo);
      }
      return;
    }

    emotionDwellRemainS -= dt_s;
    writeOffset((float)lo);
    if (emotionDwellRemainS <= 0.0f) {
      emotionInOsc = true;
      emotionOscAccum01 = 0.0f;
    }
    return;
  }

  if (!thinkingMode) return;
  const uint32_t now = millis();

  const uint32_t sinceStart = now - thinkStartMs;
  float ease = 1.0f;
  if (sinceStart < kThinkEaseInMs) {
    const float t = (float)sinceStart / (float)kThinkEaseInMs;
    ease = t * t * (3.0f - 2.0f * t);
  }
  const float targetCentre = clampToSafe((float)thinkCenterOff);
  const float base = thinkStartOffset + (targetCentre - thinkStartOffset) * ease;
  const uint16_t period = thinkPeriodMs == 0 ? 1 : thinkPeriodMs;
  const float phase = (float)(now % period) / (float)period;
  const float delta = (float)thinkAmplitude * ease * sinf(phase * 2.0f * (float)PI);
  writeOffset(base + delta);
}

void playWaggle(int8_t center, uint8_t amplitude, uint16_t periodMs) {
  if (!attached) return;
  if (!motionEnabled) return;
  if (playing || jogActive) return;
  if (periodMs < 50) periodMs = 50;
  const uint16_t dwell = (uint16_t)(periodMs / 10);
  const float cAng = clampToSafe((float)center);
  const float hiAng = clampToSafe((float)center + (float)amplitude);
  const float loAng = clampToSafe((float)center - (float)amplitude);
  waggleFrames[0] = {cAng, dwell};
  waggleFrames[1] = {hiAng, dwell};
  waggleFrames[2] = {loAng, dwell};
  waggleFrames[3] = {hiAng, dwell};
  waggleFrames[4] = {cAng, dwell};
  startPattern(&waggle);
}

void cancelAll() {
  playing = nullptr;
  jogActive = false;
  thinkingMode = false;
  emotionArmEnabled = false;
  emotionLastAdvanceMs = 0;
}

void syncEmotionArmLayer(bool enable, int16_t minDeg, int16_t maxDeg, float periodS,
                         float intervalS) {
  if (!motionEnabled) {
    emotionArmEnabled = false;
    return;
  }
  if (!enable) {
    emotionArmEnabled = false;
    emotionLastAdvanceMs = 0;
    return;
  }
  emotionArmEnabled = true;
  emotionMinDeg = minDeg;
  emotionMaxDeg = maxDeg;
  emotionPeriodS = periodS;
  emotionIntervalS = intervalS < 0.0f ? 0.0f : intervalS;
}

void playJog(int8_t offsetDeg, uint16_t durationMs) {
  if (!attached) return;
  if (!motionEnabled) return;
  jogStartOffset = commandedOffset;
  jogTargetOffset = clampToSafe((float)offsetDeg);
  jogStartMs = millis();
  jogDurationMs = durationMs > 0 ? durationMs : 1;
  jogActive = true;
  playing = nullptr;
}

void setThinkingMode(bool on, int8_t centerOffset, uint8_t amplitude, uint16_t periodMs) {
  if (!motionEnabled) {
    thinkingMode = false;
    return;
  }
  if (!on) {
    thinkingMode = false;
    return;
  }
  thinkingMode = true;
  thinkStartMs = millis();
  thinkStartOffset = commandedOffset;
  thinkCenterOff = centerOffset;
  thinkAmplitude = amplitude;
  thinkPeriodMs = periodMs == 0 ? 1 : periodMs;
}

void holdPosition(int8_t offsetDeg, uint32_t durationMs) {
  if (!attached) return;
  if (!motionEnabled) return;
  if (durationMs == 0) durationMs = 1;

  jogStartOffset = commandedOffset;
  jogTargetOffset = clampToSafe((float)offsetDeg);
  jogStartMs = millis();
  jogDurationMs = 250;
  jogActive = true;
  playing = nullptr;

  holdActive = true;
  holdUntilMs = millis() + durationMs;
  holdExpiredEdge = false;
}

bool consumeHoldExpired() {
  if (!holdExpiredEdge) return false;
  holdExpiredEdge = false;
  return true;
}

bool isBusy() { return playing != nullptr || jogActive || holdActive; }

void setEnabled(bool enabled) {
  motionEnabled = enabled;
  if (!motionEnabled) {
    cancelAll();
    holdActive = false;
    holdExpiredEdge = false;
    emotionArmEnabled = false;
    emotionLastAdvanceMs = 0;
    if (attached) writeOffset(kCentre);
  }
}

bool enabled() { return motionEnabled; }

float currentOffsetDeg() { return commandedOffset; }

float emotionArmOscSinU() {
  if (!emotionArmEnabled || !emotionInOsc) return 0.0f;
  const float oscDraw = emotionOscAccum01 >= 1.0f ? 1.0f : emotionOscAccum01;
  return sinf((float)PI * oscDraw);
}

}  // namespace Motion
