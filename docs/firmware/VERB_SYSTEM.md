# Verb system and verb timelines

While the emotion system answers "how does the robot feel?", the **verb
system** answers "what is the robot doing?". Verbs are discrete, named
states like `Reading` or `Executing`. They are layered with emotions in
two ways:

- The **expression** displayed on the face is verb-derived if a verb is
  active, otherwise emotion-derived (`SceneContextFill`).
- **Arm motion** uses the same effective `FaceParams` row as the face:
  `tickEffectiveParams` smooths the emotion blend, applies verb timeline
  overrides (including `arm_*` fields), then `MotionBehaviors` drives the
  arm from `arm_min_deg`, `arm_max_deg`, `arm_period_ms`, `arm_interval_ms`.

Source files:

- `src/behaviour/VerbSystem.{h,cpp}` — the state machine.
- `src/face/VerbEnum.generated.h` — the `Verb` enum, the verb →
  expression map and the verb slugs.
- `src/face/VerbTimeline.{h,cpp}` — sample keyframed verb timelines for
  the active verb.
- Verb timeline data lives in `src/face/FACE_CONFIG_DATA.h`.

The exact rules (which events set which verb, overlay timing, linger and
strain) are in [`EVENT_RULES.md`](EVENT_RULES.md#verb-rules).

## Verb enum

`VerbEnum.generated.h` is written by the face editor's Save, system verbs
first, then any verbs added in the editor's Verbs tab:

```cpp
enum class Verb : uint8_t {
  None = 0,
  Thinking,
  Reading,
  Writing,
  Executing,
  Straining,
  Sleeping,
  Waking,
  AttractingAttention,
  Celebrating,
  Count
};
```

`None` means no verb: the face shows the emotion-derived expression.
`Sleeping` is the boot state and follows `session.ended`; there is no
idle timeout into it. `Thinking` is the "alive, between tools" state during
a turn. `Waking`, `AttractingAttention` and `Celebrating` are what
`EventRouter` plays as overlays with `fireOverlay()`. Nothing makes a verb
an overlay except how it's started: `setVerb(Waking)` simply makes Waking
the current verb. Face geometry for every verb lives in `kVerbTimelines`
keyframes, not `kBaseTargets`.

Each verb maps 1:1 to a `Verb*` expression through `kVerbToExpression`
(`VerbThinking`, `VerbCelebrating`, …); `None` maps to `Neutral`, though
`SceneContextFill` uses the emotion's expression when no verb is active.
The `Verb` enum is the behavioural layer; `Expression` is the rendering
layer. The slugs (`thinking`, `attracting_attention`, …) are what raw
commands use; `parseVerb` matches them case-insensitively.

## Layered state

```
base       ── current long-running verb (Sleeping / Thinking / …)
linger     ── optional hold-window after armLinger() before decay
transient  ── an overlay (Waking / AttractingAttention / Celebrating) via fireOverlay()
```

`current()` returns the base verb (unchanged during a transient).
`effective()` returns the transient verb until the blend-out window,
then the post verb. The `EventRouter` sets verbs; renderers read
`effective()` via `SceneContextFill`.

### Linger

When an activity finishes, the router calls `armLinger(1000)`. The verb
stays at its current value until that window elapses, then decays to
`Thinking` (unless it is None or Sleeping). This prevents the verb from strobing
between `Reading`, `Writing`, and `Thinking` during a burst of
back-to-back tools. Any new `setVerb(...)` call clears the linger.

### Transient overlays (`fireOverlay`)

`fireOverlay(verb, durationMs)` plays a transient verb for `durationMs`
total (`EventRouter` uses 1.5 s for Waking and AttractingAttention, 3 s
for Celebrating). The verb timeline cross-fade is **500 ms**, so the hold
at full strength is `durationMs − 1000 ms` (500 ms in, 500 ms out).
During the last 500 ms, `effective()` switches to the post verb so the
face can blend out.

- Without a post verb: the post verb is `current()` at fire time, so the
  overlay returns to what was there (AttractingAttention).
- With a post verb: that verb follows the overlay (e.g.
  `session.started` → Waking 1.5 s → `None`).

The duration is raised to at least 501 ms so the blend-out fits.

If a second `fireOverlay()` fires mid-flight, the new transient **replaces**
the old one immediately; the previous post target is discarded.

### Executing → Straining auto-promotion

If the base verb has been `Executing` for ≥ `kVerbSim.strain_delay_ms`
(default 5 s), `tick()` auto-promotes it to `Straining`. The intent is
that long-running shells start to look stressed. Combined with
`EventRouter`'s held driver, after another 30 s in `Straining` the
emotion goal is also pulled toward unhappy.

## Public API

```cpp
namespace VerbSystem {
    void begin();
    void tick();

    void setVerb(Verb v);              // any verb, overlays included; None → clearVerb
    void clearVerb();                  // → None
    void armLinger(uint32_t ms);

    void fireOverlay(Verb v, uint32_t durationMs);
    void fireOverlay(Verb v, uint32_t durationMs, Verb postOverlayVerb);

    Verb     current();                // base verb
    Verb     effective();              // overlay if active, else base
    bool     overlayActive();
    uint32_t enteredAtMs();
    uint32_t timeInCurrentMs();
    uint32_t timeInEffectiveMs();      // the verb timeline's playhead
    uint32_t effectiveEnteredAtMs();
    DebugState debugState();

    const char* verbName(Verb v);      // slug
    bool parseVerb(const char* text, Verb* outVerb);
}
```

## How EventRouter drives the verb system

`EventRouter` is the only caller during normal running: agent events set
verbs, fire overlays and arm the linger, and a bridge disconnect clears
the verb. The full table, with timings, is in
[`EVENT_RULES.md`](EVENT_RULES.md#events). Raw `startVerb`, `clearVerb`
and `setOverlay` commands from the bridge call the same functions (see
[`BRIDGE_AND_EVENTS.md`](BRIDGE_AND_EVENTS.md#raw-commands)).

## Verb cross-fade

Verb changes do **not** snap on. The verb timeline sampler in
`face/VerbTimeline.{h,cpp}` cross-fades over **500 ms**
(`kVerbTransitionDurMs`) between the previous effective sample and the
new target's timeline sample. This applies to every transition:

- **None → verb** — strength of every overridden field ramps from 0 → 1.
- **verb → None** — strength of every overridden field ramps from 1 → 0.
- **verb A → verb B** — per-field rules (see below).
- **mid-transition retarget** — at the moment the verb changes, the
  current in-flight effective sample is **snapshotted** as the new
  `from` side, and the fade restarts toward the new `to`. So a burst of
  rapid retargets like `Read → Write → Read` glides smoothly without
  popping back through partial intermediate states.

### Per-field blend rules

For each of the 32 `FaceParams` fields, with `t ∈ [0, 1]` the
transition fraction:

- Both `from` and `to` override the field → lerp value AND strength by
  `t`.
- Only `from` overrides → keep value, scale strength by `(1 - t)`.
- Only `to` overrides → keep value, scale strength by `t`.
- A field whose blended strength rounds to 0 is dropped (`hasField`
  becomes false), so it falls through to the underlying emotion in the
  combine pass.

Because the [emotion+verb combine](FRAME_CONTROLLER.md) treats verb
strength as the lerp `t` against the emotion baseline, scaling strength
toward 0 *is* the ramp-out — no separate "verb intensity" knob is
needed.

### Modification-pass cross-fade

A few per-frame outputs in `FrameController` are keyed by the active
expression rather than carried in `FaceParams`:

- **Gaze offset.** Idle patterns (IdleRandom, Orbit, ScanX) run only when
  the effective expression has no verb timeline, so only for emotions;
  during a verb the live gaze is `(0, 0)` and the eyes move through the
  timeline. At each expression change the last rendered offset is
  snapshotted and lerped toward the new live value over the same 500 ms,
  using `Face::verbTransitionT(now)`, so gaze never snaps.
- **Body bob amplitude** comes from the new expression's idle row at
  once; it isn't cross-faded. (`FrameController` captures a snapshot for
  it but doesn't use it.)
- **Blink.** An expression change drops any blink in progress and
  schedules the next from the new row.

The arm needs no fade of its own: its range and timing are `FaceParams`
fields, so they cross-fade with the rest of the row.

### Public API

```cpp
namespace Face {
    constexpr uint32_t kVerbTransitionDurMs = 500;

    void sampleVerbTimeline(Expression verb, uint32_t time_in_verb_ms,
                            bool* hasField, ParamI16* fieldVals);

    void sampleEffectiveVerb(Expression currentVerbExpression, uint32_t nowMs,
                             uint32_t timeInVerbMs,
                             bool* hasField, ParamI16* fieldVals);

    void resetVerbTransition();
    float verbTransitionT(uint32_t nowMs);   // 0..1 over the active fade
    bool expressionUsesVerbTimeline(Expression e);
}
```

`sampleEffectiveVerb` is the per-loop entry point, called from
`tickEffectiveParams` (`face/FrameEffective.cpp`). It is the **only**
path that should sample the verb timeline once the loop is running;
calling `sampleVerbTimeline` directly bypasses the cross-fade. Passing an
expression with no timeline (an emotion, or `Expression::Count`) as
`currentVerbExpression` ramps the verb out toward an empty sample.

## Verb timeline (face geometry overrides)

Each verb can override face geometry on top of whatever the emotion
blend produced. All verb-specific face tuning lives in **`VerbTimeline`
rows** in `FACE_CONFIG_DATA.h`: a `loop_duration_ms`, a small list of
**keyframes**, and per-keyframe **sparse overrides**
(`KeyframeOverride`: field index, `targetValue`, `strength`). The
sampler expands overrides into `hasField[32]` / `fieldVals[32]`, and
`tickEffectiveParams` calls `combineEmotionVerbFace()` to merge with the
smoothed emotion preset (see [`FRAME_CONTROLLER.md`](FRAME_CONTROLLER.md)).

```cpp
struct KeyframeOverride {
    uint8_t  field;         // Face::FieldIndex
    int16_t  targetValue;
    uint8_t  strength;      // 0..100
};

struct VerbKeyframe {
    uint32_t time_ms;
    uint8_t  override_count;
    KeyframeOverride overrides[kVerbKeyframeOverridesMax];
};

struct VerbTimeline {
    Face::Expression verb;
    uint32_t         loop_duration_ms;
    uint8_t          keyframe_count;
    VerbKeyframe     keyframes[kVerbKeyframesMax];
};
```

All nine verb expressions have a row in `kVerbTimelines[]`, up to 16
keyframes each with up to 32 overrides per keyframe. Some verbs loop
through several keyframes (Thinking, Reading and Celebrating at the time
of writing); the rest hold one keyframe at `time_ms == 0`. Verb
`kBaseTargets` rows are empty (`FACE_ROW_EMPTY`): geometry and arm come
only from the timelines. Timelines are edited in the face editor's Verbs
tab.

The sampling function is:

```cpp
void sampleVerbTimeline(
    Expression verb,
    uint32_t   time_in_verb_ms,
    bool*      hasField,    // out: 32
    ParamI16*  fieldVals);  // out: 32
```

`time_in_verb_ms` is taken **modulo** `loop_duration_ms` (non-zero).
With a single keyframe, the sample is the merged result of that
keyframe's overrides (see below). With multiple keyframes, the timeline
first builds a **cumulative state** after each keyframe in order, then
**lerps** between the cumulative state at the segment's left and right
keyframe indices (including the wrap segment from the last keyframe
back toward keyframe 0).

**Cumulative merge:** for keyframes `0 .. i` applied in order, each
override replaces that field's value; **`strength == 0` clears** the
field so the verb stops overriding it from that point onward (relinquish
to the emotion blend). A field set only in an early keyframe therefore
**holds** for the rest of the loop until a later keyframe touches it or
clears it with strength 0.

**Segment lerp:** for each `FaceParams` field, the sampler uses the same
rules as the verb cross-fade (`both` → lerp value and strength; `from`
only → decay strength toward 0 as `u → 1`; `to` only → ramp strength up
from 0). Fields absent from both cumulative endpoints stay off
(`hasField == false`).

## Verb colours

Verbs have no palette colour of their own. The mood ring is the effective
row's `ring_r/g/b`, so a verb changes it only through `ring_*` overrides in
its timeline, combined with the emotion's ring like any other field. The
activity dots use the same smoothed ring colour.

`SceneContextFill` also fills an accent colour: with a verb active it is
the verb's `kBaseTargets` row's `ring_*`, which is (0, 0, 0) because those
rows are empty; with no verb it is the blended emotion ring. Only the
debug screen's "DEBUG MODE" header uses it.

The `Settings::NamedColor` slots named after verbs (`Thinking`, `Reading`,
…) are leftovers: nothing draws with them (see
[`CONFIG_AND_HAL.md`](CONFIG_AND_HAL.md#settings)).
