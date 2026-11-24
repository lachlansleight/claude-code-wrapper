#include "Imu.h"

#include <Wire.h>

#include "../core/DebugLog.h"
#include "Board.h"

namespace Imu {

namespace {

constexpr uint8_t kRegWhoAmI = 0x00;
constexpr uint8_t kRegCtrl1 = 0x02;   // interface: address auto-increment, oscillator
constexpr uint8_t kRegCtrl2 = 0x03;   // accelerometer range + output data rate
constexpr uint8_t kRegCtrl3 = 0x04;   // gyroscope range + output data rate
constexpr uint8_t kRegCtrl5 = 0x06;   // low-pass filters
constexpr uint8_t kRegCtrl7 = 0x08;   // sensor enables
constexpr uint8_t kRegTempL = 0x33;   // temp L/H, then AX..AZ, GX..GZ (little-endian)
constexpr uint8_t kRegReset = 0x60;

constexpr uint8_t kWhoAmI = 0x05;
constexpr uint8_t kResetCommand = 0xB0;
constexpr uint8_t kEnableAccelGyro = 0x03;

// Range and rate codes (CTRL2 / CTRL3: range in bits 6:4, rate in bits 3:0).
constexpr uint8_t kAccelRange4g = 0x1;
constexpr uint8_t kGyroRange512dps = 0x5;
constexpr uint8_t kOdr125Hz = 0x6;
constexpr float kAccelGPerLsb = 4.0f / 32768.0f;
constexpr float kGyroDpsPerLsb = 512.0f / 32768.0f;

bool found = false;

bool writeReg(uint8_t reg, uint8_t value) {
  Wire.beginTransmission(Board::kAddrImu);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission() == 0;
}

bool readRegs(uint8_t reg, uint8_t* out, uint8_t len) {
  Wire.beginTransmission(Board::kAddrImu);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(Board::kAddrImu, len) != len) return false;
  for (uint8_t i = 0; i < len; ++i) out[i] = (uint8_t)Wire.read();
  return true;
}

int16_t le16(const uint8_t* p) { return (int16_t)((uint16_t)p[0] | ((uint16_t)p[1] << 8)); }

}  // namespace

bool begin() {
  uint8_t id = 0;
  found = readRegs(kRegWhoAmI, &id, 1) && id == kWhoAmI;
  if (!found) {
    LOG_ERR("imu: not found at 0x%02X (who_am_i 0x%02X)", Board::kAddrImu, id);
    return false;
  }

  writeReg(kRegReset, kResetCommand);
  delay(50);

  bool ok = writeReg(kRegCtrl1, 0x40);  // auto-increment for block reads, oscillator on
  ok = ok && writeReg(kRegCtrl2, (uint8_t)((kAccelRange4g << 4) | kOdr125Hz));
  ok = ok && writeReg(kRegCtrl3, (uint8_t)((kGyroRange512dps << 4) | kOdr125Hz));
  ok = ok && writeReg(kRegCtrl5, 0x77);  // both low-pass filters on, 13% of the data rate
  ok = ok && writeReg(kRegCtrl7, kEnableAccelGyro);
  // Read one setting back: writes sent while the chip is still resetting
  // are acknowledged on the bus but lost.
  uint8_t enabled = 0;
  ok = ok && readRegs(kRegCtrl7, &enabled, 1) && enabled == kEnableAccelGyro;
  found = ok;
  if (ok) {
    LOG_INFO("imu: ready");
  } else {
    LOG_ERR("imu: configuration failed");
  }
  return ok;
}

bool ready() { return found; }

bool read(Sample& out) {
  if (!found) return false;
  uint8_t raw[14];
  if (!readRegs(kRegTempL, raw, sizeof(raw))) return false;
  out.tempC = (float)le16(&raw[0]) / 256.0f;
  out.ax = (float)le16(&raw[2]) * kAccelGPerLsb;
  out.ay = (float)le16(&raw[4]) * kAccelGPerLsb;
  out.az = (float)le16(&raw[6]) * kAccelGPerLsb;
  out.gx = (float)le16(&raw[8]) * kGyroDpsPerLsb;
  out.gy = (float)le16(&raw[10]) * kGyroDpsPerLsb;
  out.gz = (float)le16(&raw[12]) * kGyroDpsPerLsb;
  return true;
}

void sleep() {
  if (!found) return;
  writeReg(kRegCtrl7, 0x00);
}

}  // namespace Imu
