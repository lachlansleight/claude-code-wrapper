#pragma once

#include <Arduino.h>

/**
 * @file Touch.h
 * @brief CST816 capacitive touch controller (single point).
 *
 * The controller sits on its own I2C bus (`Wire1`). read() asks it for
 * its state at most every 15 ms, or straight away when the controller
 * has signalled a new report on its interrupt line, so it is cheap to
 * call every loop.
 *
 * The gesture codes are the CST816S datasheet's. Which of them this
 * board's controller actually reports has not been checked.
 *
 * Coordinates are device pixels, origin top-left of the picture as it is
 * displayed, 0..359: when `Board::kScreenRotated180` is set they and the
 * swipe directions are turned to match the display. Use
 * `toDesign()` to get the 240-unit design space the face is laid out in.
 *
 * Needs Board::begin() first (I2C buses, and the reset line is on the IO
 * expander).
 */
namespace Touch {

/// Gesture codes reported by the controller's own recogniser.
enum class Gesture : uint8_t {
  None = 0x00,
  SwipeUp = 0x01,
  SwipeDown = 0x02,
  SwipeLeft = 0x03,
  SwipeRight = 0x04,
  Tap = 0x05,
  DoubleTap = 0x0B,
  LongPress = 0x0C,
};

struct Sample {
  bool touched;      ///< A finger is on the screen.
  int16_t x;         ///< Device px. Holds the last position after release.
  int16_t y;         ///< Device px.
  Gesture gesture;   ///< Gesture reported with this sample, usually on release.
};

/// Reset the controller and check it answers. Returns false if it does not.
bool begin();

/// True once begin() has found the controller.
bool ready();

/**
 * Fetch the current touch state into @p out. Returns true if it differs
 * from the state the previous call returned (touch down, move, release
 * or a new gesture).
 */
bool read(Sample& out);

/// Convert a device-pixel coordinate to design units (0..239).
int16_t toDesign(int16_t devicePx);

}  // namespace Touch
