# Face editor — `FACE_CONFIG_DATA` coverage

Context for future editor work. Describes what lives in the session
`FaceConfigState` (mirrored in generated
[`FACE_CONFIG_DATA.ts`](src/app/_lib/face-engine/FACE_CONFIG_DATA.ts) and in
each robot's built-in face preset, `src/face/BuiltinPreset.generated.h`, e.g.
[`robot/sultana-bot-v4/src/face/BuiltinPreset.generated.h`](../robot/sultana-bot-v4/src/face/BuiltinPreset.generated.h)),
what the UI can change today, and what is save-only / hand-edited.

**Load path:** `GET /api/loadFaceConfig` → snapshot JSON if present, else shipped
`FACE_CONFIG_DATA.ts` + Delaunay from `kEmotionPoints`.

**Save path:** **Save Face Config Data** → `POST /api/saveData` → regenerates
`FACE_CONFIG_DATA.ts` and `.snapshot.json`, and for every robot in
`FIRMWARE_TARGETS` (v4 then v3) one file, `src/face/BuiltinPreset.generated.h`.
`npm run emit-config` does the same from the snapshot, without the UI.

**The firmware side.** The generated header holds tables only, in
`namespace FaceConfig::Builtin`. The types, the capacities (32 emotions, 24
verbs) and the `FaceConfig::Preset` the tables are gathered into are
hand-written, in each robot's
[`src/face/FacePreset.h`](../robot/sultana-bot-v4/src/face/FacePreset.h) and
`FacePreset.cpp`. Firmware code names no emotion, verb or expression: they
are indices into the active preset, read through `FaceConfig::active()`. The
table names on this page (`kBaseTargets`, `kVerbTimelines`, …) are the ones in
the generated files; the firmware reads the same data as the preset's
`baseTargets`, `verbTimelines` and so on.

**Schema v7:** each `kBaseTargets` row is **32** `ParamI16` cells — face geometry,
mood ring, four **arm** fields (`arm_min_deg`, `arm_max_deg`,
`arm_period_ms`, `arm_interval_ms`) and four **LED** fields (`led_brightness`,
`led_spot_brightness`, `led_spot_size`, `led_spot_pos`). Legacy `kArmPresets`,
`kMotion`, and `kMotionRuntime` tables were removed; arm timing is always
milliseconds.

Schema v6 gave every verb a list of notes. Schema v7 added what the firmware
used to decide by name: `triggers`, `emotionBreathes`, `restingEmotion` and
`colours` (§1). Loading an older snapshot fills them with what the firmware
did then (`migrateSchema.ts`): each trigger plays the verb it always played,
every emotion breathes except Joyful and Gleeful, the resting emotion is
Neutral, and the colours are white on black.

The LED fields drive sultana-bot-v4's base ring (meanings and defaults in
[`face-engine/ledRing.ts`](src/app/_lib/face-engine/ledRing.ts)). They are
stored in thousandths (300 = 0.3) and shown as decimals. They are keyframed in
verbs only: the emotion inspector hides them, every emotion row holds the
defaults at strength 50, and every verb sets them on its first keyframe.
Loading an older snapshot adds both (`migrateSchema.ts`). Schema v5 made the
spotlight brightness an addition (0 = none) instead of a multiplier
(1 = none); v4 values convert as m − 1. The preview draws
the ring's eight LEDs around the face, seen from above with the robot's front
at the bottom.

---

## 1. High-level map of `FaceConfigState`

