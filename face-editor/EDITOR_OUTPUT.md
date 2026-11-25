# Face editor — `FACE_CONFIG_DATA` coverage

Context for future editor work. Describes what lives in the session
`FaceConfigState` (mirrored in generated
[`FACE_CONFIG_DATA.ts`](src/app/_lib/face-engine/FACE_CONFIG_DATA.ts) and in
each robot's `src/face/FACE_CONFIG_DATA.h`, e.g.
[`robot/sultana-bot-v4/src/face/FACE_CONFIG_DATA.h`](../robot/sultana-bot-v4/src/face/FACE_CONFIG_DATA.h)),
what the UI can change today, and what is save-only / hand-edited.

**Load path:** `GET /api/loadFaceConfig` → snapshot JSON if present, else shipped
`FACE_CONFIG_DATA.ts` + Delaunay from `kEmotionPoints`.

**Save path:** **Save Face Config Data** → `POST /api/saveData` → regenerates
`FACE_CONFIG_DATA.ts` and `.snapshot.json`, and for every robot in
`FIRMWARE_TARGETS` (v4 then v3) `FACE_CONFIG_DATA.h`, `EmotionTriangulation.h`
and `VerbEnum.generated.h`. `npm run emit-config` does the same from the
snapshot, without the UI.

**Schema v3:** each `kBaseTargets` row is **28** `ParamI16` cells — face geometry,
mood ring, and four **arm** fields (`arm_min_deg`, `arm_max_deg`,
`arm_period_ms`, `arm_interval_ms`). Legacy `kArmPresets`, `kMotion`, and
`kMotionRuntime` tables were removed; arm timing is always milliseconds.

---

## 1. High-level map of `FaceConfigState`

| Section                 | Role                                                                                      |
| ----------------------- | ----------------------------------------------------------------------------------------- |
| **Expression schema**   | List of `Face::Expression` values (22 today: 13 emotions, 9 verbs), flagged emotion or verb |
| **Named emotions (13)** | V/A anchors, pick order, mapping to expression indices                                    |
| **Triangulation**       | Delaunay mesh over emotion anchors (computed at load/save, not stored as source of truth) |
| **`kBaseTargets`**      | One 28-cell `ParamI16` row per expression (face + ring + arm; value + strength per field) |
| **`kVerbTimelines`**    | Per-verb keyframed override tracks (time → partial field overrides, including arm)        |
| **`kIdleAnim`**         | Per-expression blink, gaze, and face-bob **amplitude** policy (not arm period)            |
| **Sim tunables**        | `kEmotionSim`, `kFrameAnim`, `kVerbSim`, `kVerbTransitionDurMs`                           |

Types and helpers live in [`faceConfigTypes.ts`](src/app/_lib/face-engine/faceConfigTypes.ts)
(enums, `P()`, `expressionIndexFromName`, etc.). Generated files are **data only**.

---

## 2. Edited in the UI (today)

### Emotion and verb lists — the schema

| What                   | UI location                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------------- |
| Add / remove emotions  | **Emotions** tab → [`EmotionSchemaPanel.tsx`](src/app/_components/face-editor/EmotionSchemaPanel.tsx)    |
| Add / remove verbs     | **Verbs** tab → [`VerbSchemaPanel.tsx`](src/app/_components/face-editor/VerbSchemaPanel.tsx) (verbs the firmware's behaviour code uses can't be removed) |

Adding or removing one rewrites the expression list, `kBaseTargets`,
`kIdleAnim`, the emotion tables and the generated verb enum on Save.

**Not in UI:** renaming, `kPickOrderIndices`, `kNamedEmotionToExpressionIndex`
(both maintained automatically when emotions are added or removed).

### Emotion V/A map — `kEmotionPoints` + triangulation

| What                                        | UI location                                                                                                                         |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Anchor positions `(v, a)` per named emotion | **Emotions** tab → blend diagram canvas ([`BlendPanel.tsx`](src/app/_components/face-editor/BlendPanel.tsx)): drag emotion anchors |
| Triangle mesh                               | Recomputed automatically (`delaunator`) on drag and before save                                                                     |

`emotionPoints` and `emotionTriangulation.anchors` stay in sync when anchors move
([`syncEmotionPointFromAnchor`](src/app/_lib/face-engine/emotionTriangulationLive.ts)).

---

### Emotion face + arm geometry — `kBaseTargets` (emotion rows)

| What                                                     | UI location                                                                                                                                                      |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Per-field **value** and **strength** for a named emotion | **Emotions** tab → click anchor on blend diagram → [`EmotionPointInspector.tsx`](src/app/_components/face-editor/EmotionPointInspector.tsx) (`ParamSliderGrid`) |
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
| Keyframe times, override fields/values/strengths | **Verbs** tab → [`VerbTimelinePanel.tsx`](src/app/_components/face-editor/VerbTimelinePanel.tsx) + [`KeyframeInspector.tsx`](src/app/_components/face-editor/KeyframeInspector.tsx) |
| Arm overrides (same four fields as emotions)     | Keyframe inspector — add `arm_*` fields like any other param                                                                                                                         |
| Loop duration                                    | Verb timeline panel                                                                                                                                                                  |
| Preview playhead / speed                         | Verb timeline panel + [`FaceStage`](src/app/_components/face-editor/FaceStage.tsx) canvas                                                                                            |

Every verb has a timeline: `VerbThinking`, `VerbReading`, `VerbWriting`,
`VerbExecuting`, `VerbStraining`, `VerbSleeping`, `VerbWaking`,
`VerbAttractingAttention` and `VerbCelebrating`. The firmware plays the last
three as short overlays (fired once, then back to the previous verb).

