# Face editor

> The bridge's site now has the Face Editor (`/face` on a hosted bridge:
> [`bridge-server/README.md`](../bridge-server/README.md#the-face-editor)),
> where the presets stored with an account are made and edited, with pages
> this app never had (General, Triggers, Colours). This app is still what
> writes the **built-in** preset into the firmware, and is kept for that
> until a script does it ([the plan](../docs/face-presets/PLAN.md), step 9).

A Next.js app for designing Sultana's face. It runs a TypeScript port of the
firmware's face engine in the browser, so you see exactly what the robot will
draw, and its **Save** button generates the face data the firmware compiles:
its built-in face preset.

What you can edit:

- **Emotions:** where each emotion sits on the valence/arousal map, and its
  face and arm values (each with a blend strength). Add and remove emotions.
- **Verbs:** the keyframed timeline each verb (Thinking, Reading, Writing,
  Executing, Sleeping, …) plays over the emotion's face. Add and remove verbs.

The config also says which verb the firmware plays for each of its triggers,
which emotions breathe, which emotion is the resting one, and the face's
background and foreground colours. These have no UI yet: they are edited in
the snapshot file (see [Saving](#saving)).

[`EDITOR_OUTPUT.md`](EDITOR_OUTPUT.md) lists every table in the face config
and which ones the UI edits.

## Run it

```bash
cd face-editor
npm install
npm run dev
```

Then open http://localhost:3999.

## Pages

The home page (`/`, or click **Sultana** in the header) has no controls:
Sultana drawn as the Mac app draws her, with what she's doing and feeling
shown below. She acts out a looping demo turn until an agent's events arrive
through the bridge; then she mirrors that agent, and returns to the demo
after 60 s without events. The mirroring is a TypeScript port of the
firmware's event rules ([`liveBehaviour.ts`](src/app/_lib/face-editor/liveBehaviour.ts),
from [`docs/firmware/EVENT_RULES.md`](../docs/firmware/EVENT_RULES.md)), so
keep it in step when those rules change. The page runs its own copy of the
face engine from the saved face config; the editor's pauses meanwhile, since
the two would share verb cross-fade state.

Every page has the same header: the page links, and on the right the bridge
connection (its address, a key, and on a hosted bridge the bus; all
remembered for every page), whether it's up, and who's connected (robots,
the Sultana app, browsers). The editor stays loaded as you
move between pages, so unsaved changes survive; Save is on Emotions and Verbs.

| Page | What it does |
|---|---|
| **Emotions** (`/emotions`) | The blend diagram: drag emotion anchors, move the valence/arousal sample point, click an anchor to edit that emotion's values. Add or remove emotions. Emotion buttons send the robot to an emotion. |
| **Verbs** (`/verbs`) | Pick a verb, edit its keyframes and loop length, play it back over any emotion. Add or remove verbs. **Audio** swaps the keyframe tracks for a piano roll of the verb's notes (below). |
| **Logs** (`/logs`) | Load a bridge turn log (listed from `bridge-server/logs/`, where a bridge started in `bridge-server/` writes them; otherwise open the file), step through it, and replay it to the bridge so the robot and app act it out. |
| **Control** (`/control`) | Drives the robot through the bridge without a real agent, and shows everything the bridge broadcasts (below). |

The piano roll (Verbs ▸ Audio) holds the notes the robot's speaker plays
with a verb: four octaves, C2 to C6, on the same 60 ms frames as the
keyframes. Click an empty cell for a note (a triangle wave at half level
with a short release; an outline under the pointer shows where it would go,
with its name beside it), drag a note to move it in time and pitch, drag its
right edge to change its length; Delete removes the selected note and the
arrow keys nudge it. The roll's rows stretch so the page fills the window. The right-hand column shapes the selected note: its envelope
(drawn above four sliders for attack, decay, sustain and release), waveform,
amplitude, and a noise level that adds pitched noise on a second voice. The
robot has four voices; where the notes ask for more, the ruler is marked red.
**Sound plays** sets whether the robot plays the notes once when the verb
starts or with every loop of the animation. Playback here sounds the notes
as the playhead crosses them, through a port of the robot's synth
([`public/verb-synth.worklet.js`](public/verb-synth.worklet.js)); the
speaker button silences the page only.

Control's sections:

| Section | What it does |
|---|---|
| **Simulated agent** | Start and end a session and turns (done, failed, stopped), read/write/run activities, and a permission request you can allow or deny. Sent as the `simulator` agent, so the robot and the app run their whole event pipeline. |
| **Arm position** | Hold the arm at an angle for a while. |
| **Emotion drivers** | Nudge valence and arousal; hold valence at a target, as an open permission prompt does. |
| **Custom broadcast** | Send any JSON object to every WebSocket client. |
| **Robot settings** | A link to the bridge's dashboard, where display mode, arm movement and sound are set for each robot. |
| **Bridge feed** | The live WebSocket stream: agent events from every agent, raw commands, open permission requests. |

## Saving

**Save Face Config Data** (`POST /api/saveData`) writes:

| File | Used by |
|---|---|
| `src/app/_lib/face-engine/FACE_CONFIG_DATA.ts` | this editor's engine |
| `src/app/_lib/face-engine/FACE_CONFIG_DATA.snapshot.json` | this editor, on load |
| `robot/sultana-bot-v4/src/face/BuiltinPreset.generated.h` and the same path in `sultana-bot-v3` | firmware: the built-in face preset. Every table: faces, idle rows, the emotion blend mesh, verbs with their timelines and notes, which verb each trigger plays, the tuning numbers, the two colours |

Both robots get the same header; v4 is the primary robot, and a robot
ignores data for hardware it doesn't have. The header is data only: its
types are the firmware's own, in `src/face/FacePreset.h`. The list of robots
is `FIRMWARE_TARGETS` in
[`face-config-codegen/paths.ts`](src/app/_lib/face-config-codegen/paths.ts).

To regenerate everything from the snapshot without the UI (for example after
changing an emitter): `npm run emit-config`. The same command applies a hand
edit to the snapshot, which is how the parts of the config with no UI are
changed: `triggers`, `emotionBreathes`, `restingEmotion` and `colours`
([`EDITOR_OUTPUT.md`](EDITOR_OUTPUT.md) says what each holds).

After saving, rebuild the firmware, and the Sultana app if you want its face to
match. Then run `make golden` in `robot/sultana-bot-v4/host` and
`robot/sultana-bot-v3/host`, and commit what it rewrites with the save:
`fixtures/builtin.blob` is the built-in preset as a device would download
it, and both robots' tests and the bridge's compare against it. The values
a field may hold have limits the firmware enforces
([`docs/firmware/PRESET_BLOB.md`](../docs/firmware/PRESET_BLOB.md)); the
sliders stay inside them.

## Talking to the robot

Emotion and verb buttons, Logs replay and the Control page send commands to
the bridge at `http://localhost:8787` (its `/api/raw/*` and `/hooksRaw/*`
routes), which passes them on to the robot and the app. Which bridge is set
in the header of every page (Bridge, Key and, on a hosted bridge, Bus; press
Use or Return), and kept in the browser:

- **Bridge:** its address.
- **Key:** the bridge's token. Leave it empty to use the one in
  `face-editor/.env` (gitignored; restart `npm run dev` after changing it):
  ```
  NEXT_PUBLIC_BRIDGE_TOKEN=...
  ```
  With the Sultana app's built-in bridge, the token is in the app's Settings,
  under Setup ▸ Robot.
- **Bus:** appears for a hosted bridge, which has many. Choose the one to
  drive and watch.

For a hosted bridge, make the editor a key in the bridge's dashboard
(Devices ▸ Add a machine or tool) and paste it as the Key.

Everything the editor sends is bus-wide: every robot following the bus acts
on it. A robot's own settings (display mode, arm movement on or off, sound)
are not set here: the Control page links to the bridge's dashboard, which
sets them per robot and shows what each is set to. The face's colours are
not a robot's setting: they are part of the face config (`colours`).

## Code layout

```
src/app/
  (editor)/layout.tsx         # every page: EditorShell (header + one FaceSimulator)
  (editor)/page.tsx, */page.tsx  # home, emotions, verbs, logs, control: empty; the URL picks the view
  api/                        # loadFaceConfig, saveData, bridgeLogs (server-side, Node)
  _components/EditorShell.tsx, EditorHeader.tsx
  _components/face-editor/    # the editor's UI (FaceSimulator and its panels)
  _components/control/        # the Control page's UI
  _components/home/           # the home page: RobotFigure (the Mac app's drawing) and the demo
  _lib/face-engine/           # TS port of the firmware face stack; no React (see its README)
  _lib/face-config-codegen/   # load, validate and emit the face config (.ts, .h, snapshot)
  _lib/face-editor/           # UI helpers: pages, bridge client, blend diagram maths, log replay, sound preview
public/verb-synth.worklet.js  # the robot's synth for the preview: a port of robot/sultana-bot-v4/src/audio/Synth.cpp
scripts/emit-face-config.ts   # npm run emit-config
```

`_lib/face-engine/` is a hand port of the firmware's C++ (`FaceRenderer`,
`FrameController`, `EmotionBlend`, `VerbTimeline`, …). When that firmware code
changes, port the change here too, or the preview stops matching the robot.
The same goes for the synth in `public/` and the note-following rule in
`_lib/face-editor/verbSoundPreview.ts` (the firmware's `app/VerbSound.cpp`).
