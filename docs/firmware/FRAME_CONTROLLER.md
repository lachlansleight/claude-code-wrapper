# FrameController — the per-frame face pipeline

Two modules own every piece of mutable face state:

- **`FrameEffective`** (`src/face/FrameEffective.{h,cpp}`) turns the
  emotion blend and the active verb into one effective `FaceParams` row,
  every loop. The arm reads the same row.
- **`FrameController`** (`src/face/FrameController.{h,cpp}`) adds the
  per-frame animation (breath, body bob, blink, gaze, mood-ring easing) and
  renders.

The renderers below them (`FaceRenderer`, `EffectsRenderer`,
`MoodRingRenderer`, `ActivityDots`, `TextScene`) are stateless: they get a
resolved `FaceParams` plus a `SceneRenderState` for the frame.

```cpp
namespace Face {
  // FrameEffective.h
  void tickEffectiveParams(const SceneContext& ctx, uint32_t now);
  const FaceParams& effectiveFaceParams();
  void invalidateEffectiveParams();

  // FrameController.h
  void begin();                          // seed RNG, reset state
  void tick(const SceneContext& ctx);    // render at most one frame
  void invalidate();                     // force the next tick to render
  const FaceParams& baseTargetFor(Expression e);   // a row of the active preset
  bool faceBreathes(Expression e, VerbSystem::Trigger trigger);
}
```

Both are called from `loop()` in the `.ino`: `tickEffectiveParams` right
after `SceneContextFill::fill`, then `MotionBehaviors::tick` and
`Motion::tick`, then `Face::tick`.

## `tickEffectiveParams`: the effective row

Runs every loop, unthrottled:

1. **Emotion smoothing.** Ease every field of the smoothed emotion row
   toward `ctx.base_face_params` (the triangulated blend at the raw emotion
   point) with τ = 250 ms (the preset's
   `frameAnim.emotion_geometry_smooth_tau_ms`).
   Values ease; strengths are copied straight from the target.
