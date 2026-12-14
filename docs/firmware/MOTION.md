# Motion — the arm

This page describes v3's arm: a single hobby servo (SG92R class) on
`SERVO_PIN`. v4 replaces it with an X27.168 gauge stepper but keeps the
same `Motion` choreography in fractional degrees; see its
[README](../../robot/sultana-bot-v4/README.md#the-arm).

Two layers manage it:

- **`hal/Motion`** — the driver: layered control modes on one channel.
- **`hal/MotionBehaviors`** — each loop, reads the effective arm fields
  from `Face::effectiveFaceParams()` and feeds them to `Motion`'s base
  layer.

The face's body bob follows the arm's position; see
[`FRAME_CONTROLLER.md`](FRAME_CONTROLLER.md#body-bob).

## Effective params and loop order

Arm range and timing are four `FaceParams` fields
(`arm_min_deg`, `arm_max_deg`, `arm_period_ms`, `arm_interval_ms`), in the
same effective row as the face geometry.

```text
SceneContextFill → tickEffectiveParams → MotionBehaviors::tick → Motion::tick → Face::tick
```

`tickEffectiveParams` (`src/face/FrameEffective.cpp`) smooths toward
`ctx.base_face_params` (the emotion blend), samples the active verb's
timeline and combines the two with `combineEmotionVerbFace`.
`MotionBehaviors` must run after it.

- **Emotions:** the arm fields are blended across the triangulation like
  every other field, so the arm's motion changes smoothly with the mood.
- **Verbs:** arm fields a verb's timeline overrides win by strength; any
  it doesn't override keep the emotion's values. Every verb in the
  built-in preset sets its own arm motion. The verb `baseTargets` rows are
  empty and aren't used here.

## Coordinate system

Angles in the API are **offsets from centre** in degrees; centre is the
servo's mechanical 90°. `MotionBehaviors::begin()` calls
`Motion::setSafeRange(-45, +45)` to clamp targets to ±45°. `Motion`'s hard
limit is ±90°.

## Motion driver layers

`Motion::tick()` serves the highest active layer and skips the rest:

| Priority | Layer | API | Used by |
|---|---|---|---|
| 1 (top) | Hold: eased move, then locked | `holdPosition(deg, durationMs)` | bridge `set_servo_position` |
| 2 | Jog: one eased move (smoothstep) | `playJog(deg, durationMs = 250)` | `holdPosition` |
| 3 | Pattern: 5-frame waggle | `playWaggle(centre, amp, periodMs)` | nothing today |
| 4 | Thinking: sine drift with ease-in | `setThinkingMode(on, …)` | nothing today |
| 5 (base) | Emotion arm arch | `syncEmotionArmLayer(on, …)` | `MotionBehaviors`, every loop |

`holdPosition` jogs to the target over 250 ms and keeps the servo there for
the duration, pre-empting the arch; when it expires the arch resumes.

`setEnabled(false)` (the `motors_disabled` setting, from a `config_change`
frame) cancels every layer and holds the servo at centre until re-enabled.

A v3 built with `DISABLE_MOTORS` defined in `User_Setup.h` never attaches
the servo at all: `Motion::begin()` returns early, no signal is ever sent to
its pin, and every layer, `holdPosition` and `set_servo_position` included,
does nothing. It is for running the robot from a supply the servo would
brown out. Either way the arm reads as still at centre, so the body bob
that follows it stops too.

### Emotion arm arch (base layer)

`syncEmotionArmLayer(enable, minDeg, maxDeg, periodS, intervalS)`. Each
cycle is one arch, min → max → min, shaped as `sin(π·t)` over `periodS`,
then a hold at min for `intervalS`. With an interval under 20 ms the
arches run back to back. When min equals max the arm sits still at that
angle.

`MotionBehaviors::tick` always enables this layer, with values from
`effectiveFaceParams()`:

- `arm_min_deg`, `arm_max_deg` — the range (swapped if given reversed).
- `arm_period_ms` — one arch, in milliseconds (at least 50 ms).
- `arm_interval_ms` — the hold at min between arches (at least 0).

The arch's progress is integrated (`+= dt / period`, with `dt` capped at
0.5 s), so a period that changes mid-arch doesn't make it jump.

`Motion::currentOffsetDeg()` returns the last commanded angle minus centre;
`FrameController`'s body bob reads it. `Motion::emotionArmOscSinU()`
returns the arch's current `sin(π·t)` (0 while holding), which the bob
uses when min equals max. `MotionBehaviors::periodMsFor` and
`periodMsForContext` are leftovers that return 0.

## Tuning

Arm motion is tuned in the face editor: the **Arm** section of each
emotion anchor's inspector, and `arm_*` overrides on verb keyframes. Save
writes them into the built-in preset's `baseTargets` and `verbTimelines`
(`src/face/BuiltinPreset.generated.h`). See
[`face-editor/EDITOR_OUTPUT.md`](../../face-editor/EDITOR_OUTPUT.md).

- The ±45° safe range is conservative; widen it only if the mechanics
  allow.
- The bridge's `set_servo_position` (`{ angle, duration_ms }`) holds a
  given angle for limit testing without reflashing.
- Bob amplitude is `bob_amplitude_px` in the expression's row of the
  preset's `idleAnim`; the sentinel `kBobAmpFollowEmotionArm` means
  `frameAnim.emotion_bob_amp_follow_arm` (3 px).
- Servo and arm changes need testing on the robot; the host build doesn't
  move anything.
