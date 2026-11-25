#include "Touch.h"

#include <Wire.h>

#include "../core/DebugLog.h"
#include "../core/ScreenGeometry.h"
#include "Board.h"
#include "IoExpander.h"

namespace Touch {

namespace {

constexpr uint8_t kRegGesture = 0x01;   // gesture, finger count, X hi/lo, Y hi/lo follow
constexpr uint8_t kRegChipId = 0xA7;
constexpr uint8_t kRegDisableAutoSleep = 0xFE;

// The interrupt line is a hint, not the only trigger: the state is also
// polled at this interval, so touch works whatever interrupt mode the
// controller powers up in.
constexpr uint32_t kPollIntervalMs = 15;

bool found = false;
volatile bool irqPending = false;
Sample last = {false, 0, 0, Gesture::None};
uint32_t lastPollMs = 0;

void ARDUINO_ISR_ATTR onTouchIrq() { irqPending = true; }

bool writeReg(uint8_t reg, uint8_t value) {
  Wire1.beginTransmission(Board::kAddrTouch);
  Wire1.write(reg);
  Wire1.write(value);
  return Wire1.endTransmission() == 0;
}

// Turn a swipe reported in the panel's own orientation into the direction
// it has on the rotated screen.
Gesture rotated180(Gesture g) {
  switch (g) {
    case Gesture::SwipeUp: return Gesture::SwipeDown;
    case Gesture::SwipeDown: return Gesture::SwipeUp;
    case Gesture::SwipeLeft: return Gesture::SwipeRight;
    case Gesture::SwipeRight: return Gesture::SwipeLeft;
    default: return g;
  }
}

bool readRegs(uint8_t reg, uint8_t* out, uint8_t len) {
  Wire1.beginTransmission(Board::kAddrTouch);
  Wire1.write(reg);
  if (Wire1.endTransmission(false) != 0) return false;
  if (Wire1.requestFrom(Board::kAddrTouch, len) != len) return false;
  for (uint8_t i = 0; i < len; ++i) out[i] = (uint8_t)Wire1.read();
  return true;
}

}  // namespace

bool begin() {
  IoExpander::pulseResetLow(Board::kExioTouchReset, 10, 50);

  uint8_t id = 0;
  found = readRegs(kRegChipId, &id, 1);
  if (!found) {
    LOG_ERR("touch: no answer at 0x%02X", Board::kAddrTouch);
    return false;
  }
  // Left alone, the controller sleeps after a few idle seconds and then
  // stops answering I2C until the next touch.
  writeReg(kRegDisableAutoSleep, 0x01);

  pinMode(Board::kTouchInt, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(Board::kTouchInt), onTouchIrq, FALLING);
  LOG_INFO("touch: ready (chip id 0x%02X)", id);
  return true;
}

bool ready() { return found; }

bool read(Sample& out) {
  bool changed = false;
  if (found) {
    const uint32_t now = millis();
    if (irqPending || now - lastPollMs >= kPollIntervalMs) {
      irqPending = false;
      lastPollMs = now;
      uint8_t raw[6];
      if (readRegs(kRegGesture, raw, sizeof(raw))) {
        const Sample before = last;
        last.gesture = (Gesture)raw[0];
        last.touched = raw[1] > 0;
        if (last.touched) {
          last.x = (int16_t)(((raw[2] & 0x0F) << 8) | raw[3]);
          last.y = (int16_t)(((raw[4] & 0x0F) << 8) | raw[5]);
        }
        if (Board::kScreenRotated180) {
          // Match the display (see Board.h): flip both axes and the swipes.
          last.gesture = rotated180(last.gesture);
          if (last.touched) {
            last.x = (int16_t)constrain(Screen::kWidth - 1 - last.x, 0, Screen::kWidth - 1);
            last.y = (int16_t)constrain(Screen::kHeight - 1 - last.y, 0, Screen::kHeight - 1);
          }
        }
        changed = last.touched != before.touched || last.x != before.x ||
                    last.y != before.y || last.gesture != before.gesture;
      }
    }
  }
  out = last;
  return changed;
}

int16_t toDesign(int16_t devicePx) { return (int16_t)lroundf((float)devicePx / Screen::kScale); }

}  // namespace Touch
