#pragma once

#include <Arduino.h>

/**
 * @file LedRing.h
 * @brief Ring of eight WS2812B RGB LEDs on the robot's base.
 *
 * Colours are given the way the display takes them (sRGB, 0..255 per
 * channel), each with a scale and an add. Before they reach the LEDs they
 * are gamma-corrected, so a dim colour on screen is a dim colour on the
 * ring; then each channel becomes clamp(channel * scale + add, 0, 1), and is
 * scaled by the master brightness. The face data sets scale and add
 * (`Face::ledRingLights`; scale 0.3 by default, because eight LEDs at full
 * white are far too bright for a desk and draw about half an amp). The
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

/// Set every LED to the same colour, scale (0..1) and add (-1..1), both
/// applied after gamma.
void setAll(uint8_t r, uint8_t g, uint8_t b, float scale = 1.0f, float add = 0.0f);

/// Set one LED (0..count-1). Out-of-range indices are ignored.
void setPixel(uint8_t index, uint8_t r, uint8_t g, uint8_t b, float scale = 1.0f,
              float add = 0.0f);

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

/// The colour last given to LED 0, before gamma, scale, add and brightness.
void color(uint8_t& r, uint8_t& g, uint8_t& b);

/// What LED @p index emits per channel, 0..1 in linear light: the colour
/// after gamma, scale and add, before the master brightness. Zero if out of
/// range.
void light(uint8_t index, float& r, float& g, float& b);

}  // namespace LedRing
