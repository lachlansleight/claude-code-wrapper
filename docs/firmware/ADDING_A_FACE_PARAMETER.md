# Adding a face parameter

A face is drawn from one row of numbers: the fields of `Face::FieldIndex`
(eye and mouth shape, ring colour, arm, LED ring; 32 of them). A face preset
chooses values for those fields and cannot add one. Adding a field is a
firmware change, and the field has to be added in every place below, in the
firmware, in the bridge, in the site's copy of the face engine, and in the
data.

This is the list of those places, in the order to do them. No field has
been added since presets moved out of the firmware
([`FACE_PRESETS.md`](../FACE_PRESETS.md)), and one piece it will need is not
built: step 4 says which.

The most recent fields to go through this were the four `led_*` fields
(schema 4 and 5). Searching for one of them, say `led_spot_pos` and
`LedSpotPos`, finds every place.

## Before you start

- Decide the field's unit and range. Every field is a `ParamI16`: a signed
  16-bit value and a strength (0 to 100). A fraction is stored as fixed
  point (the LED fields are in thousandths). The range is enforced: a preset
  with a value outside it is refused by the robot and by the bridge. Choose
  it so that every value in it is safe to draw, and wide enough that the
  editor's slider fits inside it.
- Decide its default: the value every existing emotion and verb should get,
  chosen so that faces already drawn do not change.
- Decide whether emotions set it, verbs keyframe it, or both. The LED fields
  are keyframed in verbs only: emotion rows hold the default at strength 50
  and every verb sets them on its first keyframe.
- A new field goes at the **end** of the list, before `Count`. The index of
  a field is stored in verb keyframes (`KeyframeOverride::field`), in saved
  configs and in compiled presets, so inserting one in the middle renumbers
  everything after it.
- A new field is a new **blob format**. A compiled preset (a blob,
  [`PRESET_BLOB.md`](PRESET_BLOB.md)) is laid out for one number of fields,
  and a firmware reads one format. Robots that have not been updated go on
  asking the bridge for the old format, so the old one has to keep working.

## 1. Firmware (both robots)

`robot/sultana-bot-v4/src/` and `robot/sultana-bot-v3/src/` each need the
same change. Their `face/FacePrimitives.h`, `face/SceneTypes.cpp`,
`face/PresetBlob.cpp` and `behaviour/EmotionBlend.cpp` are the same file in
both.

| Where | What to add |
|---|---|
| `face/FacePrimitives.h` | The field in `enum class FieldIndex` (before `Count`), a `ParamI16` member in `struct FaceParams` in the same position, and its range in `kFieldRanges`, again in the same position. |
| `face/SceneTypes.cpp` | A `case` in `fieldConstRef` and in `fieldMutRef`. Everything that walks a row by index (the verb timeline sampler, the emotion and verb combine, the smoothing) goes through these two. |
| `behaviour/EmotionBlend.cpp` | A line in `blendThree`, which blends the three emotions around the current mood field by field. A field left out stays zero whenever no verb is playing. |
| Whatever uses it | The renderer or driver that reads the new member of the effective row: `face/FaceRenderer.cpp` for the face, `face/LedSpotlight.cpp` for the LED ring (which samples each verb itself, so a new `led_*` field also goes in its `kLedFields`), `hal/MotionBehaviors.cpp` for the arm. A robot without the hardware for it simply never reads it (v3 has no LED ring). |

Nothing else in the firmware names fields: the tables are sized from
`FieldIndex::Count`, and `FacePreset.h` describes a row only as a
`Face::FaceParams`.

`face/BuiltinPreset.generated.h` is not edited by hand. It ends in a
`static_assert` on the number of fields, so the firmware will not build
until it has been written again (step 4).

## 2. The blob format

The loader, the two writers and the page that describes them
([`PRESET_BLOB.md`](PRESET_BLOB.md)) change together.

| Where | What to change |
|---|---|
| `face/PresetBlob.h` (both robots) | `kBlobFormat`, up by one. |
| `face/PresetBlob.cpp` (both robots) | Nothing for the field itself: a row is read field by field up to `FieldIndex::Count`, and each value is checked against `kFieldRanges`. It refuses a blob of the old format, which is what a robot should do with one it finds stored from before its update. |
| `robot/sultana-bot-v4/host/core/blob_writer.h` and v3's copy | The default `format`, to the new number. |
| `bridge-server/src/presets/fields.ts` | The field, with the same range as the firmware's, in the same position. |
| `bridge-server/src/presets/blob.ts` | The new number in `BLOB_FORMATS`. The old format must still be written for robots that ask for it: `BASE` and the keyframe overrides have to leave the new field out, and a keyframe that only sets the new field has to go. Today the compiler writes one format and has no such branch; this is where it gains one. |
| `bridge-server/src/presets/document.ts`, `validate.ts` | The document's schema version, and the new field's rules, which come from `fields.ts`. |
| [`PRESET_BLOB.md`](PRESET_BLOB.md) | The new format: what changed from the one before. |

