#include "LedRing.h"

#include <math.h>

#include "../core/DebugLog.h"
#include "Board.h"

namespace LedRing {

namespace {

constexpr uint8_t kCount = Board::kLedRingCount;
constexpr size_t kBitsPerLed = 24;

// WS2812B bit timing in 100 ns ticks (the same figures the ESP32 Arduino
// core uses for its own RGB LED): a 0 is 0.4 us high + 0.8 us low, a 1 is
// 0.8 us high + 0.4 us low.
constexpr uint32_t kTickHz = 10000000;
constexpr uint16_t kShortTicks = 4;
constexpr uint16_t kLongTicks = 8;
// The LEDs latch after the line has been low for this long, so two frames
// must be at least this far apart.
constexpr uint32_t kLatchUs = 300;
// An unchanged ring is still resent this often (see show()).
constexpr uint32_t kRefreshUs = 1000000;

constexpr uint32_t kBootStepMs = 50;
constexpr uint32_t kBootWhiteMs = 300;

constexpr float kGamma = 2.2f;

// Scale and add are kept in thousandths so an unchanged LED compares equal.
constexpr int32_t kUnit = 1000;

struct Rgb {
  uint8_t r, g, b;
};

struct Pixel {
  uint8_t r, g, b;
  int16_t scale;  ///< 0..kUnit
  int16_t add;    ///< -kUnit..kUnit
};

bool started = false;
bool dirty = false;
uint8_t brightnessPct = 100;
Pixel pixels[kCount] = {};
uint8_t gammaTable[256];
rmt_data_t symbols[kCount * kBitsPerLed];
uint32_t lastShowUs = 0;
uint32_t framesSent = 0;
uint32_t framesFailed = 0;

int16_t toUnits(float x, float lo) {
  if (!(x > lo)) return (int16_t)lroundf(lo * kUnit);  // also catches NaN
  if (x >= 1.0f) return (int16_t)kUnit;
  return (int16_t)lroundf(x * (float)kUnit);
}

// One channel as the LED gets it: gamma, then scale and add (clamped), then
// the master brightness.
uint8_t toLed(uint8_t value, const Pixel& p) {
  int32_t lin = ((int32_t)gammaTable[value] * p.scale + (int32_t)p.add * 255 + kUnit / 2) / kUnit;
  if (lin < 0) lin = 0;
  if (lin > 255) lin = 255;
  return (uint8_t)((lin * brightnessPct + 50) / 100);
}

void encodeByte(rmt_data_t* out, uint8_t value) {
  for (int bit = 7; bit >= 0; --bit) {
    const bool one = (value >> bit) & 1u;
    out->level0 = 1;
    out->duration0 = one ? kLongTicks : kShortTicks;
    out->level1 = 0;
    out->duration1 = one ? kShortTicks : kLongTicks;
    ++out;
  }
}

}  // namespace

bool begin() {
  for (int i = 0; i < 256; ++i) {
    gammaTable[i] = (uint8_t)lroundf(powf((float)i / 255.0f, kGamma) * 255.0f);
  }

  // Four memory blocks hold a whole 8-LED frame, so the frame is not at the
  // mercy of a refill interrupt arriving on time while WiFi is busy. Fall
  // back to one block if the others are taken.
  started = rmtInit(Board::kLedRingData, RMT_TX_MODE, RMT_MEM_NUM_BLOCKS_4, kTickHz) ||
            rmtInit(Board::kLedRingData, RMT_TX_MODE, RMT_MEM_NUM_BLOCKS_1, kTickHz);
  if (!started) {
    LOG_ERR("led ring: rmt init failed on pin %d", Board::kLedRingData);
    return false;
  }
  rmtSetEOT(Board::kLedRingData, 0);

  clear();
  dirty = true;
  show();
  LOG_INFO("led ring: %u leds on pin %d", (unsigned)kCount, Board::kLedRingData);
  return true;
}

bool ready() { return started; }

void setBrightness(uint8_t pct) {
  if (pct > 100) pct = 100;
  if (pct == brightnessPct) return;
  brightnessPct = pct;
  dirty = true;
}

uint8_t brightness() { return brightnessPct; }

void setPixel(uint8_t index, uint8_t r, uint8_t g, uint8_t b, float scale, float add) {
  if (index >= kCount) return;
  const int16_t sc = toUnits(scale, 0.0f);
  const int16_t ad = toUnits(add, -1.0f);
  Pixel& p = pixels[index];
  if (p.r == r && p.g == g && p.b == b && p.scale == sc && p.add == ad) return;
  p = {r, g, b, sc, ad};
  dirty = true;
}

void setAll(uint8_t r, uint8_t g, uint8_t b, float scale, float add) {
  for (uint8_t i = 0; i < kCount; ++i) setPixel(i, r, g, b, scale, add);
}

void clear() { setAll(0, 0, 0); }

void show() {
  if (!started) return;
  const uint32_t sinceLast = micros() - lastShowUs;
  if (!dirty && sinceLast < kRefreshUs) return;
  if (sinceLast < kLatchUs) delayMicroseconds(kLatchUs - sinceLast);

  rmt_data_t* out = symbols;
  for (uint8_t i = 0; i < kCount; ++i) {
    // WS2812B takes green first.
    const Pixel& p = pixels[i];
    encodeByte(out, toLed(p.g, p));
    encodeByte(out + 8, toLed(p.r, p));
    encodeByte(out + 16, toLed(p.b, p));
    out += kBitsPerLed;
  }
  if (rmtWrite(Board::kLedRingData, symbols, kCount * kBitsPerLed, 20)) {
    dirty = false;
    ++framesSent;
  } else {
    // Say so once, then every 100th time: this can be called every loop.
    if (framesFailed % 100 == 0) {
      LOG_ERR("led ring: frame not sent (rmt write failed, %lu so far)",
              (unsigned long)(framesFailed + 1));
    }
    ++framesFailed;
  }
  lastShowUs = micros();
}

void bootAnimation() {
  if (!started) {
    LOG_WARN("led ring: boot animation skipped, the ring did not start");
    return;
  }
  static const Rgb kLaps[] = {{255, 0, 0}, {0, 255, 0}, {0, 0, 255}};
  const uint32_t sentBefore = framesSent;
  const uint32_t failedBefore = framesFailed;
  LOG_INFO("led ring: boot animation (red, green, blue laps, white flash) at %u%% level",
           (unsigned)lroundf(kTestLevel * brightnessPct));
  for (const Rgb& lap : kLaps) {
    for (uint8_t i = 0; i < kCount; ++i) {
      clear();
      setPixel(i, lap.r, lap.g, lap.b, kTestLevel);
      show();
      delay(kBootStepMs);
    }
  }
  setAll(255, 255, 255, kTestLevel);
  show();
  delay(kBootWhiteMs);
  clear();
  show();
  LOG_INFO("led ring: boot animation done, %lu frames sent, %lu failed",
           (unsigned long)(framesSent - sentBefore), (unsigned long)(framesFailed - failedBefore));
}

void stats(uint32_t& sent, uint32_t& failed) {
  sent = framesSent;
  failed = framesFailed;
}

void color(uint8_t& r, uint8_t& g, uint8_t& b) {
  r = pixels[0].r;
  g = pixels[0].g;
  b = pixels[0].b;
}

void light(uint8_t index, float& r, float& g, float& b) {
  r = g = b = 0.0f;
  if (index >= kCount) return;
  const Pixel& p = pixels[index];
  auto ch = [&](uint8_t v) {
    const float x = ((float)gammaTable[v] / 255.0f) * p.scale / kUnit + (float)p.add / kUnit;
    return x < 0.0f ? 0.0f : (x > 1.0f ? 1.0f : x);
  };
  r = ch(p.r);
  g = ch(p.g);
  b = ch(p.b);
}

}  // namespace LedRing
