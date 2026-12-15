# Verb system and verb timelines

While the emotion system answers "how does the robot feel?", the **verb
system** answers "what is the robot doing?". It tracks a pair: the
**trigger** that is active, one of a fixed list of situations such as
Reading or Executing, and the **verb** the active preset plays for it, a
named face animation such as `reading`. They are layered with emotions in
two ways:

- The **expression** displayed on the face is verb-derived if a verb is
  active, otherwise emotion-derived (`SceneContextFill`).
- **Arm motion** uses the same effective `FaceParams` row as the face:
  `tickEffectiveParams` smooths the emotion blend, applies verb timeline
  overrides (including `arm_*` fields), then `MotionBehaviors` drives the
  arm from `arm_min_deg`, `arm_max_deg`, `arm_period_ms`, `arm_interval_ms`.

Source files:

- `src/behaviour/VerbSystem.{h,cpp}` — the state machine.
- `src/face/FacePreset.h` — the `Trigger` and `Verb` types, and the lookups
  between triggers, verbs and expressions in the active preset.
- `src/face/VerbTimeline.{h,cpp}` — sample keyframed verb timelines for
  the active verb.
- The verbs themselves (slugs, timelines, which verb each trigger plays)
  are the active preset's. The built-in preset's are in
  `src/face/BuiltinPreset.generated.h`.

The exact rules (which events set which trigger, overlay timing, linger and
strain) are in [`EVENT_RULES.md`](EVENT_RULES.md#verb-rules).

## Triggers and verbs

The triggers are the situations the firmware plays a verb for. The list is
fixed, in `FacePreset.h`:

```cpp
enum class Trigger : uint8_t {
  None = 0,
  Thinking,     // A turn started, or a tool finished a moment ago.
  Reading,      // A tool that reads is running.
  Writing,      // A tool that writes is running.
  Executing,    // A shell command is running.
  Straining,    // A shell command has been running for a while.
  Asleep,       // On start-up, and after a session ends.
  Waking,       // A session started, or a turn started while asleep.
  Attention,    // The agent says it needs the person.
  Celebrating,  // A turn completed.
  Count
};

enum class Verb : uint8_t { None = 0 };   // an index into the active preset's verbs
```

A `Verb` is one of the active preset's verbs, by index. Verb 0 is `None`;
the rest have no names in code. The preset's `triggerVerbs` table says
which verb each trigger plays, and a trigger may play none.

The built-in preset has nine verbs, and each trigger plays the verb it is
named after:

| Trigger | Verb (slug) |
|---|---|
| Thinking | `thinking` |
| Reading | `reading` |
| Writing | `writing` |
| Executing | `executing` |
| Straining | `straining` |
| Asleep | `sleeping` |
| Waking | `waking` |
| Attention | `attracting_attention` |
| Celebrating | `celebrating` |

`EventRouter` sets triggers and never names a verb. Code that depends on
the situation asks for the trigger (`currentTrigger()`,
`effectiveTrigger()`): is the robot asleep, is it reading. Code that draws
asks for the verb (`effective()`).

A verb can also be started by name, by the bridge's `startVerb` and
`setOverlay`. It then counts as the first trigger that plays it
(`FaceConfig::triggerForVerb`). So starting the built-in's `sleeping` by
name puts the robot to sleep as the Asleep trigger would, and `executing`
started by name still turns into Straining. A verb that no trigger plays
runs with `Trigger::None`.

A trigger that plays no verb is still a state to be in: asleep with nothing
to show is still asleep. The face then shows the emotion-derived
expression, as it does with no verb at all.

`Asleep` is the boot state and follows `session.ended`; there is no
idle timeout into it. `Thinking` is the "alive, between tools" state during
a turn. `Waking`, `Attention` and `Celebrating` are what
`EventRouter` plays as overlays with `fireOverlay()`. Nothing makes a
trigger or a verb an overlay except how it's started:
`setTrigger(Trigger::Waking)` simply makes Waking current. Face geometry
for every verb lives in its timeline's keyframes (the preset's
`verbTimelines`), not in `baseTargets`.

Each verb has one row in the preset's expression tables, named in
`verbExpressions` (`verb_thinking`, `verb_celebrating`, … in the built-in).
Verb 0's entry is the resting emotion's row, though `SceneContextFill` uses
the snapped emotion's expression when no verb is active. `Verb` is the
behavioural layer; `Expression` is the rendering layer. The slugs
(`thinking`, `attracting_attention`, …) are what raw commands use;
`parseVerb` matches them against the active preset's `verbSlugs`,
case-insensitively.

## Layered state

```
base       ── current long-running trigger and its verb (Asleep / Thinking / …)
linger     ── optional hold-window after armLinger() before decay
transient  ── an overlay (Waking / Attention / Celebrating) via fireOverlay()
```

`current()` and `currentTrigger()` return the base verb and trigger
(unchanged during a transient). `effective()` and `effectiveTrigger()`
return the transient's until the blend-out window, then those of what
follows it. The `EventRouter` sets triggers; renderers read the effective
pair via `SceneContextFill`.

### Linger

When an activity finishes, the router calls `armLinger(1000)`. The verb
stays at its current value until that window elapses, then the Thinking
trigger takes over (unless nothing is playing, or the trigger is Asleep).
This prevents the verb from strobing between Reading, Writing and Thinking
during a burst of back-to-back tools. Any new `setTrigger(...)` or
`setVerb(...)` call clears the linger.

### Transient overlays (`fireOverlay`)

`fireOverlay(trigger, durationMs)` plays a trigger's verb for `durationMs`
total (`EventRouter` uses 1.5 s for Waking and Attention, 3 s
for Celebrating). Two more overloads take verbs, for the bridge's
`setOverlay`. The verb timeline cross-fade is **500 ms**, so the hold
at full strength is `durationMs − 1000 ms` (500 ms in, 500 ms out).
During the last 500 ms, `effective()` switches to what follows so the
face can blend out.