Shipped verb rows in `FACE_CONFIG_DATA` use `FACE_ROW_EMPTY` (all zeros including
arm); tune arm per verb in the timeline or by editing generated data.

---

### Preview-only (does **not** write config)

| What                   | UI location                                                                                          | Notes                                                                              |
| ---------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Blend sample point V/A | **Emotions** tab → valence/arousal sliders in `BlendPanel`                                           | Moves preview only; does not update `kEmotionPoints` unless you drag an **anchor** |
| Static face override   | **Static mode** panel ([`StaticModePanel.tsx`](src/app/_components/face-editor/StaticModePanel.tsx)) | `staticOverride` for preview + C++ copy snippet; does **not** patch `kBaseTargets` |
| Read/write code streams | [`StreamEffectPanel.tsx`](src/app/_components/face-editor/StreamEffectPanel.tsx)                    | Previews the effects drawn while the agent reads or writes                          |
| Emotion / verb buttons | [`EmotionButtons.tsx`](src/app/_components/face-editor/EmotionButtons.tsx), [`VerbButtons.tsx`](src/app/_components/face-editor/VerbButtons.tsx) | Send V/A or a verb to the robot through the bridge; do not edit stored tables      |
| Logs, Settings tabs    | [`LogReplayPanel.tsx`](src/app/_components/face-editor/LogReplayPanel.tsx), [`SettingsPanel.tsx`](src/app/_components/face-editor/SettingsPanel.tsx) | Runtime only: replay turn logs, robot display mode, arm motors on/off             |

---

## 3. Not edited in the UI (today)

These are loaded into session state, included in **Save**, and round-trip unchanged
unless you edit the generated files by hand.

### Schema limits

-   `verbKeyframeOverridesMax`, `verbKeyframesMax`
-   `bobAmpFollowEmotionArm` (sentinel `0x8000` for “follow arm” bob amplitude)

### `kBaseTargets` for verbs

**Still read at runtime**, but **not exposed in the editor UI**; verbs get their
geometry from timelines.

Firmware comment ([`FACE_CONFIG_DATA.h`](../robot/sultana-bot-v4/src/face/FACE_CONFIG_DATA.h)):

> Verb / overlay rows are zero-filled; geometry and arm come from `kVerbTimelines`.

Runtime behaviour (firmware [`FrameEffective.cpp`](../robot/sultana-bot-v4/src/face/FrameEffective.cpp),
editor [`frameController.ts`](src/app/_lib/face-engine/frameController.ts)):

1. Resolve expression → `baseTargets[expression]` (or blended emotion base during verb preview).
2. **`tickEffectiveParams`**: smooth toward base, sample verb timeline, **`combineEmotionVerbFace`** → one `FaceParams` row (28 fields, including arm).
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
5. **v4 hardware** — LED ring and speaker data, written to both robots (v3 ignores it).

Arm tuning is **in scope today** via emotion inspector and verb keyframes — no
separate `kArmPresets` / `kMotion` tables.

---

## 5. Quick reference — UI tabs

```
┌──────────────────────────────────────────────────────────────┐
│  Save Face Config Data                                       │
├──────────────────────────────────────────────────────────────┤
│  [ Emotions ] [ Verbs ] [ Logs ] [ Settings ]                │
├──────────────────────────────────────────────────────────────┤
│  EMOTIONS                                                    │
│    BlendPanel: V/A sliders, blend diagram (anchor drag)      │
│    EmotionSchemaPanel: add / remove emotions                 │
│    EmotionButtons, VerbButtons: send to the robot            │
│    → EmotionPointInspector: kBaseTargets[emotion] (28 fields)│
│                                                              │
│  VERBS                                                       │
│    VerbTimelinePanel + KeyframeInspector: kVerbTimelines     │
│    (arm_* overrides optional per keyframe)                   │
│    VerbSchemaPanel: add / remove verbs                       │
│                                                              │
│  LOGS       replay bridge turn logs to the robot             │
│  SETTINGS   robot display mode, arm motors on/off            │
│  Bridge control → /control: simulated agent, arm, colours,   │
│                   live bridge feed (runtime only)            │
└──────────────────────────────────────────────────────────────┘
```

---

## 6. Files touched by Save

| Output                 | Path                                                                  |
| ---------------------- | --------------------------------------------------------------------- |
| TypeScript data        | `face-editor/src/app/_lib/face-engine/FACE_CONFIG_DATA.ts`            |
| Reload snapshot        | `face-editor/src/app/_lib/face-engine/FACE_CONFIG_DATA.snapshot.json` |
| Firmware data          | `robot/<robot>/src/face/FACE_CONFIG_DATA.h`                           |
| Firmware triangulation | `robot/<robot>/src/behaviour/EmotionTriangulation.h`                  |
| Firmware verb enum     | `robot/<robot>/src/face/VerbEnum.generated.h`                         |

`<robot>` is each of `FIRMWARE_TARGETS` in
[`paths.ts`](src/app/_lib/face-config-codegen/paths.ts): `sultana-bot-v4`, then
`sultana-bot-v3`.

Codegen: [`src/app/_lib/face-config-codegen/`](src/app/_lib/face-config-codegen/) (Node,
`delaunator`, no Python). Snapshot v2 configs migrate to v3 on load
([`migrateSchemaV3.ts`](src/app/_lib/face-config-codegen/migrateSchemaV3.ts)).
