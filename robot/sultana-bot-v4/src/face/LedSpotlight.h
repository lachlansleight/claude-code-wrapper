#pragma once

#include <stdint.h>

#include "FacePrimitives.h"

/**
 * @file LedSpotlight.h
 * @brief How the four `led_*` face fields light the LED ring on the base.
 *
 * Every LED shows the mood-ring colour scaled by `led_brightness`. A
 * spotlight `led_spot_size` of the ring wide (0.125 is one LED, 1 the whole
 * ring, 0 none), centred on `led_spot_pos`, is scaled again by
 * `led_spot_brightness` (1 = no different from the rest). Positions are in
 * turns clockwise from the front of the robot, seen from above, and wrap:
 * 1.25 is the same place as 0.25. An LED the spotlight's edge only partly
 * covers gets that fraction of the spotlight, so the spot moves and grows
 * smoothly instead of in whole LEDs.
 *
 * The fields are int16 in thousandths (`kLedFieldScale`), keyframed in the
 * face editor's verb timelines; every emotion row holds the defaults.
 * Mirrored by the face editor in `face-engine/ledRing.ts`.
 */
namespace Face {

/// Stored value per unit for the `led_*` fields (300 = 0.3).
constexpr float kLedFieldScale = 1000.0f;

/**
 * Light level 0..1 of each of @p count LEDs, in linear light (apply it after
 * gamma correction). LED i sits i/count of a turn from LED 0 in the
 * direction the LEDs are numbered.
 *
 * @param frontTurns where the front of the robot is, in turns from LED 0 in
 *                   numbering direction (`Board::kLedRingFrontTurns`).
 * @param clockwise  true if the LEDs are numbered clockwise seen from above.
 */
void ledRingLevels(const FaceParams& p, float frontTurns, bool clockwise, float* out,
                   uint8_t count);

}  // namespace Face
