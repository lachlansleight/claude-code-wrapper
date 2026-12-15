#pragma once

#include <stdint.h>

#include "FacePrimitives.h"
#include "SceneTypes.h"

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
 * defaults.
 *
 * When the verb changes the ring dissolves instead of blending the fields:
 * see `ledRingBlendTick`. Mirrored by the Face Editor in
 * `bridge-server/dashboard/src/face-engine/ledRing.ts` and `ledRingBlend.ts`.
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

/**
 * The ring across a verb change.
 *
 * The rest of the face cross-fades its fields when the verb changes
 * (`sampleEffectiveVerb`). That is wrong for the ring: a spotlight position
 * that has turned to 1.7 would be carried back to 0 in half a second, a fast
 * spin nobody asked for. So the ring does not read the effective row's
 * `led_*` fields. It keeps every verb that is still fading as a layer, each
 * playing its own timeline on its own clock, works out each layer's lights,
 * and blends the lights: the old spotlight keeps turning as it dims while
 * the new one brightens where it is.
 *
 * A layer's weight ramps over `kVerbTransitionDurMs`, like the face's
 * cross-fade. A verb that arrives during a fade starts another: the layers
 * already there keep the shares they had and fade out together. No verb (an
 * emotion alone) is a layer too, lit as the emotion's row says.
 */

/// Forget every layer. Call when the face starts (`setup`, `sultana_core_init`).
void ledRingBlendReset();

/**
 * Once per loop, after `tickEffectiveParams`, with the same expression, time
 * and clock it was given.
 *
 * @param emotion the emotion's row under the verbs (`smoothedEmotionParams()`).
 */
void ledRingBlendTick(Expression expression, uint32_t nowMs, uint32_t timeInVerbMs,
                      const FaceParams& emotion);

/// Light for each LED as of the last `ledRingBlendTick`; arguments as `ledRingLights`.
void ledRingBlendedLights(float frontTurns, bool clockwise, LedLight* out, uint8_t count);

/// How many verbs the ring is showing at once (1 when no fade is running).
uint8_t ledRingBlendLayerCount();

}  // namespace Face
