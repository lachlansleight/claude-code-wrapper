#pragma once

#include <Arduino.h>

/**
 * @file LedRing.h
 * @brief Ring of eight WS2812B RGB LEDs on the robot's base.
 *
 * Colours are given the way the display takes them (sRGB, 0..255 per
 * channel), each with a level (0..1). Before they reach the LEDs they are
 * gamma-corrected, so a dim colour on screen is a dim colour on the ring,
 * then scaled by the level and by the master brightness. The face data sets
 * the levels (`Face::ledRingLevels`; 0.3 by default, because eight LEDs at
 * full white are far too bright for a desk and draw about half an amp). The
 * master brightness is a cap on top, 100% unless lowered over serial.
 *
 * Nothing is sent until show(). show() is fine to call every loop: it only
 * sends when an LED has changed, or once a second otherwise, so a ring that
 * missed a frame (powered up late, a glitch on the wire) recovers by itself.
 */
namespace LedRing {

/// Claim the data pin and turn every LED off. Returns false on failure.
bool begin();

/// True once begin() has succeeded.
bool ready();

/// Level for the boot check and the serial LED tests: the face data's default.
constexpr float kTestLevel = 0.3f;

/// Master brightness, 0..100 (default 100). Takes effect on the next show().
void setBrightness(uint8_t pct);
uint8_t brightness();

/// Set every LED to the same colour and level (0..1, applied after gamma).
void setAll(uint8_t r, uint8_t g, uint8_t b, float level = 1.0f);

/// Set one LED (0..count-1). Out-of-range indices are ignored.
void setPixel(uint8_t index, uint8_t r, uint8_t g, uint8_t b, float level = 1.0f);

/// Turn every LED off (still needs show()).
void clear();

/// Send the colours to the ring if anything changed, or if a second has
/// passed since the last frame.
void show();

/**
 * Boot check, about 1.5 s, blocking: one lit LED runs round the ring in
 * red, then green, then blue, then the whole ring flashes white and goes
 * off. Each LED lighting in turn shows the data chain is intact, the three
 * laps show the colour order, and the white flash shows the supply holds
 * up. Logs how many frames were sent and how many the driver refused.
 */
void bootAnimation();

/// Frames sent since begin(), and frames the RMT driver refused to send.
void stats(uint32_t& sent, uint32_t& failed);

/// The colour last given to LED 0, before gamma, level and brightness.
void color(uint8_t& r, uint8_t& g, uint8_t& b);

/// The level last given to LED @p index (0..1), or 0 if out of range.
float level(uint8_t index);

}  // namespace LedRing
