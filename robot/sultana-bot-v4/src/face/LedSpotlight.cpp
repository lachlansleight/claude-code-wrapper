#include "LedSpotlight.h"

#include <math.h>
#include <string.h>

#include "VerbTimeline.h"

namespace Face {

namespace {

float clampf(float x, float lo, float hi) { return x < lo ? lo : (x > hi ? hi : x); }

// Fraction [0, 1] of one LED's 1/count share of the ring that the spotlight
// covers. Positions are in turns.
float spotCoverage(float ledCentre, float spotCentre, float spotSize, uint8_t count) {
  const float ledHalf = 0.5f / (float)count;
  const float spotHalf = clampf(spotSize, 0.0f, 1.0f) * 0.5f;
  if (spotHalf <= 0.0f) return 0.0f;
  // Distance from the LED to the spot centre, folded into [-0.5, 0.5).
  float d = spotCentre - ledCentre;
  d -= floorf(d + 0.5f);
  // A wide spot can reach the LED from either side, so add the overlap with
  // the spot one turn either way.
  float overlap = 0.0f;
  for (int shift = -1; shift <= 1; ++shift) {
    const float c = d + (float)shift;
    const float lo = fmaxf(-ledHalf, c - spotHalf);
    const float hi = fminf(ledHalf, c + spotHalf);
    if (hi > lo) overlap += hi - lo;
  }
  return fminf(overlap / (2.0f * ledHalf), 1.0f);
}

// Adds `weight` times the light that row `p` gives each LED.
void addLights(const FaceParams& p, float weight, float frontTurns, bool clockwise, LedLight* out,
               uint8_t count) {
  const float brightness = clampf((float)p.led_brightness.value / kLedFieldScale, 0.0f, 1.0f);
  const float spotBrightness =
      clampf((float)p.led_spot_brightness.value / kLedFieldScale, -1.0f, 1.0f);
  const float spotSize = (float)p.led_spot_size.value / kLedFieldScale;
  const float spotPos = (float)p.led_spot_pos.value / kLedFieldScale;
  const float dir = clockwise ? 1.0f : -1.0f;
  for (uint8_t i = 0; i < count; ++i) {
    // This LED's position in turns clockwise from the front.
    const float pos = dir * ((float)i / (float)count - frontTurns);
    const float w = spotCoverage(pos, spotPos, spotSize, count);
    out[i].scale += weight * brightness;
    out[i].add += weight * spotBrightness * w;
  }
}

constexpr FieldIndex kLedFields[] = {FieldIndex::LedBrightness, FieldIndex::LedSpotBrightness,
                                     FieldIndex::LedSpotSize, FieldIndex::LedSpotPos};

// One verb the ring is showing. The newest is last.
struct Layer {
  Expression verb;   // kNoExpression: no verb, the emotion's own values.
  uint32_t epochMs;  // The verb's clock reads nowMs - epochMs.
  float share;       // Weight when the newest layer arrived; the older layers' sum to 1.
  FaceParams row;    // Only the led_* fields are filled in.
};

// Enough for a verb to arrive during a fade that itself interrupted one. A
// fifth within the same half second pushes out the faintest.
constexpr uint8_t kMaxLayers = 4;

Layer sLayers[kMaxLayers];
uint8_t sLayerCount = 0;
uint32_t sFadeStartMs = 0;
float sFadeT = 1.0f;  // How far the newest layer has faded in, as of the last tick.

float fadeT(uint32_t nowMs) {
  if (sLayerCount <= 1) return 1.0f;
  return clampf((float)(nowMs - sFadeStartMs) / (float)kVerbTransitionDurMs, 0.0f, 1.0f);
}

float layerWeight(uint8_t i, float t) {
  if (sLayerCount == 1) return 1.0f;
  return i + 1 == sLayerCount ? t : sLayers[i].share * (1.0f - t);
}

// A verb has arrived: every layer keeps the weight it has now as its share,
// and room is made for the new one.
void startFade(Expression verb, uint32_t nowMs) {
  const float t = fadeT(nowMs);
  for (uint8_t i = 0; i < sLayerCount; ++i) sLayers[i].share = layerWeight(i, t);
  if (sLayerCount == kMaxLayers) {
    uint8_t faintest = 0;
    for (uint8_t i = 1; i < sLayerCount; ++i) {
      if (sLayers[i].share < sLayers[faintest].share) faintest = i;
    }
    for (uint8_t i = faintest; i + 1 < sLayerCount; ++i) sLayers[i] = sLayers[i + 1];
    --sLayerCount;
    float sum = 0.0f;
    for (uint8_t i = 0; i < sLayerCount; ++i) sum += sLayers[i].share;
    for (uint8_t i = 0; i < sLayerCount; ++i) {
      sLayers[i].share = sum > 0.0f ? sLayers[i].share / sum : 1.0f / (float)sLayerCount;
    }
  }
  Layer& added = sLayers[sLayerCount++];
  memset(&added, 0, sizeof(added));
  added.verb = verb;
  added.epochMs = nowMs;
  sFadeStartMs = nowMs;
}

}  // namespace

void ledRingLights(const FaceParams& p, float frontTurns, bool clockwise, LedLight* out,
                   uint8_t count) {
  if (!out || count == 0) return;
  for (uint8_t i = 0; i < count; ++i) out[i] = LedLight{0.0f, 0.0f};
  addLights(p, 1.0f, frontTurns, clockwise, out, count);
}

void ledRingBlendReset() {
  sLayerCount = 0;
  sFadeStartMs = 0;
  sFadeT = 1.0f;
}

void ledRingBlendTick(Expression expression, uint32_t nowMs, uint32_t timeInVerbMs,
                      const FaceParams& emotion) {
  // Every expression without a timeline lights the ring the same way (the
  // emotion's row), so going from one to another is no change.
  const Expression verb = expressionUsesVerbTimeline(expression) ? expression : kNoExpression;
  if (sLayerCount == 0) {
    memset(&sLayers[0], 0, sizeof(sLayers[0]));
    sLayers[0].verb = verb;
    sLayerCount = 1;
  } else if (sLayers[sLayerCount - 1].verb != verb) {
    startFade(verb, nowMs);
  }

  // The newest layer follows the verb's own clock (which a restart sets
  // back); the older ones run on from where theirs was when they were left.
  sLayers[sLayerCount - 1].epochMs = nowMs - timeInVerbMs;

  sFadeT = fadeT(nowMs);
  if (sLayerCount > 1 && sFadeT >= 1.0f) {
    sLayers[0] = sLayers[sLayerCount - 1];
    sLayerCount = 1;
  }

  constexpr uint8_t kFieldCount = (uint8_t)FieldIndex::Count;
  bool has[kFieldCount];
  ParamI16 vals[kFieldCount];
  for (uint8_t i = 0; i < sLayerCount; ++i) {
    Layer& layer = sLayers[i];
    sampleVerbTimeline(layer.verb, nowMs - layer.epochMs, has, vals);
    for (const FieldIndex f : kLedFields) {
      fieldMutRef(layer.row, f) =
          combineEmotionVerbField(fieldConstRef(emotion, f), has[(uint8_t)f], vals[(uint8_t)f]);
    }
  }
}

void ledRingBlendedLights(float frontTurns, bool clockwise, LedLight* out, uint8_t count) {
  if (!out || count == 0) return;
  for (uint8_t i = 0; i < count; ++i) out[i] = LedLight{0.0f, 0.0f};
  for (uint8_t i = 0; i < sLayerCount; ++i) {
    addLights(sLayers[i].row, layerWeight(i, sFadeT), frontTurns, clockwise, out, count);
  }
}

uint8_t ledRingBlendLayerCount() { return sLayerCount; }

}  // namespace Face
