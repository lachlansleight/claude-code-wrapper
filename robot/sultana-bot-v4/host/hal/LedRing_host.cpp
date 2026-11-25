// Host implementation of hal/LedRing.h: remembers the colours so the host
// can draw the ring itself.

#include "hal/LedRing.h"

#include <math.h>

#include "hal/Board.h"

namespace LedRing {

namespace {
struct Pixel {
  uint8_t r, g, b;
  float scale, add;
};

float channel(uint8_t v, const Pixel& p) {
  const float x = powf((float)v / 255.0f, 2.2f) * p.scale + p.add;
  return x < 0.0f ? 0.0f : (x > 1.0f ? 1.0f : x);
}
Pixel gPixels[Board::kLedRingCount] = {};
uint8_t gBrightness = 100;
}  // namespace

bool begin() {
  clear();
  return true;
}
bool ready() { return true; }

void setBrightness(uint8_t pct) { gBrightness = pct > 100 ? 100 : pct; }
uint8_t brightness() { return gBrightness; }

void setPixel(uint8_t index, uint8_t r, uint8_t g, uint8_t b, float scale, float add) {
  if (index < Board::kLedRingCount) gPixels[index] = {r, g, b, scale, add};
}

void setAll(uint8_t r, uint8_t g, uint8_t b, float scale, float add) {
  for (uint8_t i = 0; i < Board::kLedRingCount; ++i) setPixel(i, r, g, b, scale, add);
}

void clear() { setAll(0, 0, 0); }
void show() {}
void bootAnimation() {}
void stats(uint32_t& sent, uint32_t& failed) {
  sent = 0;
  failed = 0;
}

void color(uint8_t& r, uint8_t& g, uint8_t& b) {
  r = gPixels[0].r;
  g = gPixels[0].g;
  b = gPixels[0].b;
}

void light(uint8_t index, float& r, float& g, float& b) {
  r = g = b = 0.0f;
  if (index >= Board::kLedRingCount) return;
  const Pixel& p = gPixels[index];
  r = channel(p.r, p);
  g = channel(p.g, p);
  b = channel(p.b, p);
}

}  // namespace LedRing
