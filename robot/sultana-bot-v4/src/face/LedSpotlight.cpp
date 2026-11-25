#include "LedSpotlight.h"

#include <math.h>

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

}  // namespace

void ledRingLights(const FaceParams& p, float frontTurns, bool clockwise, LedLight* out,
                   uint8_t count) {
  if (!out || count == 0) return;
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
    out[i] = LedLight{brightness, spotBrightness * w};
  }
}

}  // namespace Face
