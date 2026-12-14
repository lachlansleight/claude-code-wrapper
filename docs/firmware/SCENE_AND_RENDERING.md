# Scene composition and rendering

The renderer is a thin dispatcher (`Scene` / `TextScene`) over a set of
stateless drawing modules. Everything draws into one 16-bit sprite that
`Display::pushFrame()` then DMAs to the panel. Sizes on this page are v3's
240×240 GC9A01; v4 keeps the same 240-unit coordinates and scales them by
1.5 to 360×360 as it draws (see its
[README](../../robot/sultana-bot-v4/README.md#rendering-at-360360)).

## Render modes

`SceneContext::render_mode` (a `RenderMode`) has three values:

- `Face` — the animated face, composed as below.
- `Text` — circular status display: title, subtitle, body text.
- `Debug` — full-screen left-aligned diagnostic dump.

`FrameController::tick()` sends `Face` to `Scene::renderScene()` and
`Text` and `Debug` to `TextScene::renderTextScene()`.

The bridge sets the mode with a `config_change` control frame (handled by
`BridgeControl`, applied by `EventRouter` to both
`Settings::setFaceModeEnabled()` and `AgentEvents::setRenderMode()`). It's
a stored user preference, not a behavioural state.

## Face scene order

`Scene::renderScene()` draws in this order:

1. **Background fill** in the preset's background colour.
2. **`drawFace()`** — eyes and mouth (`FaceRenderer`).
3. **`drawEffects()`** — the read/write code streams (`EffectsRenderer`),
   over the face.
4. **`drawMoodRing()`** — the smoothed ring colour; a no-op at (0, 0, 0)
   (`MoodRingRenderer`).
5. **`drawActivityDots()`** — read arc at the bottom, write arc at the top
   (`ActivityDots`).

The mood ring and dots sit on the perimeter, where the face doesn't reach.
`EffectsRenderer::drawOverlayEffects()` (meant for waking and attention
rims) is an empty stub that nothing calls; `Scene.h`'s comment still lists
it.

## Layout constants

`SceneTypes.h` fixes the geometric anchors:

| Constant | Value | Meaning |
|---|---|---|
| `kCx`, `kCy` | 120 | Screen centre |
| `kEyeY` | 95 | Eye centreline |
| `kEyeLX` | 85 | Left-eye centre x |
| `kEyeRX` | 155 | Right-eye centre x |
| `kMouthY` | 165 | Mouth centreline |
| `kPivotY` | 130 | Rotation pivot, below centre so tilts are chin-anchored |

## SceneContext and SceneRenderState

`SceneContext` (in `SceneTypes.h`) is the flat snapshot `SceneContextFill`
builds each loop: the effective expression and when it started, the
effective trigger (`effective_trigger`), the raw mood point,
`base_face_params` (the emotion blend), the per-turn read/write counts, the
text strings, foreground, background and accent colours as RGB888, the
render mode and settings version, and diagnostic fields (snap, verb chain,
held drivers) for the debug screen. Foreground and background are the
active preset's.

`SceneRenderState` is what `FrameController` derives for one frame: the
expression, the trigger behind it, the smoothed mood-ring colour, the
stream alphas, the activity-dot fade start and frozen counts, foreground,
background and divider colours as RGB565, and the eye and mouth wave
phases. Both go down to the renderers.

The renderers draw whichever expression they are given and name none.
What depends on the situation goes by the trigger, whichever verb the
preset plays for it: the code streams follow Reading and Writing, and the
hidden activity dots and the text screen's sleep display follow Asleep.

## FaceRenderer — eyes and mouth

`drawFace(sprite, p, blinkAmt, gdx, gdy, expression, eyeWavePhaseRad,
mouthWavePhaseRad, fg565, bg565)` draws both eyes and the mouth. It is
stateless: blink, gaze, bob and wave phase are already in its inputs. (The
`expression` argument is unused.)

### Shape model: `open_amt` and `arc_amt`

Each eye and the mouth is described by a half-width (`eye_rx`, `mouth_rx`)
and two shape fields:

- **`open_amt`** — half-height in pixels. The top and bottom **apexes**
  (the arcs' midpoints) sit at ±`open_amt` from the shape's centre.
- **`arc_amt`** — signed skew in hundredths: the Face Editor's range is
  −200…+200, meaning −2…+2.

Shape-local coordinates have +y down. With `O = open_amt`,
`A = arc_amt / 100` and `S = max(O, kArcCurlFloorK)`, `arcDerived()` in
`face/FaceRenderer.cpp` turns the two fields into a top apex, a bottom apex
and one **shared corner** where the arcs meet at the sides:

| `A` | top apex | bottom apex | corner | shape |
|---|---:|---:|---:|---|
| 0 | −O | +O | 0 | symmetric ellipse |
| 0 → +1 | −O | +O | −S·A | corners slide up, top arc flattens |
| +1 | −O | +O | −S | D shape, flat top |
| +1 → +2 | −O + (A − 1)·S | +O | −S | top arc inverts and dips toward the bottom |
| negative | | | | the same, mirrored vertically |

Each edge is then the semicircular curve between its apex and the corner,
at normalised position `n = lx / half_width` ∈ [−1, 1]:

```
y(n) = corner + (apex − corner) · √(1 − n²)
```

**Curl floor.** Placing the corner at `−O·A` would collapse a closed shape
(`O = 0`) to a flat line that can't smile or frown. Using
`S = max(O, 20)` (`kArcCurlFloorK = 20`) for the corner and the inverted
apex keeps a closed mouth able to throw its corners up to 20 px, which
`mouth_thick` turns into a visible smile or frown. Once `O ≥ 20`, `S = O`.
The Face Editor's renderer (`bridge-server/dashboard/src/face-engine/`)
uses the same constant.

**Sign.** Positive `arc_amt` moves the corners up (∪), negative moves them
down (∩). On the mouth, ∪ is a smile and ∩ a frown. The eyes use the same
code, so a nearly closed eye with negative `arc_amt` is a happy `^_^` and
with positive a squint.

### Eyes

Each eye is drawn as:

1. **Pupil** — an anti-aliased circle of radius `pupil_r` at
   `(pupil_dx + gdx, pupil_dy + gdy)`, drawn only while `pupil_r > 0` and
   `blinkAmt < 0.6`.
2. **Interior pass** — column by column, the part of the pupil outside the
   envelope (and beyond the eye's width) is painted over in the background
   colour, so the pupil is clipped by the eye. The rest of the interior
   stays background: eyes are hollow.
3. **Edge strokes** — `eye_thick` concentric layers drawn outward from the
   top and bottom arcs, each traced as a polyline, so the stroke stays the
   same thickness even where the arc turns vertical at the corners.

**Blink** scales both edges toward the eye's centre line by
`1 − blinkAmt`; at 1 the eye is a flat line.

### Mouth

Filled column by column between the top and bottom curves. Where they
would come closer than `mouth_thick`, the band is widened to `mouth_thick`
around its midline, so a closed mouth stays visible.

### Waves

`*_wave_amp`, `*_wave_freq` and `*_wave_speed` shift both edges of a shape
by `amp · sin(2π · freq · 0.02 · n + phase)`: a `wave_freq` of 50 gives
one cycle per half-width (two across the shape), and an amplitude of 0
turns it off. Today the built-in preset's `straining` verb (a zig-zag
mouth) and its Shocked and Frustrated emotions use it. The phase is
integrated by `FrameController` from `wave_speed` (degrees per second) and
passed in through `SceneRenderState`; deriving it from
`nowMs × speed` in the renderer would jump whenever the blend changes the
speed.

### Whole-face transform

Every column span is rotated by `face_rot` degrees about
`(kCx, kPivotY)` and moved down by `face_y`; when rotated noticeably, a
second line one pixel over fills the seams between columns. The feature
centres also move half of `|face_y|` toward the pivot, so the face squashes
slightly as it bobs and stays inside the round display.

## EffectsRenderer — code streams

Two procedural "scrolling token" streams, drawn at up to half strength:

- **Read stream** — left half, narrow lines, fast scroll. Shown while the
  Reading trigger is active.
- **Write stream** — right half, chunkier blocks, slower scroll. Shown
  while the Writing trigger is active.

Indentation and token colours are hash-derived per line, so it looks like
code without drawing glyphs. `FrameController` supplies the alphas and
fades them over ~100 ms.

## MoodRingRenderer

A 6-px ring at radii 110–115 around the screen centre, in the mood-ring
colour `FrameController` smooths (τ = 200 ms) from the effective
`ring_r/g/b`. It draws nothing at (0, 0, 0). `moodRingShouldDraw()` always
returns true: whether the ring shows depends only on the colour, which
comes from the emotion blend and verb keyframes. The text screen draws the
ring too.

## ActivityDots

Two arcs of small dots for the current turn's tool counts:

- **Reads** — bottom arc, centred at `+π/2`.
- **Writes** — top arc, centred at `−π/2`.

As a count grows toward 48 (the cap), its arc widens from 40° to 170° and
the dots shrink from 5 px to 2 px radius. The dots are the smoothed
mood-ring colour.

The dots aren't drawn while the Asleep trigger is active, or while the
expression is the resting emotion's (Neutral in the built-in preset): at
rest there is no turn to count. Since the emotion snap always gives the
resting emotion, in practice they show only while a verb is active.
`FrameController` can fade them out over 280 ms
(`frameAnim.progress_fade_ms`) when the expression returns to the resting
emotion's from any other emotion's, using counts frozen in
`SceneRenderState`, but that change doesn't happen today.

## TextScene

`TextScene::renderTextScene()` draws the text or the debug screen.

### Text mode

From the top:

```
title       status_line ("Idle" if empty, "Zzz..." while the Asleep trigger is active)
subtitle    Thinking: seconds so far · Done: turn length · else the tool subtitle
divider
body        body_text, wrapped to the circle, 14 px per line
```

Lines are fitted to the chord of a 116 px circle (`circleChordAtY`) with
5 px padding, so text never leaves the round display. The title takes the
mood-ring colour when that is bright enough, else the foreground colour,
and the mood ring is drawn around the screen.

The strings come from `SceneContext`, filled from `AgentState`:

| Field | Content |
|---|---|
| `status_line` | "Thinking", "Reading", "Writing", "Executing", "Awaiting permission", "Done", "Stopped", … |
| `subtitle_tool` | The tool and its summary; held ~1 s after the tool finishes |
| `body_text` | Assistant, thinking or notification text |

`SceneContext` also carries `latest_shell_command`, `latest_read_target`
and `latest_write_target`, which nothing draws today.

Every string passes through `AsciiCopy` before it gets here, so non-ASCII
is folded to ASCII (curly quotes → straight, em dash → `--`, ellipsis →
`...`, arrows → `->`).

### Debug mode

A left-aligned dump for development:

- "DEBUG MODE" in the accent colour
- Effective expression
- Mood `(v, a)` and the snapped emotion (with any pending snap)
- Verb chain: current, effective, time in verb, linger left
- Overlay state and time left
- Held valence drivers and their targets
- Pending permission, if any

This is the easiest way to read live behaviour state off the device.

## The face preset and the generated header

Everything the renderers and the behaviour systems know about a particular
face comes from the active preset, read through `FaceConfig::active()`.
Three files in `src/face/` hold it:

- **`FacePreset.h`** (hand-written) — what a preset is made of:
  - `FaceConfig::Preset` and the structs it points at (`IdleAnimRow`,
    `EmotionPoint`, `VerbTimeline`, `VerbSound`, the three tuning structs,
    `Rgb`).
  - The capacities: `kMaxEmotions` 32 and `kMaxVerbs` 24, with 16 keyframes
    per verb, 32 overrides per keyframe and 48 notes per verb.
  - The index types `Face::Expression`, `EmotionSystem::NamedEmotion` and
    `VerbSystem::Verb`. They are opaque: none has a named member except
    `Verb::None`.
  - The fixed `VerbSystem::Trigger` enum (see
    [`VERB_SYSTEM.md`](VERB_SYSTEM.md#triggers-and-verbs)).
  - `FaceConfig::active()`, `builtin()` and `setActive()`.
  - The lookups into the active preset: `restingExpression()`,
    `expressionForNamedEmotion`, `expressionForVerb`, `verbForTrigger`,
    `triggerForVerb`, `expressionFlags`, `emotionName`, `expressionName`
    and `Face::isEmotionExpression`.
- **`FacePreset.cpp`** — gathers the built-in tables into one `Preset`,
  checks at compile time that they agree in length and fit the capacities,
  and holds the pointer to the active preset.
- **`BuiltinPreset.generated.h`** (generated, data only, included only by
  `FacePreset.cpp`) — the built-in preset's tables, in
  `namespace FaceConfig::Builtin`. By the `Preset` field each one fills:
  - `expressionNames`, `expressionFlags`, `baseTargets`, `idleAnim` — one
    row per expression: 22 in the built-in, 13 emotions and 9 verbs. The
    flags say whether a row is an emotion's (`kExpressionIsEmotion`) and
    whether the face breathes on it (`kExpressionBreathes`). A
    `baseTargets` row is one `FaceParams` (32 `ParamI16`: face, ring, LED
    ring and arm); emotions carry full rows, verb rows are
    `FACE_ROW_EMPTY`. An `idleAnim` row is blink, gaze and body-bob
    amplitude (bob position follows the arm; see [`MOTION.md`](MOTION.md)).
  - `emotionNames`, `emotionPoints` (the 13 anchors in (v, a)),
    `pickOrder`, `emotionExpressions` (each emotion's row),
    `restingEmotion`, and the triangulation, `anchors` and `triangles`.
  - `verbSlugs`, `verbExpressions` (each verb's row), `verbTimelines` (the
    keyframe timelines), `verbSounds` (the notes, which only v4 plays) and
    `triggerVerbs` (the verb each trigger plays).
  - `emotionSim`, `frameAnim`, `verbSim` — dynamics and animation
    constants. `frameAnim`'s `thinking_flip_*` fields are unused.
  - `background`, `foreground` — the face's two colours.

The generated header is written from `bridge-server/presets/builtin.json`
(`npm run builtin` there), which computes the triangulation from the same
emotion points, so the two stay in sync. Keeping types and helpers out of
the data file lets it be regenerated without touching C++ logic. See
[`FACE_PRESETS.md`](../FACE_PRESETS.md).

`setActive()` restarts nothing. `VerbSystem`, `EmotionSystem` and the face
hold indices into the preset that was active when they began, so whoever
changes the preset starts them again before the next loop.
