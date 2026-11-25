# `face-engine`

TypeScript ports of the sultana-bot-v4 face stack (first ported from v3 by the former `control/scripts/` simulators):

-   **`faceParams.ts`** — `PARAM_FIELDS` order and `FaceParams` type (matches firmware row layout).
-   **`presets.ts`** — per-expression `NEW_TARGETS` and helpers.
-   **`emotionTriangulationLive.ts`** — Delaunay mesh from `kEmotionPoints` at load; firmware uses baked `EmotionTriangulation.h`.
-   **`emotionBlend.ts`** — barycentric blend in (V, A); depends on triangulation + `baseTargetForExpression` from presets (no circular import with the frame controller).
-   **`frameController.ts`** — RAF driver: tweens, blink, gaze, body bob, static/blend modes, arm overlay.
-   **`faceRenderer.ts`** — draws into a 360×360 sprite, v4's panel (port of `FaceRenderer.cpp` and `MoodRingRenderer.cpp`).
-   **`screenGeometry.ts`** — port of `core/ScreenGeometry.h`: face data stays in 240-unit design space and the renderers scale it by 1.5 where they draw, as the firmware does.
-   **`ledRing.ts`** — port of `face/LedSpotlight.cpp`: how the four `led_*` fields light the eight LEDs on v4's base, plus their defaults and units.
-   **`tftSprite.ts`** / **`robotSettings.ts`** — browser TFT shim and named colours.

**Rule:** no imports from `react` or `next/*` in this folder.
