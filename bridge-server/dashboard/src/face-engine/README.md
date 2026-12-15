# `face-engine`

The firmware's face code in TypeScript: ports of the sultana-bot-v4 face
stack, which the site's home page and its Face Editor draw with. When the
firmware's code changes, port the change here too, or the preview stops
matching the robot.

It holds no face data. An engine is made from a preset
(`createFrameController({ faceConfig })`): the home page's from the bridge's
`presets/builtin.json` (`builtin.ts`), the editor's from the preset it
opened. Nothing here names an emotion or a verb.

- **`frameController.ts`**: the engine. Runs on `requestAnimationFrame`:
  tweens, blink, gaze, body bob, the static and blend modes, the arm. Takes
  the background and foreground colours and the breathing rule from the
  preset, as the firmware does.
- **`faceRenderer.ts`**: draws into a 360×360 sprite, v4's panel (port of
  `FaceRenderer.cpp` and `MoodRingRenderer.cpp`).
- **`screenGeometry.ts`**: port of `core/ScreenGeometry.h`. Face data stays
  in the 240-unit design space, and the renderers scale it by 1.5 where they
  draw.
- **`emotionTriangulationLive.ts`**, **`emotionBlend.ts`**: the Delaunay mesh
  over the preset's emotion points, and the barycentric blend across it.
- **`verbTimeline.ts`**, **`sceneFaceCombine.ts`**, **`effectsRenderer.ts`**:
  ports of `VerbTimeline.cpp`, `SceneTypes.cpp` (an emotion's row combined
  with a verb's) and `EffectsRenderer.cpp` (the read and write code
  streams). `verbTimeline.ts` keeps one cross-fade for the page, so only one
  engine should be running at a time.
- **`filledTimeline.ts`**: a verb's timeline as a robot is sent it. In a
  preset each field moves between its own keys; the firmware's sampler holds
  a field that a keyframe leaves out, so the bridge's compiler fills the
  keyframes in between (`src/presets/channels.ts`). The engine samples the
  timeline filled by that same function, so it draws what the robot plays.
- **`ledRing.ts`**: port of `face/LedSpotlight.cpp`: how the four `led_*`
  fields light the eight LEDs on v4's base, with their defaults and units.
- **`ledRingBlend.ts`**: port of the same file's `ledRingBlendTick`: across
  a verb change the ring keeps each verb playing and mixes their lights,
  where the face blends fields. One per engine. `test/led-ring-blend.test.mjs`
  runs it through the scenarios of the firmware's own test.
- **`emotionArmSim.ts`**, **`emotionArmBob.ts`**: the arm's emotion sweep, as
  `hal/Motion.cpp` runs it, and the body bob that follows it.
- **`faceParams.ts`**, **`faceConfigTypes.ts`**, **`engineBase.ts`**: the
  fields of a row, in the firmware's order; the types of a preset's tables;
  the capacities.
- **`faceConfigState.ts`**, **`faceSchema.ts`**, **`faceConfigMutations.ts`**,
  **`verbCatalog.ts`**, **`verbTimelineEdit.ts`**, **`verbNoteEdit.ts`** and
  the `mutable*.ts` helpers: the preset as the editor holds and changes it
  (adding, renaming and removing emotions and verbs, editing keyframes and
  notes). `../preset-document/` turns a stored document into this state and
  back.
- **`tftSprite.ts`**, **`robotSettings.ts`**: a browser stand-in for the
  firmware's sprite, and the two colours the renderer draws with.

**Rule:** no imports from `react` in this folder.
