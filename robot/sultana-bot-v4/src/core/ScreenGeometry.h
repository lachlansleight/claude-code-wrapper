#pragma once

#include <stdint.h>

/**
 * @file ScreenGeometry.h
 * @brief Panel size and the design-space → device-pixel scale.
 *
 * The face was designed on a 240×240 round panel, and everything that
 * describes it still uses those units: `FaceParams`, `BuiltinPreset.generated.h`
 * (the face editor's output), gaze and bob amplitudes, verb keyframes.
 * That 240-unit space is the **design space**.
 *
 * The panel is 360×360, so renderers multiply by `kScale` (1.5) at the
 * point where they draw. Nothing upstream of the renderers knows the panel
 * size, which keeps the face editor and the emotion/verb data independent
 * of the hardware.
 *
 * Use `px()` for lengths and positions, and `pxSpan()` for the size of a
 * rectangle so that adjacent design-space rectangles tile without gaps.
 */
namespace Screen {

/// Panel width in device pixels.
static constexpr int16_t kWidth = 360;
/// Panel height in device pixels.
static constexpr int16_t kHeight = 360;

/// Side of the square design space the face data is authored in.
static constexpr int16_t kDesignSize = 240;

/// Device pixels per design unit.
static constexpr float kScale = (float)kWidth / (float)kDesignSize;

/// Convert a design-space length or coordinate to device pixels (rounded).
constexpr int16_t px(float design) {
  return (int16_t)(design * kScale + (design >= 0.0f ? 0.5f : -0.5f));
}

/// Device-pixel size of the design-space span [start, start + size).
constexpr int16_t pxSpan(float start, float size) { return (int16_t)(px(start + size) - px(start)); }

}  // namespace Screen