| Section                 | Role                                                                                      |
| ----------------------- | ----------------------------------------------------------------------------------------- |
| **Expression schema**   | List of expressions (22 today: 13 emotions, 9 verbs), flagged emotion or verb. In the firmware a `Face::Expression` is the index of one |
| **Named emotions (13)** | V/A anchors, pick order, mapping to expression indices                                    |
| **Triangulation**       | Delaunay mesh over emotion anchors (computed at load/save, not stored as source of truth) |
| **`kBaseTargets`**      | One 32-cell `ParamI16` row per expression (face + ring + arm + LED; value + strength per field) |
| **`kVerbTimelines`**    | Per-verb keyframed override tracks (time → partial field overrides, including arm and LED) |
| **`kVerbSounds`**       | Per-verb notes for the speaker (start, length, pitch, waveform, levels, envelope) and whether they loop |
| **`kIdleAnim`**         | Per-expression blink, gaze, and face-bob **amplitude** policy (not arm period)            |
| **Sim tunables**        | `kEmotionSim`, `kFrameAnim`, `kVerbSim`, `kVerbTransitionDurMs`                           |
| **`triggers`**          | Which verb the firmware plays for each of its nine triggers (`thinking`, `reading`, `writing`, `executing`, `straining`, `asleep`, `waking`, `attention`, `celebrating`): a verb's expression name, or `null` for none |
| **`emotionBreathes`**   | One boolean per emotion: `false` for a face that holds still instead of breathing        |
| **`restingEmotion`**    | Slug of the emotion the mood rests at, and that the face shows with nothing else to go on |
| **`colours`**           | `background` and `foreground`, each `[r, g, b]`                                           |

Types and helpers live in [`faceConfigTypes.ts`](src/app/_lib/face-engine/faceConfigTypes.ts)
(enums, `P()`, `TRIGGER_NAMES`) and
[`faceConfigHelpers.ts`](src/app/_lib/face-engine/faceConfigHelpers.ts)
(`expressionIndexFromName`, etc.). Generated files are **data only**.

---

## 2. Edited in the UI (today)

### Emotion and verb lists — the schema

