#pragma once

#include <stdint.h>

#include "FacePrimitives.h"

/**
 * @file LedSpotlight.h
 * @brief How the four `led_*` face fields light the LED ring on the base.
 *
 * Each LED channel is the mood-ring colour times `led_brightness`, plus
 * `led_spot_brightness` where the spotlight is, clamped to 0..1: adding 0.5
 * to (0.9, 0.3, 0.6) gives (1.0, 0.8, 1.0). A negative spotlight brightness
 * darkens instead. The spotlight is `led_spot_size` of the ring wide (0.125
 * is one LED, 1 the whole ring, 0 none), centred on `led_spot_pos`. Positions
 * are in turns clockwise from the front of the robot, seen from above, and
 * wrap: 1.25 is the same place as 0.25. An LED the spotlight's edge only
 * partly covers gets that fraction of the addition, so the spot moves and
 * grows smoothly instead of in whole LEDs.
 *
 * All of this is in the LED's own (linear) values, after the colour is
 * gamma-corrected. The fields are int16 in thousandths (`kLedFieldScale`),
 * keyframed in the face editor's verb timelines; every emotion row holds the
 * defaults. Mirrored by the Face Editor in
 * `bridge-server/dashboard/src/face-engine/ledRing.ts`.
 */
namespace Face {

/// Stored value per unit for the `led_*` fields (300 = 0.3).
constexpr float kLedFieldScale = 1000.0f;

/// How one LED is lit: channel = clamp(colour * scale + add, 0, 1).
struct LedLight {
  float scale;  ///< led_brightness, 0..1.
  float add;    ///< Spotlight addition, -1..1 (0 outside the spotlight).
};

/**
 * Light for each of @p count LEDs. LED i sits i/count of a turn from LED 0
 * in the direction the LEDs are numbered.
 *
 * @param frontTurns where the front of the robot is, in turns from LED 0 in
 *                   numbering direction (`Board::kLedRingFrontTurns`).
 * @param clockwise  true if the LEDs are numbered clockwise seen from above.
 */
void ledRingLights(const FaceParams& p, float frontTurns, bool clockwise, LedLight* out,
                   uint8_t count);

}  // namespace Face
