# `face-engine`

TypeScript ports of the sultana-bot-v4 face stack (first ported from v3 by the former `control/scripts/` simulators):

-   **`faceParams.ts`** — `PARAM_FIELDS` order and `FaceParams` type (matches firmware row layout).
-   **`presets.ts`** — the expression list and `baseTargetForExpression` (base rows from the live config).
-   **`emotionTriangulationLive.ts`** — Delaunay mesh from `kEmotionPoints` at load; firmware uses the mesh baked into its built-in preset (`kAnchors` and `kTriangles` in `BuiltinPreset.generated.h`).
-   **`emotionBlend.ts`** — barycentric blend in (V, A); depends on triangulation + `baseTargetForExpression` from presets (no circular import with the frame controller).
-   **`frameController.ts`** — RAF driver: tweens, blink, gaze, body bob, static/blend modes, arm overlay. Takes the background and foreground colours and the breathing rule from the face config (`colours`, `emotionBreathes`, `triggers.asleep`), as the firmware takes them from its preset.
-   **`faceRenderer.ts`** — draws into a 360×360 sprite, v4's panel (port of `FaceRenderer.cpp` and `MoodRingRenderer.cpp`).
-   **`screenGeometry.ts`** — port of `core/ScreenGeometry.h`: face data stays in 240-unit design space and the renderers scale it by 1.5 where they draw, as the firmware does.
-   **`ledRing.ts`** — port of `face/LedSpotlight.cpp`: how the four `led_*` fields light the eight LEDs on v4's base, plus their defaults and units.
-   **`verbTimeline.ts`**, **`sceneFaceCombine.ts`**, **`effectsRenderer.ts`** — ports of `VerbTimeline.cpp`, `SceneTypes.cpp` (combining an emotion row with a verb's) and `EffectsRenderer.cpp` (the read/write code streams).
-   **`emotionArmSim.ts`** / **`emotionArmBob.ts`** — the arm's emotion sweep, as `hal/Motion.cpp` runs it, and the body bob that follows it.
-   **`FACE_CONFIG_DATA.ts`**, **`faceConfigTypes.ts`**, **`faceConfigState.ts`**, **`faceSchema.ts`**, **`verbCatalog.ts`**, the `mutable*.ts` and `faceConfig*.ts` helpers — the face config itself: the saved data, its types and schema, and the editor's live, editable copy.
-   **`tftSprite.ts`** / **`robotSettings.ts`** — browser TFT shim, and the two colours the renderer draws with, `background` and `foreground` (`frameController.ts` sets both from the face config's `colours`).

**Rule:** no imports from `react` or `next/*` in this folder.
