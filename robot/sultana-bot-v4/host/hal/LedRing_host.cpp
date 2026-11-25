// Host implementation of hal/LedRing.h: remembers the colours so the host
// can draw the ring itself.

#include "hal/LedRing.h"

#include "hal/Board.h"

namespace LedRing {

namespace {
struct Pixel {
  uint8_t r, g, b;
  float level;
};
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

void setPixel(uint8_t index, uint8_t r, uint8_t g, uint8_t b, float level) {
  if (index < Board::kLedRingCount) gPixels[index] = {r, g, b, level};
}

void setAll(uint8_t r, uint8_t g, uint8_t b, float level) {
  for (uint8_t i = 0; i < Board::kLedRingCount; ++i) setPixel(i, r, g, b, level);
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

float level(uint8_t index) { return index < Board::kLedRingCount ? gPixels[index].level : 0.0f; }

}  // namespace LedRing