| What                   | UI location                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------------- |
| Add / remove emotions  | **Emotions** page → [`EmotionSchemaPanel.tsx`](src/app/_components/face-editor/EmotionSchemaPanel.tsx)    |
| Add / remove verbs     | **Verbs** page → [`VerbSchemaPanel.tsx`](src/app/_components/face-editor/VerbSchemaPanel.tsx) (the eight the editor marks **system**, `SYSTEM_VERB_EXPRESSION_NAMES` in [`faceSchema.ts`](src/app/_lib/face-engine/faceSchema.ts), can't be removed) |

Adding or removing one rewrites the expression list, `kBaseTargets`,
`kIdleAnim`, the emotion tables and the verb tables on Save. A new emotion
breathes. Neutral and the resting emotion can't be removed. A trigger that
played a removed verb plays nothing.

**Not in UI:** renaming, `kPickOrderIndices`, `kNamedEmotionToExpressionIndex`
(both maintained automatically when emotions are added or removed).

### Emotion V/A map — `kEmotionPoints` + triangulation

| What                                        | UI location                                                                                                                         |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Anchor positions `(v, a)` per named emotion | **Emotions** page → blend diagram canvas ([`BlendPanel.tsx`](src/app/_components/face-editor/BlendPanel.tsx)): drag emotion anchors |
| Triangle mesh                               | Recomputed automatically (`delaunator`) on drag and before save                                                                     |

`emotionPoints` and `emotionTriangulation.anchors` stay in sync when anchors move
([`syncEmotionPointFromAnchor`](src/app/_lib/face-engine/emotionTriangulationLive.ts)).

---

### Emotion face + arm geometry — `kBaseTargets` (emotion rows)

| What                                                     | UI location                                                                                                                                                      |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Per-field **value** and **strength** for a named emotion | **Emotions** page → click anchor on blend diagram → [`EmotionPointInspector.tsx`](src/app/_components/face-editor/EmotionPointInspector.tsx) (`ParamSliderGrid`) |
| Arm min/max (°), period/interval (ms)                    | Same inspector — **Arm** section at bottom of `ParamSliderGrid`                                                                                                  |
| Valence / arousal readout                                | Top of `EmotionPointInspector` (from live anchor)                                                                                                                |

Rows addressed by **PascalCase** emotion name (`Neutral`, `Happy`, …) matching
triangulation anchors — not by expression index dropdown.

Arm fields barycentric-blend with the rest of the face when V/A moves between
anchors ([`emotionBlend.ts`](src/app/_lib/face-engine/emotionBlend.ts)).

**Not in UI:** direct editor for verb rows in `kBaseTargets` (see §3).

---

### Verb face + arm animation — `kVerbTimelines`

| What                                             | UI location                                                                                                                                                                          |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Keyframe times, override fields/values/strengths | **Verbs** page → [`VerbTimelinePanel.tsx`](src/app/_components/face-editor/VerbTimelinePanel.tsx) + [`KeyframeInspector.tsx`](src/app/_components/face-editor/KeyframeInspector.tsx) |
| Arm overrides (same four fields as emotions)     | Keyframe inspector — add `arm_*` fields like any other param                                                                                                                         |
| Loop duration                                    | Verb timeline panel                                                                                                                                                                  |
| Preview playhead / speed                         | Verb timeline panel + [`FaceStage`](src/app/_components/face-editor/FaceStage.tsx) canvas                                                                                            |

Every verb has a timeline: `VerbThinking`, `VerbReading`, `VerbWriting`,
`VerbExecuting`, `VerbStraining`, `VerbSleeping`, `VerbWaking`,
`VerbAttractingAttention` and `VerbCelebrating`. In the shipped config each
is what one of the firmware's triggers plays (`triggers`, §3). The firmware
plays the Waking, Attention and Celebrating triggers as short overlays
(fired once, then back to what was playing, or on to what the firmware
named to follow).

Verb rows in the generated header are `FACE_ROW_EMPTY` (all zeros including
arm); tune arm per verb in the timeline.

### Verb sound — `kVerbSounds`

| What                                             | UI location                                                                                                                                                              |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Notes: start, length, pitch                      | **Verbs** page → **Audio** → [`PianoRoll.tsx`](src/app/_components/face-editor/PianoRoll.tsx)                                                                             |
| A note's envelope, waveform, amplitude and noise | [`NoteInspector.tsx`](src/app/_components/face-editor/NoteInspector.tsx)                                                                                                  |
| Once, or with every loop                         | **Sound plays** in the verb timeline panel                                                                                                                               |

One entry per verb timeline, with the timeline's loop length. A note starts on
a 60 ms frame, lasts a whole number of frames and ends inside the loop; up to
48 per verb. Times are in ms, levels in percent. In the snapshot and the
generated TypeScript the notes sit on the verb's timeline (`sound_loop`,
`notes`); the firmware header keeps them in their own table so `VerbTimeline`
is unchanged. Only `sultana-bot-v4` plays them.

---

### Preview-only (does **not** write config)

| What                   | UI location                                                                                          | Notes                                                                              |
| ---------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Blend sample point V/A | **Emotions** page → valence/arousal sliders in `BlendPanel`                                           | Moves preview only; does not update `kEmotionPoints` unless you drag an **anchor** |
| Static face override   | **Static mode** panel ([`StaticModePanel.tsx`](src/app/_components/face-editor/StaticModePanel.tsx)) | `staticOverride` for preview + C++ copy snippet; does **not** patch `kBaseTargets` |
| Read/write code streams | [`StreamEffectPanel.tsx`](src/app/_components/face-editor/StreamEffectPanel.tsx)                    | Previews the effects drawn while the agent reads or writes                          |
| Emotion / verb buttons | [`EmotionButtons.tsx`](src/app/_components/face-editor/EmotionButtons.tsx), [`VerbButtons.tsx`](src/app/_components/face-editor/VerbButtons.tsx) | Send V/A or a verb to the robot through the bridge; do not edit stored tables      |
| Logs, Control pages    | [`LogReplayPanel.tsx`](src/app/_components/face-editor/LogReplayPanel.tsx), [`control/`](src/app/_components/control/) | Runtime only: replay turn logs; simulated agent, arm hold, emotion drivers, custom broadcast. Robot settings are in the bridge's dashboard |

