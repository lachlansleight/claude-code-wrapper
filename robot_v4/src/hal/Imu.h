#pragma once

#include <Arduino.h>

/**
 * @file Imu.h
 * @brief QMI8658 6-axis accelerometer + gyroscope.
 *
 * Polled over the main I2C bus; nothing runs in the background. Nothing
 * in the firmware uses this yet. It is here so that motion features (a tap
 * on the head, being picked up) have a tested starting point.
 *
 * Axes are the chip's own; the X/Y/Z arrows are printed on the back of
 * the PCB next to the chip. Check the signs on the real board (`/imu` on
 * the serial console) before building anything on them.
 *
 * Needs Board::begin() first.
 */
namespace Imu {

struct Sample {
  float ax, ay, az;  ///< Acceleration in g.
  float gx, gy, gz;  ///< Angular rate in degrees per second.
  float tempC;       ///< Die temperature in °C.
};

/**
 * Check the chip answers and configure it: accelerometer ±4 g, gyroscope
 * ±512 °/s, both sampled at about 125 Hz with the low-pass filters at
 * their widest setting. Returns false if the chip is not found or does
 * not take the configuration.
 */
bool begin();

/// True once begin() has found the chip.
bool ready();

/// Read one sample. Returns false (and leaves @p out alone) if the read fails.
bool read(Sample& out);

/// Put the sensor in its low-power state (begin() wakes it again).
void sleep();

}  // namespace Imu