- Without an `after`: what follows is whatever was current at fire time,
  so the overlay returns to what was there (Attention).
- With an `after`: that trigger follows the overlay (e.g.
  `session.started` → Waking 1.5 s → `Trigger::None`).

The duration is raised to at least 501 ms so the blend-out fits.

If a second `fireOverlay()` fires mid-flight, the new transient **replaces**
the old one immediately; the previous post target is discarded.

An overlay whose trigger plays no verb has nothing to show. With an
`after`, that becomes current at once, as `setTrigger(after)` would make
it; without one, nothing changes.

### Executing → Straining auto-promotion

If the current trigger has been Executing for ≥ the preset's
`verbSim.strain_delay_ms` (5 s in the built-in), `tick()` promotes it to
the Straining trigger. The intent is
that long-running shells start to look stressed. Combined with
`EventRouter`'s held driver, after another 30 s in Straining the
emotion goal is also pulled toward unhappy.

## Public API

```cpp
namespace VerbSystem {
    void begin();                      // starts in Trigger::Asleep
    void tick();

    void setTrigger(Trigger t);        // play whatever verb the preset gives t
    void setVerb(Verb v);              // by name: counts as the first trigger that plays it; None → clearVerb
    void clearVerb();                  // → no verb, no trigger
    void armLinger(uint32_t ms);

    void fireOverlay(Trigger overlay, uint32_t durationMs);
    void fireOverlay(Trigger overlay, uint32_t durationMs, Trigger after);
    void fireOverlay(Verb v, uint32_t durationMs);
    void fireOverlay(Verb v, uint32_t durationMs, Verb postOverlayVerb);

    Verb     current();                // base verb
    Trigger  currentTrigger();         // base trigger; None for a verb no trigger plays, or no verb
    Verb     effective();              // overlay if active, else base
    Trigger  effectiveTrigger();       // the trigger behind effective()
    bool     overlayActive();
    uint32_t enteredAtMs();
    uint32_t timeInCurrentMs();
    uint32_t timeInEffectiveMs();      // the verb timeline's playhead
    uint32_t effectiveEnteredAtMs();
    DebugState debugState();

    const char* verbName(Verb v);      // slug, from the active preset
    bool parseVerb(const char* text, Verb* outVerb);
}
```

## How EventRouter drives the verb system

`EventRouter` is the only caller during normal running: agent events set
triggers, fire overlays and arm the linger, and a bridge disconnect clears
the verb. The full table, with timings, is in
[`EVENT_RULES.md`](EVENT_RULES.md#events). Raw `startVerb`, `clearVerb`
and `setOverlay` commands from the bridge call the forms that take a verb
(see [`BRIDGE_AND_EVENTS.md`](BRIDGE_AND_EVENTS.md#raw-commands)).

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
expression with no timeline (an emotion, or `kNoExpression`) as
`currentVerbExpression` ramps the verb out toward an empty sample.

## Verb timeline (face geometry overrides)

Each verb can override face geometry on top of whatever the emotion
blend produced. All verb-specific face tuning lives in **`VerbTimeline`
rows** in the active preset's `verbTimelines` (the built-in's are in
`BuiltinPreset.generated.h`): a `loop_duration_ms`, a small list of
**keyframes**, and per-keyframe **sparse overrides**
(`KeyframeOverride`: field index, `targetValue`, `strength`). The
sampler expands overrides into `hasField[32]` / `fieldVals[32]`, and
`tickEffectiveParams` calls `combineEmotionVerbFace()` to merge with the
smoothed emotion row (see [`FRAME_CONTROLLER.md`](FRAME_CONTROLLER.md)).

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

All nine of the built-in preset's verbs have a row in `verbTimelines`, up
to 16 keyframes each with up to 32 overrides per keyframe. Some verbs loop
through several keyframes (`thinking`, `reading` and `celebrating` at the
time of writing); the rest hold one keyframe at `time_ms == 0`. Verb
`baseTargets` rows are empty (`FACE_ROW_EMPTY`): geometry and arm come
only from the timelines. Timelines are edited on the Face Editor's Verbs
page.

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

The wrap segment runs from the last keyframe, round the end of the loop,
to the first. If the first keyframe is not at 0 ms, the time before it is
the end of that segment, which began at the last keyframe of the loop
before. Nothing requires a keyframe to be inside the loop; one past its
end is never reached, and the sample stays between what the two keyframes
say.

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

**This is not what a preset's document means by a keyframe.** In the Face
Editor a field moves in a straight line between its own keys, however many
keyframes of other fields lie between them
([`FACE_PRESETS.md`](../FACE_PRESETS.md#a-verbs-keyframes)). The sampler
above would hold the field at each keyframe that leaves it out, so the
bridge's compiler writes the field's value into those keyframes
(`filledKeyframes` in `bridge-server/src/presets/channels.ts`), in the blob
and in the built-in's header alike. The timelines the firmware holds are
therefore already filled in, and the sampler needs to know nothing of it.

## Verb colours

Verbs have no colour setting of their own. The mood ring is the effective
row's `ring_r/g/b`, so a verb changes it only through `ring_*` overrides in
its timeline, combined with the emotion's ring like any other field. The
activity dots use the same smoothed ring colour.

`SceneContextFill` also fills an accent colour: with a verb active it is
the verb's `baseTargets` row's `ring_*`, which is (0, 0, 0) because those
rows are empty; with no verb it is the blended emotion ring. Only the
debug screen's "DEBUG MODE" header uses it.

The face's background and foreground are the preset's `background` and
`foreground`, the same for every verb and emotion.
