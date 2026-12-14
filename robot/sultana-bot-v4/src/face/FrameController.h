#pragma once

#include <Arduino.h>

#include "SceneTypes.h"

/**
 * @file FrameController.h
 * @brief Per-frame face-rendering orchestrator: tweening, blinks, gaze, body bob.
 *
 * FrameController is the glue between the active preset's `baseTargets`
 * geometry table (one FaceParams per Expression) and the actual
 * rendered scene. It owns all the *animation* state — the systems
 * below it are stateless renderers, the system above it
 * (`SceneContextFill`) just snapshots the world.
 *
 * Per-frame responsibilities, in order:
 *  - Detect Expression changes and start a 250 ms eased tween from
 *    the current pose to the new target.
 *  - Maintain the blink schedule (close 80 ms, open 130 ms; period
 *    randomised per expression).
 *  - Compute a body-bob offset for body-bobbing expressions, in
 *    lockstep with `MotionBehaviors::periodMsForContext(ctx)` (or
 *    `periodMsFor` for verbs) so the face syncs with the arm.
 *  - Add a per-expression gaze offset when **not** on a verb timeline
 *    (idle micro-glances at rest; small repeating motion otherwise).
 *    Verbs use gaze 0; geometry motion comes from the verb's timeline.
 *  - Smooth the mood-ring colour (200 ms τ low-pass toward tweened
 *    `FaceParams::ring_*`) and the read/write stream-effect alphas (100 ms τ).
 *  - Detect Settings::settingsVersion() changes and refresh tween targets
 *    (geometry + ring literals from the preset / emotion blend).
 *  - Finally call Scene::renderScene or TextScene::renderTextScene
 *    and Display::pushFrame.
 *
 * The tick cadence runs at ~30 Hz (33 ms) by default, dropping to
 * ~60 Hz (16 ms) while a stream effect is fading or a stream-effect
 * verb is active, to keep the scrolling smooth.
 */
namespace Face {

/**
 * Initialise tween state, seed the RNG from `esp_random`, snap the
 * mood ring to the first expression's row, and cache the current
 * Settings::settingsVersion(). Call once in setup() after
 * Settings::begin() and Display::begin().
 */
void begin();

/**
 * Render at most one frame. Cheap to call every loop — the tick
 * itself is internally throttled to the per-frame interval. No-op if
 * Display::ready() is false. Background and foreground come from the
 * active preset, through the SceneContext.
 */
void tick(const SceneContext& ctx);

/**
 * Force the next tick to fire immediately by resetting the
 * throttle. Used after a state-changing operation (e.g. mode toggle)
 * to make the change visible without waiting for the next interval.
 */
void invalidate();

/**
 * The mood-ring colour as last drawn (smoothed, RGB888). Black when the
 * ring is not showing. The LED ring on the base mirrors this.
 */
void moodRingColor(uint8_t& r, uint8_t& g, uint8_t& b);

/**
 * Read-only access to the active preset's per-Expression rows (`baseTargets`).
 * Indexed by `Expression`; emotion rows are what EmotionBlend blends
 * across the preset's triangulation.
 */
const FaceParams& baseTargetFor(Expression e);

/**
 * True if a face showing @p e in the situation @p trigger breathes: no verb
 * timeline is driving it, its expression is one that breathes
 * (`FaceConfig::kExpressionBreathes`), and the robot is not asleep.
 */
bool faceBreathes(Expression e, VerbSystem::Trigger trigger);

}  // namespace Face
