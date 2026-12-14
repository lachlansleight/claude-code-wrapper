#pragma once

#include <Arduino.h>

namespace Face {

struct ParamI16 {
  int16_t value{0};
  uint8_t strength{0};  // 0 = abstain for blend weighting; 100 = full insistence.
};

/// Canonical field order for verb keyframe overrides.
enum class FieldIndex : uint8_t {
  EyeDy = 0,
  EyeRx,
  EyeOpenAmt,
  EyeArcAmt,
  EyeThick,
  EyeWaveAmp,
  EyeWaveFreq,
  EyeWaveSpeed,
  PupilDx,
  PupilDy,
  PupilR,
  MouthDy,
  MouthRx,
  MouthOpenAmt,
  MouthArcAmt,
  MouthThick,
  MouthWaveAmp,
  MouthWaveFreq,
  MouthWaveSpeed,
  FaceRot,
  FaceY,
  RingR,
  RingG,
  RingB,
  ArmMinDeg,
  ArmMaxDeg,
  ArmPeriodMs,
  ArmIntervalMs,
  LedBrightness,
  LedSpotBrightness,
  LedSpotSize,
  LedSpotPos,
  Count
};

struct FaceParams {
  ParamI16 eye_dy;
  ParamI16 eye_rx;
  ParamI16 eye_open_amt;
  ParamI16 eye_arc_amt;
  ParamI16 eye_thick;
  ParamI16 eye_wave_amp;
  ParamI16 eye_wave_freq;
  ParamI16 eye_wave_speed;
  ParamI16 pupil_dx;
  ParamI16 pupil_dy;
  ParamI16 pupil_r;
  ParamI16 mouth_dy;
  ParamI16 mouth_rx;
  ParamI16 mouth_open_amt;
  ParamI16 mouth_arc_amt;
  ParamI16 mouth_thick;
  ParamI16 mouth_wave_amp;
  ParamI16 mouth_wave_freq;
  ParamI16 mouth_wave_speed;
  ParamI16 face_rot;
  ParamI16 face_y;
  ParamI16 ring_r;
  ParamI16 ring_g;
  ParamI16 ring_b;
  ParamI16 arm_min_deg;
  ParamI16 arm_max_deg;
  ParamI16 arm_period_ms;
  ParamI16 arm_interval_ms;
  // LED ring on the base, in thousandths (300 = 0.3); see LedSpotlight.h in
  // sultana-bot-v4. sultana-bot-v3 has no LED ring and ignores them.
  ParamI16 led_brightness;       ///< Every LED: mood-ring colour times this.
  ParamI16 led_spot_brightness;  ///< Added to each channel inside the spotlight (0 = none).
  ParamI16 led_spot_size;        ///< Spotlight width as a fraction of the ring.
  ParamI16 led_spot_pos;         ///< Spotlight centre in turns clockwise from the front; wraps.
};

/// The least and greatest value a field may hold.
struct FieldRange {
  int16_t min;
  int16_t max;
};

/**
 * What each field may hold, in `FieldIndex` order. A preset with a value
 * outside its field's range is refused when it is loaded
 * (`PresetBlob.cpp`), so the renderer and the arm can rely on these and need
 * not guard against, say, a ring colour of -200 or a radius of 30000.
 *
 * Lengths and positions are in design units, on the 240-unit screen. The
 * face editor's sliders stay inside these ranges, and the bridge checks a
 * preset against the same table (`bridge-server/src/presets/fields.ts`).
 */
inline constexpr FieldRange kFieldRanges[(size_t)FieldIndex::Count] = {
    {-240, 240},      // eye_dy
    {0, 240},         // eye_rx
    {0, 240},         // eye_open_amt
    {-240, 240},      // eye_arc_amt
    {0, 240},         // eye_thick
    {0, 240},         // eye_wave_amp
    {0, 1000},        // eye_wave_freq
    {-10000, 10000},  // eye_wave_speed
    {-240, 240},      // pupil_dx
    {-240, 240},      // pupil_dy
    {0, 240},         // pupil_r
    {-240, 240},      // mouth_dy
    {0, 240},         // mouth_rx
    {0, 240},         // mouth_open_amt
    {-240, 240},      // mouth_arc_amt
    {0, 240},         // mouth_thick
    {0, 240},         // mouth_wave_amp
    {0, 1000},        // mouth_wave_freq
    {-10000, 10000},  // mouth_wave_speed
    {-180, 180},      // face_rot
    {-240, 240},      // face_y
    {0, 255},         // ring_r
    {0, 255},         // ring_g
    {0, 255},         // ring_b
    {-90, 90},        // arm_min_deg
    {-90, 90},        // arm_max_deg
    {0, 32767},       // arm_period_ms
    {0, 32767},       // arm_interval_ms
    {0, 1000},        // led_brightness
    {-1000, 1000},    // led_spot_brightness
    {0, 1000},        // led_spot_size
    {-4000, 4000},    // led_spot_pos
};

/// True if @p value is one field @p i may hold.
inline bool fieldValueInRange(uint8_t i, int16_t value) {
  return i < (uint8_t)FieldIndex::Count && value >= kFieldRanges[i].min &&
         value <= kFieldRanges[i].max;
}

}  // namespace Face