2. **Verb timeline sampling.** `sampleEffectiveVerb(expr, now,
   ctx.verb_time_in_current_ms, …)` runs every loop, whether or not the
   expression is a verb, so a verb can fade out after it clears. It
   cross-fades over 500 ms when the verb changes; see
   [`VERB_SYSTEM.md`](VERB_SYSTEM.md#verb-cross-fade).
3. **Combine.** `combineEmotionVerbFace()` merges the two, field by field,
   for all 32 fields:
   - No verb value for the field, or verb strength 0: the emotion wins.
   - Emotion strength 0: the verb wins (so the verb isn't dragged toward
     the emotion's zero).
   - Otherwise `lerp(emotion, verb, factor)`, where the verb strength is
     the lerp `t` and the emotion strength shapes the curve: 50 is linear,
     below 50 eases out (`1 − (1 − t)^p`, the verb takes over easily),
     above 50 eases in (`t^p`, the emotion holds on). `p` runs from 1 at
     50 to 5 at 0 or 100.
   - The output strength is the larger of the two.

   This is how the built-in preset's `thinking` verb can take over the
   mouth while the eyes keep the underlying emotion's shape.

The result is `effectiveFaceParams()`. `MotionBehaviors` reads its `arm_*`
fields; `Face::tick` starts each frame from a copy of it.

## `Face::tick`, step by step

1. **Guards.** Return if the display isn't ready or the expression is out
   of range.
2. **Settings change.** If `ctx.settings_version` moved (a display-mode or
   motors change), re-seed the mood ring from `ctx.base_face_params` and reset the
   emotion-smoothing clock (`invalidateEffectiveParams`).
3. **Throttle.** Render every 33 ms (~30 Hz), or every 16 ms (~60 Hz) while
   the trigger (`ctx.effective_trigger`) is Reading or Writing or either
   stream effect is still fading, so the scrolling stays smooth. Otherwise
   return.
4. **Expression change.** When `ctx.effective_expression` differs from the
   last rendered one:
   - When it returns to the resting emotion's expression from another
     emotion's, capture the per-turn read/write counts so the activity
     dots fade out over 280 ms. (The emotion snap always reports the
     resting emotion today, so this change doesn't occur in practice.)
   - Drop any blink in progress and schedule the next from the new row.
   - Reset the idle glance.
5. **Idle row.** Emotion expressions use `EmotionBlend::blendedIdleAnim`
   at the raw point; verbs use their own row of the preset's `idleAnim`.
6. **Stream alphas.** Ease the read and write effect alphas toward 1 while
   the trigger is Reading / Writing, else toward 0
   (τ = 100 ms, `frameAnim.effects_fade_ms`). The streams follow the
   situation, whichever verb the preset plays for it.
7. **Mood ring.** Ease the ring colour toward the effective `ring_r/g/b`
   with τ = 200 ms, so colour changes cross-fade.
8. **Breath.** A 4 s sine adds up to 1.5 px to `eye_dy` and half that to
   `mouth_dy`, when `faceBreathes()` says so. It is skipped for any
   expression with a verb timeline (every verb in the built-in preset),
   for an expression whose flags lack `kExpressionBreathes` (Joyful and
   Gleeful in the built-in), and while the Asleep trigger is active.
9. **Body bob.** Added to `face_y`; see below.
10. **Blink.** Each idle row gives a random period (min–max; 0/0 means no
    blinking), a close time (80 ms default) and an open time (130 ms
    default). The blink amount ramps 0 → 1 → 0 and goes to `drawFace`.
11. **Gaze.** Only for expressions without a verb timeline, so only
    emotions: the row's `gaze_style` picks IdleRandom (random glances
    within `gaze_rand_span_*`, re-rolled every `gaze_reroll_*` ms), Orbit,
    ScanX or Off. With a verb up, the live gaze is (0, 0) and the eyes move
    only through the timeline. The offset is cross-faded from the value at
    the last expression change using `verbTransitionT(now)`, so it never
    snaps.
12. **Wave phases.** Integrate the eye and mouth wave phases from the
    resolved `*_wave_speed` (degrees per second).
13. **Render.** `renderScene()` in face mode, `renderTextScene()` in text
    or debug mode, then `Display::pushFrame()`.

Breath, bob and gaze stay out of the emotion/verb combine: breath and bob
are small additions to the frame's copy of the row, and gaze goes to
`drawFace` as a separate offset.

```
effective ← combine(smooth(base_face_params), verb sample)   tickEffectiveParams
p ← copy of effective                                         Face::tick
p.eye_dy, p.mouth_dy += breath (when allowed)
p.face_y += bodyBobFor(idle, p)
blinkAmt ← currentBlinkAmount()
gdx, gdy ← gazeFor() for emotions, (0, 0) for verbs, cross-faded
drawFace(sprite, p, blinkAmt, gdx, gdy, …)
```

### Integrated phases

Periodic values whose rate can change mid-flight keep their own phase
integrator (`phase += 2π · dt / period`) instead of computing
`(now % period) / period`. The idle row's periods are themselves blended
as the emotion point drifts, and re-deriving phase from a moving period
jumps. The gaze Orbit/ScanX phase and the eye and mouth wave phases work
this way, as does the arm's sweep in `Motion`.

## Body bob

Body bob moves the face with the arm's position, not with a separate
clock.

- **Amplitude** comes from the idle row's `bob_amplitude_px`. The sentinel
  `kBobAmpFollowEmotionArm` (0x8000), used by every emotion row, means
  "use `frameAnim.emotion_bob_amp_follow_arm`" (3 px).
- **Position** is `Motion::currentOffsetDeg()` mapped across the effective
  `arm_min_deg` … `arm_max_deg` (widened to at least 6° if narrower):
  `u = clamp((offset − min) / (max − min), 0, 1)`, bob
  `= amplitude × (2u − 1)`. When min equals max the arm isn't sweeping,
  and `u` comes from the arm layer's own arch phase instead
  (`Motion::emotionArmOscSinU()`).

Changing `arm_period_ms` changes how fast the arm, and so the bob, moves.
With the arm off (the `motors_disabled` setting, or a v3 built with
`DISABLE_MOTORS`) the arm reads as still, so the bob holds one position.
The bob amplitude switches with the expression; it isn't cross-faded. See
[`MOTION.md`](MOTION.md) for the arm.

## Mood ring colour

`ring_r/g/b` are ordinary `FaceParams` fields. Emotion rows carry a
colour each and `EmotionBlend` blends them by strength; verbs can pull the
ring elsewhere with `ring_*` overrides in their timeline keyframes (for
example the built-in's `thinking` pulls it toward blue). The ring is drawn
whenever the smoothed colour isn't (0, 0, 0).

## Stream effects and activity dots

The read/write code streams (`EffectsRenderer`) and the activity dots
(`ActivityDots`) are described in
[`SCENE_AND_RENDERING.md`](SCENE_AND_RENDERING.md). `FrameController`
supplies their alphas and fade state through `SceneRenderState`.
