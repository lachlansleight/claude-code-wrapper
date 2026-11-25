#include "IoExpander.h"

#include <Wire.h>

#include "../core/DebugLog.h"
#include "Board.h"

namespace IoExpander {

namespace {

constexpr uint8_t kRegInput = 0x00;
constexpr uint8_t kRegOutput = 0x01;
constexpr uint8_t kRegConfig = 0x03;  // 1 = input, 0 = output

constexpr uint8_t kOutputMask = (uint8_t)((1u << Board::kExioTouchReset) |
                                          (1u << Board::kExioLcdReset) |
                                          (1u << Board::kExioSdCs));

bool found = false;
uint8_t outputs = 0xFF;  // shadow of the output register

bool writeReg(uint8_t reg, uint8_t value) {
  Wire.beginTransmission(Board::kAddrIoExpander);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission() == 0;
}

bool readReg(uint8_t reg, uint8_t& value) {
  Wire.beginTransmission(Board::kAddrIoExpander);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(Board::kAddrIoExpander, (uint8_t)1) != 1) return false;
  value = (uint8_t)Wire.read();
  return true;
}

}  // namespace

bool begin() {
  // Load the output latch before switching pins to outputs, so the reset
  // lines never glitch low.
  outputs = 0xFF;
  found = writeReg(kRegOutput, outputs) && writeReg(kRegConfig, (uint8_t)~kOutputMask);
  if (!found) {
    LOG_ERR("io expander not found at 0x%02X", Board::kAddrIoExpander);
  }
  return found;
}

bool ready() { return found; }

void write(uint8_t bit, bool high) {
  if (!found || bit > 7 || !(kOutputMask & (1u << bit))) return;
  if (high) {
    outputs |= (uint8_t)(1u << bit);
  } else {
    outputs &= (uint8_t)~(1u << bit);
  }
  writeReg(kRegOutput, outputs);
}

bool read(uint8_t bit) {
  uint8_t value = 0;
  if (!found || bit > 7 || !readReg(kRegInput, value)) return false;
  return (value >> bit) & 1u;
}

void pulseResetLow(uint8_t bit, uint16_t lowMs, uint16_t settleMs) {
  write(bit, false);
  delay(lowMs);
  write(bit, true);
  delay(settleMs);
}

}  // namespace IoExpander