---

## 3. Not edited in the UI (today)

These are loaded into session state, included in **Save**, and round-trip unchanged
unless you edit the snapshot by hand.

### Schema limits

-   `verbKeyframeOverridesMax`, `verbKeyframesMax`
-   `bobAmpFollowEmotionArm` (sentinel `0x8000` for “follow arm” bob amplitude)

The firmware fixes the two limits, and the capacities of 32 emotions and 24
verbs, in `FacePreset.h`. The generated header asserts that they match, so a
firmware with other limits doesn't build with it.

### Triggers, breathing, the resting emotion and colours

| Field             | What the firmware does with it                                                        |
| ----------------- | ------------------------------------------------------------------------------------- |
| `triggers`        | `EventRouter` sets a trigger (`thinking`, `reading`, `writing`, `executing`, `straining`, `asleep`, `waking`, `attention`, `celebrating`), never a verb; this says which verb each plays. `null` plays nothing. A verb here needs a timeline |
| `emotionBreathes` | Whether the face breathes while that emotion's row shows                              |
| `restingEmotion`  | The emotion the snap starts at and falls back to, so the expression while no verb plays. The activity dots are hidden at it |
| `colours`         | The background, and the eyes, mouth and text. Mood-ring colours stay in each row's `ring_*` |

In the generated header they are `kTriggerVerbs`, the `kExpressionBreathes`
bit of `kExpressionFlags`, `kRestingEmotion`, and `kBackground` /
`kForeground`. The editor's preview takes its background, foreground and
breathing rule from the same fields.

None has an editor UI. To change one, edit it in
`FACE_CONFIG_DATA.snapshot.json` and run `npm run emit-config`. Colours are
not a robot's own setting, so this is the only way to change them.

### `kBaseTargets` for verbs

**Still read at runtime**, but **not exposed in the editor UI**; verbs get their
geometry from timelines.

In [`BuiltinPreset.generated.h`](../robot/sultana-bot-v4/src/face/BuiltinPreset.generated.h)
verb rows are emitted as `FACE_ROW_EMPTY`; their geometry and arm come from
`kVerbTimelines`.

Runtime behaviour (firmware [`FrameEffective.cpp`](../robot/sultana-bot-v4/src/face/FrameEffective.cpp),
editor [`frameController.ts`](src/app/_lib/face-engine/frameController.ts)):

1. Resolve expression → `baseTargets[expression]` (or blended emotion base during verb preview).
2. **`tickEffectiveParams`**: smooth toward base, sample verb timeline, **`combineEmotionVerbFace`** → one `FaceParams` row (32 fields, including arm and LED).
3. **`MotionBehaviors::tick`**: drive the arm (servo on v3, stepper on v4) from effective `arm_*` fields.
4. **`FrameController`**: body bob maps **live arm angle** (`Motion::currentOffsetDeg()`) across min→max deg to ±`bob_amplitude_px` (from idle row).

Loop order on device: `SceneContextFill` → `tickEffectiveParams` → `MotionBehaviors` → `Motion::tick` → `Face::tick`.

### Idle / blink / gaze / bob — `kIdleAnim`

Per-expression blink intervals, gaze style (`Off`, `IdleRandom`, `Orbit`, `ScanX`),
scan/amplitude fields, `bob_amplitude_px` (or the sentinel
`kBobAmpFollowEmotionArm`, which means "use `kFrameAnim.emotion_bob_amp_follow_arm`",
3 px today).

Body bob **position** follows commanded arm angle, not a separate phase clock tied
to `arm_period_ms`. See [`docs/firmware/MOTION.md`](../docs/firmware/MOTION.md).

**Planned:** dedicated `kIdleAnim` editor UI.

### Simulation tunables

| Table                  | Purpose                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------- |
| `kEmotionSim`          | Emotion activation / valence smoothing, snap hysteresis                               |
| `kFrameAnim`           | Tick rate, geometry smooth tau, breath, mood ring tau, defaults (its `thinking_flip_*` fields are unused since the tilt-flip was removed) |
| `kVerbSim`             | Strain delay, default overlay duration                                                |
| `kVerbTransitionDurMs` | Cross-fade when switching verb timelines                                              |

