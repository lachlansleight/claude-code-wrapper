# Adding a face parameter

A face is drawn from one row of numbers: the fields of `Face::FieldIndex`
(eye and mouth shape, ring colour, arm, LED ring; 32 of them). A face preset
chooses values for those fields and cannot add one. Adding a field is a
firmware change, and the field has to be added in every place below, in the
firmware, in the editor's copy of the face engine, and in the data.

This is the list of those places, in the order to do them. It is written
for the code as it stands part-way through
[`docs/face-presets/PLAN.md`](../face-presets/PLAN.md): the last section
says what the plan's later steps add, and should be filled in as they land.

The most recent fields to go through this were the four `led_*` fields
(schema 4 and 5). Searching for one of them, say `led_spot_pos` and
`LedSpotPos`, finds every place.

## Before you start

- Decide the field's unit and range. Every field is a `ParamI16`: a signed
  16-bit value and a strength (0 to 100). A fraction is stored as fixed
  point (the LED fields are in thousandths).
- Decide its default: the value every existing emotion and verb should get,
  chosen so that faces already drawn do not change.
- Decide whether emotions set it, verbs keyframe it, or both. The LED fields
  are keyframed in verbs only: emotion rows hold the default at strength 50
  and every verb sets them on its first keyframe.
- A new field goes at the **end** of the list, before `Count`. The index of
  a field is stored in verb keyframes (`KeyframeOverride::field`), in saved
  configs and, later, in compiled presets, so inserting one in the middle
  renumbers everything after it.

## 1. Firmware (both robots)

`robot/sultana-bot-v4/src/` and `robot/sultana-bot-v3/src/` each need the
same change. Their `face/FacePrimitives.h`, `face/SceneTypes.cpp` and
`behaviour/EmotionBlend.cpp` are the same file in both.

| Where | What to add |
|---|---|
| `face/FacePrimitives.h` | The field in `enum class FieldIndex` (before `Count`), and a `ParamI16` member in `struct FaceParams`, in the same position. |
| `face/SceneTypes.cpp` | A `case` in `fieldConstRef` and in `fieldMutRef`. Everything that walks a row by index (the verb timeline sampler, the emotion and verb combine, the smoothing) goes through these two. |
| `behaviour/EmotionBlend.cpp` | A line in `blendThree`, which blends the three emotions around the current mood field by field. A field left out stays zero whenever no verb is playing. |
| Whatever uses it | The renderer or driver that reads the new member of the effective row: `face/FaceRenderer.cpp` for the face, `face/LedSpotlight.cpp` for the LED ring, `hal/MotionBehaviors.cpp` for the arm. A robot without the hardware for it simply never reads it (v3 has no LED ring). |

Nothing else in the firmware names fields: the tables are sized from
`FieldIndex::Count`, and `FacePreset.h` describes a row only as a
`Face::FaceParams`.

`face/BuiltinPreset.generated.h` is not edited by hand. It ends in a
`static_assert` on the number of fields, so the firmware will not build
until the editor has regenerated it (step 3).

## 2. The face editor

The editor has its own TypeScript copy of the face engine
(`face-editor/src/app/_lib/face-engine/`), and it writes the data.

| Where | What to add |
|---|---|
| `face-engine/faceConfigTypes.ts` | The field in `enum FieldIndex`, in the same position as the firmware's. |
| `face-engine/faceParams.ts` | The field's name in `PARAM_FIELDS` (same order again), its label in `PARAM_FIELD_LABEL`, and a place in `PARAM_UI_SECTIONS`, which lays out the sliders. |
| `face-editor/simulatorLayout.ts` | Its slider range in `PARAM_SLIDER_RANGE`, and its scale in `PARAM_DISPLAY_SCALE` if it is fixed point. |
| The engine port | Whatever draws or previews it: `face-engine/faceRenderer.ts`, `ledRing.ts`, `emotionArmSim.ts`. The blend and the timeline sampler work by index and need nothing. |
| `face-config-codegen/migrateSchema.ts` | A new schema version (`FACE_CONFIG_SCHEMA_VERSION`) and a migration step that gives older configs the field. A short row is padded by `padRow`, which takes each missing cell from `defaultCell`: add the field's default there. If verbs should set it, add it to their first keyframe as `migrateToV4` did for the LED fields. |
| `face-config-codegen/format.ts` | Usually nothing. `emitFacePRowCpp` prints a row as four lines and puts every field past the 28th on the last one; `SIGNED_PARAM_INDICES` lists the fields printed with a sign. |
| `face-engine/faceConfigState.ts` | The schema version's meaning, in the comment on `schemaVersion`. |

## 3. Regenerate the data

```bash
cd face-editor && npm run emit-config
```

This loads the snapshot, migrates it, and writes
`FACE_CONFIG_DATA.snapshot.json`, `FACE_CONFIG_DATA.ts` and each robot's
`src/face/BuiltinPreset.generated.h`. Check the diff: every emotion row
should have gained one cell holding the default, and nothing else should
have changed.

## 4. Check it

- `cd robot/sultana-bot-v4/host && make test`, and the same in
  `robot/sultana-bot-v3/host`. A field that changes nothing at its default
  leaves every golden trace alone.
- The traces record verbs, expressions and mood, not pixels. To show that
  faces already drawn have not moved, compare
  `build/sultana-replay fixtures/NAME.jsonl --seed 1 --frame-hash --tail 200000`
  for each fixture before and after.
- Build both firmwares (the commands are in [`CLAUDE.md`](../../CLAUDE.md))
  and the desktop apps, which link the same code.
- On the robot, for anything drawn or moved: the host build cannot show a
  display or a motor misbehaving.

## 5. Docs

[`face-editor/EDITOR_OUTPUT.md`](../../face-editor/EDITOR_OUTPUT.md) (the
schema's history and which fields the UI edits), and the robot's README if
the field drives hardware.

## What the rest of the face presets plan adds

Steps 3 onwards of the plan move the data out of the firmware. When they
are built, a new field also means the following. None of this exists yet;
this section is a note of what to expect, to be replaced by the real steps.

- **A new blob format.** A compiled preset (a blob) is laid out for one
  number of fields. A firmware with the new field asks the bridge for the
  new format; the bridge keeps the emitter for the old one, which leaves the
  field out, for robots and apps still on older firmware.
- **The loader.** The firmware's blob loader has to accept the new format,
  and either refuse or fill in the default for a blob of the older one that
  it finds stored from before the update.
- **The preset schema on the bridge.** The migration in step 2 moves to the
  bridge with the editor, and runs on every stored preset the first time it
  is read.
- **The built-in preset.** It is generated from
  `bridge-server/presets/builtin.json`, not from the editor's snapshot.
- **Order of release.** The bridge must be able to emit the new format
  before any device asks for it: deploy the bridge first, then flash.
