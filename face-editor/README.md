# Face editor

A Next.js app for designing Sultana's face. It runs a TypeScript port of the
firmware's face engine in the browser, so you see exactly what the robot will
draw, and its **Save** button generates the face data the firmware compiles.

What you can edit:

- **Emotions:** where each emotion sits on the valence/arousal map, and its
  face and arm values (each with a blend strength). Add and remove emotions.
- **Verbs:** the keyframed timeline each verb (Thinking, Reading, Writing,
  Executing, Sleeping, …) plays over the emotion's face. Add and remove verbs.

[`EDITOR_OUTPUT.md`](EDITOR_OUTPUT.md) lists every table in the face config
and which ones the UI edits.

## Run it

```bash
cd face-editor
npm install
npm run dev
```

Then open http://localhost:3999.

## Tabs

| Tab | What it does |
|---|---|
| **Emotions** | The blend diagram: drag emotion anchors, move the valence/arousal sample point, click an anchor to edit that emotion's values. Add or remove emotions. Emotion buttons send the robot to an emotion. |
| **Verbs** | Pick a verb, edit its keyframes and loop length, play it back over any emotion. Add or remove verbs. |
| **Logs** | Load a bridge turn log (from `sultana-app/common/bridge/logs/` or a file), step through it, and replay it to the bridge so the robot and app act it out. |
| **Settings** | Robot display mode (face, text, debug) and whether the arm motors move. |

## Saving

**Save Face Config Data** (`POST /api/saveData`) writes:

| File | Used by |
|---|---|
| `src/app/_lib/face-engine/FACE_CONFIG_DATA.ts` | this editor's engine |
| `src/app/_lib/face-engine/FACE_CONFIG_DATA.snapshot.json` | this editor, on load |
| `robot/sultana-bot-v4/src/face/FACE_CONFIG_DATA.h` and the same path in `sultana-bot-v3` | firmware: every face, verb and idle table |
| `robot/sultana-bot-v4/src/behaviour/EmotionTriangulation.h` (and v3) | firmware: the emotion blend mesh |
| `robot/sultana-bot-v4/src/face/VerbEnum.generated.h` (and v3) | firmware: the verb enum and its name table |

Both robots get identical headers; v4 is the primary robot, and a robot
ignores data for hardware it doesn't have. The list of robots is
`FIRMWARE_TARGETS` in
[`face-config-codegen/paths.ts`](src/app/_lib/face-config-codegen/paths.ts).

To regenerate everything from the snapshot without the UI (for example after
changing an emitter): `npm run emit-config`.

After saving, rebuild the firmware, and the Sultana app if you want its face to
match.

## Talking to the robot

Emotion and verb buttons, Logs replay and Settings send commands to the bridge
at `http://localhost:8787` (its `/api/raw/*` and `/hooksRaw/*` routes), which
passes them on to the robot and the app. Those routes need the bridge's token:
put it in `face-editor/.env` (gitignored) and restart `npm run dev`:

```
NEXT_PUBLIC_BRIDGE_TOKEN=...
```

With the Sultana app's built-in bridge, the token is in the app's Settings,
under Setup ▸ Robot.

## Code layout

```
src/app/
  page.tsx                    # the editor (FaceSimulator)
  api/                        # loadFaceConfig, saveData, bridgeLogs (server-side, Node)
  _components/face-editor/    # the UI
  _lib/face-engine/           # TS port of the firmware face stack; no React (see its README)
  _lib/face-config-codegen/   # load, validate and emit the face config (.ts, .h, snapshot)
  _lib/face-editor/           # UI helpers: bridge client, blend diagram maths, log replay
scripts/emit-face-config.ts   # npm run emit-config
```

`_lib/face-engine/` is a hand port of the firmware's C++ (`FaceRenderer`,
`FrameController`, `EmotionBlend`, `VerbTimeline`, …). When that firmware code
changes, port the change here too, or the preview stops matching the robot.