**Planned:** single “simulation / tuning” panel in the editor.

### Derived data (not hand-edited)

-   `emotionTriangulation.triangles` — always Delaunay from `kEmotionPoints` / anchors
-   `emotionTriangulation.domain` — fixed `[-1,1] × [0,1]`

---

## 4. Planned editor directions

1. **Schema** — renaming emotions and verbs; pick order and expression mapping UI.
2. **Verbs** — timelines remain primary; optional UI for verb `kBaseTargets` base rows.
3. **Idle** — `kIdleAnim` editor (blink, gaze, bob amplitude policy).
4. **Sim panel** — `kEmotionSim` / `kFrameAnim` / `kVerbSim` / transition ms in one place.
5. **v4 hardware** — speaker data, written to both robots (v3 ignores it). LED ring data is done (schema v4).
6. **Triggers and colours** — UI for `triggers`, `emotionBreathes`, `restingEmotion` and `colours`. [`docs/face-presets/PLAN.md`](../docs/face-presets/PLAN.md) plans them for the editor's move into the bridge's site.

Arm tuning is **in scope today** via emotion inspector and verb keyframes — no
separate `kArmPresets` / `kMotion` tables.

---

## 5. Quick reference — pages

```
┌──────────────────────────────────────────────────────────────┐
│  Sultana  Emotions  Verbs  Logs  Control      bridge status  │
├──────────────────────────────────────────────────────────────┤
│  Save Face Config Data (Emotions and Verbs, left sidebar)    │
├──────────────────────────────────────────────────────────────┤
│  EMOTIONS                                                    │
│    BlendPanel: V/A sliders, blend diagram (anchor drag)      │
│    EmotionSchemaPanel: add / remove emotions                 │
│    EmotionButtons, VerbButtons: send to the robot            │
│    → EmotionPointInspector: kBaseTargets[emotion] (no LED)   │
│                                                              │
│  VERBS                                                       │
│    VerbTimelinePanel + KeyframeInspector: kVerbTimelines     │
│    (arm_* and led_* overrides optional per keyframe)         │
│    VerbSchemaPanel: add / remove verbs                       │
│                                                              │
│  LOGS       replay bridge turn logs to the robot             │
│  CONTROL    simulated agent, arm hold, emotion drivers,      │
│             custom broadcast, live bridge feed (runtime)     │
└──────────────────────────────────────────────────────────────┘
```

---

## 6. Files touched by Save

| Output                 | Path                                                                  |
| ---------------------- | --------------------------------------------------------------------- |
| TypeScript data        | `face-editor/src/app/_lib/face-engine/FACE_CONFIG_DATA.ts`            |
| Reload snapshot        | `face-editor/src/app/_lib/face-engine/FACE_CONFIG_DATA.snapshot.json` |
| Firmware built-in preset | `robot/<robot>/src/face/BuiltinPreset.generated.h`                  |

`<robot>` is each of `FIRMWARE_TARGETS` in
[`paths.ts`](src/app/_lib/face-config-codegen/paths.ts): `sultana-bot-v4`, then
`sultana-bot-v3`. Both get the same file. It holds every table: expressions,
base rows, idle rows, emotion points, pick order, the triangulation, verb
slugs, timelines and notes, the trigger map, the tunables and the two
colours.

Codegen: [`src/app/_lib/face-config-codegen/`](src/app/_lib/face-config-codegen/) (Node,
`delaunator`, no Python);
[`emitBuiltinPresetH.ts`](src/app/_lib/face-config-codegen/emitBuiltinPresetH.ts)
writes the header. Older snapshots (schema v2 to v6) migrate to v7 on
load ([`migrateSchema.ts`](src/app/_lib/face-config-codegen/migrateSchema.ts)).
