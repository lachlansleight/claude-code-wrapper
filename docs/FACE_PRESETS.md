# Face presets

A face preset is everything that makes Sultana's face her own: her
emotions, her verbs with their animation and notes, which verb plays when,
her colours, and the numbers that tune how the mood moves. The firmware and
the desktop apps draw whatever preset they are running and name nothing in
it.

There are two kinds:

- **The built-in preset** is compiled into every robot and every copy of the
  app. A device runs it until it is given another, and falls back to it if a
  preset fails. Its source is
  [`bridge-server/presets/builtin.json`](../bridge-server/presets/builtin.json);
  see [Changing the built-in](#changing-the-built-in).
- **An account's presets** are kept by a hosted bridge (a local bridge keeps
  none). An account has up to 20, each starts as a copy of the built-in or
  of another, and each device is given one on its own page. Every save makes
  a new version, and every version is kept.

This page is what a preset holds and how one is edited. The rest is
elsewhere:

| | |
|---|---|
| The routes, storage and limits | [`bridge-server/README.md`](../bridge-server/README.md#face-presets) |
| The compiled form a device downloads | [`firmware/PRESET_BLOB.md`](firmware/PRESET_BLOB.md) |
| How a robot or an app keeps, tries and refuses one | [`firmware/STORED_PRESETS.md`](firmware/STORED_PRESETS.md) |
| Adding a field to a face's row | [`firmware/ADDING_A_FACE_PARAMETER.md`](firmware/ADDING_A_FACE_PARAMETER.md) |
| The plan this was built from | [`archive/face-presets/PLAN.md`](archive/face-presets/PLAN.md) |

## What a preset holds

A preset is stored as one JSON document
([`bridge-server/src/presets/document.ts`](../bridge-server/src/presets/document.ts)
has its types, `validate.ts` its rules). Emotions and verbs are both
**expressions**: rows of the same tables, which the firmware knows by index.

| Part | What it is | Edited on |
|---|---|---|
| Emotions | Up to 32. Each has a point on the mood map (valence −1…1, activation 0…1) and a row of 32 fields: the face's geometry, the ring colour, four arm fields and four LED fields, each a value and a strength (how hard the row insists when rows are blended). | Emotions |
| Triangulation | The mesh over the emotions' points that the face is blended across. Never stored: it is worked out from the points, the same way by the editor, the bridge and the header. | (drag a point) |
| Verbs | Up to 24. Each has a timeline: a loop length and up to 16 keyframes, laid over the emotion's face. A keyframe is a time and the fields that have a key there, each a value and a strength. A field moves in a straight line between its own keys ([below](#a-verbs-keyframes)). A verb's own row is not used. | Verbs |
| Notes | Up to 48 per verb, for the speaker: start, length, pitch (C2 to C6), waveform, level, noise and envelope, played once or with every loop. A robot without a speaker (v3) ignores them. | Verbs ▸ Audio |
| Idle animation | Per expression: how often it blinks, how the gaze wanders (off, random glances, orbit, scan) and how far the body bobs. | General |
| Triggers | Which verb each of the firmware's nine triggers plays, or none: thinking, reading, writing, executing, straining, asleep, waking, attention, celebrating. The firmware decides when a trigger fires ([`firmware/EVENT_RULES.md`](firmware/EVENT_RULES.md)); the preset only says what plays. | Triggers |
| Resting emotion | The emotion the mood rests at, and the face with nothing else to go on. | General |
| Breathing | Which emotions breathe and which hold still. | General |
| Tuning | How fast valence and activation settle, when the face snaps to an emotion, frame intervals, fades, the strain delay, how long a verb played once lasts. | General, Triggers |
| Colours | Background and foreground. Ring colours are fields of each emotion's row. | Colours |

A preset's names are its own. Nothing requires an emotion called neutral or
a verb called thinking: only that there are at least three emotions, that
the resting emotion is one of them, and that a trigger's verb exists.

### A verb's keyframes

Every field is a channel of its own. A keyframe's time is shared by all of
them, but a field only has a key at the keyframes that list it, and it moves
in a straight line from one of its keys to its next whatever other fields
have keys in between: a field keyed at 0 and 1200 ms is half way at 600,
whether or not another field has a key there. After its last key a field
goes on round the end of the loop to its first, and a field with one key
keeps it for the whole loop. A key of strength 0 is where the verb lets go
of the field and the emotion's face shows through: the strength fades out on
the way to it and back in on the way from it. The timeline draws such a key
hollow.

The firmware plays keyframes differently: a field a keyframe leaves out
stays as the keyframe before left it
([`firmware/VERB_SYSTEM.md`](firmware/VERB_SYSTEM.md)). So when the bridge
compiles a preset, and when the Face Editor draws one, each field's value is
written into the keyframes between its keys
(`bridge-server/src/presets/channels.ts`). No firmware needed changing for
it, and the blob's layout is the same.

This is schema 8 of the document. At schema 7 a document's keyframes meant
what the firmware does with them. The bridge still stores and compiles a
schema 7 preset as it is; the Face Editor, on opening one, adds the keys
that say what it used to imply, so it plays as it did, and saves it at
schema 8.

## The Face Editor

On a hosted bridge's site, **Face Editor** in the header
([`bridge-server/README.md`](../bridge-server/README.md#the-face-editor) has
how it is built and how saving works). To use it without an account on the
hosted bridge, run the dev bridges (`node bridge-server/scripts/dev-bridges.mjs`),
open http://localhost:8798 and sign in with `dev-user-token`.

The second row of the header chooses the preset and the page, and holds
**Save**. Edits stay in the page, across all six pages, until Save; the
preview is the TypeScript port of the firmware's face code, so it draws what
a robot will.

- **Preset.** The preset's name, the devices wearing it, its versions (going
  back to one saves it again as the newest), a copy, **Export as JSON**, and
  deleting it (its devices return to the built-in).
- **General.** The resting emotion, the mood's tuning, breathing, frame
  timing, and each expression's idle animation.
- **Emotions.** The mood map: drag an emotion's point, or click it to edit
  its row (the LED fields are left out: they are keyframed in verbs, and
  every emotion row holds their defaults). The valence and activation
  sliders move the preview only. Add, rename, remove.
- **Verbs.** Pick a verb, edit its keyframes and loop length, and play it
  over any emotion. **Audio** swaps the keyframe tracks for a piano roll of
  the verb's notes, on the same 60 ms frames: click an empty cell for a
  note, drag one to move it in time and pitch, drag its right edge for
  length; Delete removes the selected note and the arrow keys nudge it. The
  column on the right shapes the selected note (envelope, waveform, level,
  noise). The robot has four voices; where the notes ask for more, the ruler
  is marked red. Playback sounds the notes through a port of the robot's
  synth; the speaker button silences the page only. Add, rename, remove.
- **Triggers.** A verb, or nothing, for each trigger, with a Play button
  that shows it on the preview; the strain delay and the length of a verb
  played once.
- **Colours.** Background, foreground, and every emotion's ring colour side
  by side.

Three things on the Emotions and Verbs pages change nothing in the preset:
static mode (hold the face on typed values), the read and write stream
effects, and the choice at the top of what the emotion and verb buttons
also drive. With a bus chosen there, pressing a button moves every device
following that bus, on the face each already has. It is not a preview of
unsaved changes: a device gets those when the preset is saved.

## From Save to a device

Save sends the document to the bridge, which checks it, stores it as the
next version, and tells the devices wearing the preset that it changed. Each
asks which preset it should run, downloads it compiled for the blob format
it reads, and restarts onto it (a robot reboots; an app restarts its
engine). A new version is on trial for 30 seconds before it is kept; one
that fails is refused, the device goes back to what it had, and its page on
the site says so. A device that was off asks when it next starts.

## Changing the built-in

The built-in is edited like any other preset, then written into the repo:

1. In the Face Editor, open **Built-in**, make the changes, and
   **Save as a new preset**.
2. On its Preset page, **Export as JSON**.
3. Make it the built-in, and write the firmware's copy of it
   (`src/face/BuiltinPreset.generated.h` in both robots):
   ```bash
   cd bridge-server && npm run builtin -- ~/Downloads/My-preset-v1.json
   ```
4. Rewrite the firmware tests' copy of it and their traces, and run the
   tests:
   ```bash
   (cd robot/sultana-bot-v4/host && make golden && make test)
   (cd robot/sultana-bot-v3/host && make golden && make test)
   (cd bridge-server && npm test)
   ```
5. Commit `presets/builtin.json`, the two headers and what `make golden`
   rewrote together. Rebuild the firmware and the apps to carry it.

`npm run builtin` with no file rewrites the headers from the JSON as it is
(after a change to the writer, `bridge-server/src/presets/header.ts`), and
`npm run builtin -- --check` writes nothing and fails if a header is out of
date. Don't edit a header by hand: the bridge's tests compare each with what
the JSON gives, and the built-in as the firmware holds it
(`host/fixtures/builtin.blob`) with what the bridge compiles from the JSON.

A changed built-in reaches a device only with new firmware or a new build of
the app. Devices running an account's preset are not affected.

## Where the code is

| What | Where |
|---|---|
| The document: types, rules | `bridge-server/src/presets/document.ts`, `validate.ts`, `fields.ts` |
| Compiling it for a device | `bridge-server/src/presets/blob.ts` |
| Writing the built-in's header | `bridge-server/src/presets/header.ts`, `scripts/builtin-preset.mjs` |
| Storing presets, the routes | `bridge-server/src/preset-routes.ts`, `store.ts`, `firebase.ts` |
| The Face Editor's shell and session | `bridge-server/dashboard/src/FaceEditor.tsx`, `editor/session.ts` |
| Its pages and panels | `bridge-server/dashboard/src/editor/` (helpers in `editor/lib/`) |
| The document as the editor's state | `bridge-server/dashboard/src/preset-document/` |
| The face engine in TypeScript | `bridge-server/dashboard/src/face-engine/` (its README lists the files) |
| The firmware's types and loader | `robot/*/src/face/FacePreset.h`, `PresetBlob.cpp` |

Three things in the site are ports of firmware code and must follow it, or
the preview stops matching the robot:

- `dashboard/src/face-engine/`: the renderer, frame controller, blend and
  verb timelines (`robot/sultana-bot-v4/src/face/`, `behaviour/`).
- `dashboard/public/verb-synth.worklet.js` and
  `dashboard/src/editor/lib/verbSoundPreview.ts`: the synth and the rule for
  when a verb's notes start and stop (`src/audio/Synth.cpp`,
  `src/app/VerbSound.cpp`).
- `dashboard/src/home/liveBehaviour.ts`: the event rules the home page's
  robot follows ([`firmware/EVENT_RULES.md`](firmware/EVENT_RULES.md)).