## 3. The face engine in TypeScript, and the Face Editor

The bridge's site has its own TypeScript copy of the face engine, which its
home page and Face Editor draw with. Paths are under
`bridge-server/dashboard/src/`.

| Where | What to add |
|---|---|
| `face-engine/faceConfigTypes.ts` | The field in `enum FieldIndex`, in the same position as the firmware's. |
| `face-engine/faceParams.ts` | The field's name in `PARAM_FIELDS` (same order again), its label in `PARAM_FIELD_LABEL`, and a place in `PARAM_UI_SECTIONS`, which lays out the sliders. |
| `editor/lib/simulatorLayout.ts` | Its slider range in `PARAM_SLIDER_RANGE`, and its scale in `PARAM_DISPLAY_SCALE` if it is fixed point. |
| The engine port | Whatever draws or previews it: `face-engine/faceRenderer.ts`, `ledRing.ts` (and the row `ledRingBlend.ts` builds for each verb), `emotionArmSim.ts`. The blend and the timeline sampler work by index and need nothing. |
| `preset-document/migrateSchema.ts` | A new schema version (`FACE_CONFIG_SCHEMA_VERSION`) and a migration step that gives an older document the field, for when the editor opens one. A short row is padded by `padRow`, which takes each missing cell from `defaultCell`: add the field's default there. If verbs should set it, add it to their first keyframe as `migrateToV4` did for the LED fields. |
| `face-engine/faceConfigState.ts` | The schema version's meaning, in the comment on `schemaVersion`. |
| `bridge-server/src/presets/header.ts` | Usually nothing. `faceRow` prints an emotion's row as four lines and puts every field past the 28th on the last one; `SIGNED_FIELDS` lists the fields printed with a sign. The field's name in `Face::FieldIndex` is taken from its name in `fields.ts`. |

## 4. The data

Every preset there is holds rows without the new field: the built-in
(`bridge-server/presets/builtin.json`) and every preset stored with an
account. The document's schema version goes up
(`PRESET_SCHEMA_VERSION` in `bridge-server/src/presets/document.ts`, with
the site's `FACE_CONFIG_SCHEMA_VERSION`), and each has to be brought up to
it.

**This is the piece that is not built.** The bridge reads the schemas in
`PRESET_SCHEMAS` (7 and 8, which have the same shape and differ only in what
a verb's keyframes mean) and refuses any other; it has nothing that brings
an older document up to date. The first new field has to add that: a migration in
`bridge-server/src/presets/` (the site's `migrateSchema.ts` is the model: a
row padded with the field's default), run wherever a stored document is
read, so that a preset saved before the change still compiles for a device
and still opens in the editor. It wants tests beside the others in
`test/presets.test.mjs`.

With that written, the built-in:

1. Bring `presets/builtin.json` up to the new schema with the same
   migration, and write it back.
2. Write the firmware's copy of it, and rewrite the blob both robots' tests
   and the bridge's compare against:
   ```bash
   (cd bridge-server && npm run builtin)
   (cd robot/sultana-bot-v4/host && make golden)
   (cd robot/sultana-bot-v3/host && make golden)
   ```

Check the diff: every emotion row should have gained one cell holding the
default, `fixtures/builtin.blob` should have changed in both robots, and no
trace should have.

## 5. Check it

- `cd robot/sultana-bot-v4/host && make test`, and the same in
  `robot/sultana-bot-v3/host`. A field that changes nothing at its default
  leaves every golden trace alone. v4's preset test draws every field at
  both ends of its range under the sanitizers, which is the check that the
  new field's range is safe.
- `cd bridge-server && npm run build && npm test`: the bridge's compiler
  must make the same blob of the built-in as the firmware does, and the
  firmware must load 300 random presets the bridge accepts.
- The traces record verbs, expressions and mood, not pixels. To show that
  faces already drawn have not moved, compare
  `build/sultana-replay fixtures/NAME.jsonl --seed 1 --frame-hash --tail 200000`
  for each fixture before and after.
- Build both firmwares (the commands are in [`CLAUDE.md`](../../CLAUDE.md))
  and the desktop apps, which link the same code.
- On the robot, for anything drawn or moved: the host build cannot show a
  display or a motor misbehaving.

## 6. Docs

[`FACE_PRESETS.md`](../FACE_PRESETS.md) (what a preset holds),
[`PRESET_BLOB.md`](PRESET_BLOB.md), and the robot's README if the field
drives hardware.

## 7. Releasing it

- **Order.** The bridge must be able to write the new blob format before
  any device asks for it: deploy the bridge first, then flash robots and
  ship the apps.
- **Blobs a device already holds.** A robot or an app updated to the new
  format finds a blob of the old one in its store, refuses it, and runs the
  built-in until it has fetched its preset again in the new format.
- **Devices not yet updated** keep asking for the old format, which the
  bridge must go on writing (step 2).
