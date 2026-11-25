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

// Levels are kept in thousandths so an unchanged level compares equal.
constexpr uint16_t kLevelScale = 1000;

struct Rgb {
  uint8_t r, g, b;
};

struct Pixel {
  uint8_t r, g, b;
  uint16_t level;  ///< 0..kLevelScale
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

uint16_t toLevel(float level) {
  if (!(level > 0.0f)) return 0;  // also catches NaN
  if (level >= 1.0f) return kLevelScale;
  return (uint16_t)lroundf(level * (float)kLevelScale);
}

uint8_t toLed(uint8_t value, uint16_t level) {
  const uint32_t scale = (uint32_t)kLevelScale * 100;
  return (uint8_t)(((uint32_t)gammaTable[value] * level * brightnessPct + scale / 2) / scale);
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

void setPixel(uint8_t index, uint8_t r, uint8_t g, uint8_t b, float level) {
  if (index >= kCount) return;
  const uint16_t lv = toLevel(level);
  Pixel& p = pixels[index];
  if (p.r == r && p.g == g && p.b == b && p.level == lv) return;
  p = {r, g, b, lv};
  dirty = true;
}

void setAll(uint8_t r, uint8_t g, uint8_t b, float level) {
  for (uint8_t i = 0; i < kCount; ++i) setPixel(i, r, g, b, level);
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
    encodeByte(out, toLed(p.g, p.level));
    encodeByte(out + 8, toLed(p.r, p.level));
    encodeByte(out + 16, toLed(p.b, p.level));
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

float level(uint8_t index) {
  return index < kCount ? (float)pixels[index].level / (float)kLevelScale : 0.0f;
}

}  // namespace LedRing
