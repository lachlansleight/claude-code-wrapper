#include "EmotionSystem.h"

#include <math.h>
#include <string.h>


namespace EmotionSystem {

namespace {

struct Driver {
  bool active;
  uint8_t id;
  float targetV;
};

Emotion sGoal = {0.0f, 0.0f};
Emotion sRaw = {0.0f, 0.0f};
Driver sDrivers[kMaxHeldDrivers];
uint32_t sLastTickMs = 0;
// Both are set to the preset's resting emotion in begin().
NamedEmotion sCurrentSnap = (NamedEmotion)0;
NamedEmotion sPendingSnap = (NamedEmotion)0;
uint32_t sPendingSnapSinceMs = 0;

const FaceConfig::EmotionSimConfig& sim() { return FaceConfig::active().emotionSim; }

float distSq(float v, float a, const FaceConfig::EmotionPoint& p) {
  const float dv = v - p.v;
  const float da = a - p.a;
  return dv * dv + da * da;
}

float clampf(float value, float lo, float hi) {
  if (value < lo) return lo;
  if (value > hi) return hi;
  return value;
}

float activeTargetV() {
  float best = 0.0f;
  float bestMag = 0.0f;
  for (size_t i = 0; i < kMaxHeldDrivers; ++i) {
    if (!sDrivers[i].active) continue;
    const float mag = fabsf(sDrivers[i].targetV);
    if (mag > bestMag) {
      bestMag = mag;
      best = sDrivers[i].targetV;
    }
  }
  return best;
}

// Nearest anchor in (v, a); ties break by the preset's pick order (first
// wins). If none is within the tie margin of the nearest, the resting
// emotion: a negative margin turns snapping off.
NamedEmotion emotionForPoint(float v, float a, float* outBestDist = nullptr) {
  const FaceConfig::Preset& preset = FaceConfig::active();
  float bestD = distSq(v, a, preset.emotionPoints[0]);
  for (size_t i = 1; i < preset.emotionCount; ++i) {
    const float d = distSq(v, a, preset.emotionPoints[i]);
    if (d < bestD) bestD = d;
  }
  for (size_t i = 0; i < preset.emotionCount; ++i) {
    const NamedEmotion e = preset.pickOrder[i];
    const float d = distSq(v, a, preset.emotionPoints[(size_t)e]);
    if (d <= bestD + preset.emotionSim.dist_sq_tie_eps) {
      if (outBestDist) *outBestDist = sqrtf(bestD);
      return e;
    }
  }
  if (outBestDist) *outBestDist = sqrtf(bestD);
  return preset.restingEmotion;
}

}  // namespace

void begin() {
  memset(sDrivers, 0, sizeof(sDrivers));
  sGoal = {0.0f, 0.0f};
  sRaw = {0.0f, 0.0f};
  sLastTickMs = millis();
  sCurrentSnap = FaceConfig::active().restingEmotion;
  sPendingSnap = sCurrentSnap;
  sPendingSnapSinceMs = 0;
}

void tick() {
  const uint32_t now = millis();
  const uint32_t dtMs = (sLastTickMs == 0) ? 0 : (now - sLastTickMs);
  sLastTickMs = now;
  if (dtMs == 0) return;

  const float alphaA = 1.0f - expf(-(float)dtMs / sim().tau_ms_activation);
  const float alphaV = 1.0f - expf(-(float)dtMs / sim().tau_ms_valence);
  const float alphaFollow = 1.0f - expf(-(float)dtMs / sim().tau_ms_raw_follow);
  const float targetV = activeTargetV();

  const float newActivation =
      fmaxf(sim().baseline_activation,
            clampf(sGoal.activation + (0.0f - sGoal.activation) * alphaA, 0.0f, 1.0f));
  sGoal.activation = fminf(sGoal.activation, newActivation);
  sGoal.valence = clampf(sGoal.valence + (targetV - sGoal.valence) * alphaV, -1.0f, 1.0f);

  sRaw.valence =
      clampf(sRaw.valence + (sGoal.valence - sRaw.valence) * alphaFollow, -1.0f, 1.0f);
  sRaw.activation =
      clampf(sRaw.activation + (sGoal.activation - sRaw.activation) * alphaFollow, 0.0f, 1.0f);

  float bestDist = 0.0f;
  const NamedEmotion nearest = emotionForPoint(sRaw.valence, sRaw.activation, &bestDist);
  if (nearest == sCurrentSnap) {
    sPendingSnap = nearest;
    sPendingSnapSinceMs = 0;
    return;
  }

  const float currentDist =
      sqrtf(distSq(sRaw.valence, sRaw.activation, FaceConfig::active().emotionPoints[(size_t)sCurrentSnap]));
  if (currentDist - bestDist <= sim().snap_hysteresis_dist) return;

  if (sPendingSnap != nearest) {
    sPendingSnap = nearest;
    sPendingSnapSinceMs = now;
    return;
  }

  if (sPendingSnapSinceMs != 0 &&
      (now - sPendingSnapSinceMs) >= sim().snap_hysteresis_hold_ms) {
    sCurrentSnap = nearest;
    sPendingSnapSinceMs = 0;
  }
}

void impulse(float dValence, float dActivation) {
  sGoal.valence = clampf(sGoal.valence + dValence, -1.0f, 1.0f);
  sGoal.activation = clampf(sGoal.activation + dActivation, 0.0f, 1.0f);
}

void setValence(float value) { sGoal.valence = clampf(value, -1.0f, 1.0f); }
void setArousal(float value) { sGoal.activation = clampf(value, 0.0f, 1.0f); }
void modifyValence(float delta) { setValence(sGoal.valence + delta); }
void modifyArousal(float delta) { setArousal(sGoal.activation + delta); }

void setHeldTarget(uint8_t driverId, float targetValence) {
  for (size_t i = 0; i < kMaxHeldDrivers; ++i) {
    if (sDrivers[i].active && sDrivers[i].id == driverId) {
      sDrivers[i].targetV = clampf(targetValence, -1.0f, 1.0f);
      return;
    }
  }
  for (size_t i = 0; i < kMaxHeldDrivers; ++i) {
    if (!sDrivers[i].active) {
      sDrivers[i].active = true;
      sDrivers[i].id = driverId;
      sDrivers[i].targetV = clampf(targetValence, -1.0f, 1.0f);
      return;
    }
  }
}

void releaseHeldTarget(uint8_t driverId) {
  for (size_t i = 0; i < kMaxHeldDrivers; ++i) {
    if (sDrivers[i].active && sDrivers[i].id == driverId) {
      sDrivers[i].active = false;
      return;
    }
  }
}

Emotion raw() { return sRaw; }

SnappedEmotion snapped() {
  return SnappedEmotion{
      sCurrentSnap,
      sRaw.valence,
      sRaw.activation,
  };
}

DebugState debugState() {
  DebugState out = {};
  out.snappedCurrent = sCurrentSnap;
  out.snappedPending = sPendingSnap;
  out.pendingSnapActive = (sPendingSnapSinceMs != 0);
  out.pendingSnapSinceMs = sPendingSnapSinceMs;
  for (size_t i = 0; i < kMaxHeldDrivers; ++i) {
    if (!sDrivers[i].active) continue;
    if (out.heldDriverCount >= kMaxHeldDrivers) break;
    out.heldDrivers[out.heldDriverCount].id = sDrivers[i].id;
    out.heldDrivers[out.heldDriverCount].targetValence = sDrivers[i].targetV;
    out.heldDriverCount++;
  }
  return out;
}

const char* emotionName(NamedEmotion e) { return FaceConfig::emotionName(e); }

}  // namespace EmotionSystem
