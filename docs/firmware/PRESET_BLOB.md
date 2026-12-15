# The preset blob

A blob is a face preset as bytes: what the bridge compiles a stored preset
into, and what a device downloads, keeps and loads. This page is the
layout; how a robot keeps one and decides whether to trust it is
[`STORED_PRESETS.md`](STORED_PRESETS.md). The layout is implemented three
times, and the three must agree:

| Where | What it does |
|---|---|
| `robot/*/src/face/PresetBlob.cpp` | The firmware's loader. Reads a blob, checks everything in it, and unpacks it into the firmware's own tables. The same file in both robots. |
| `bridge-server/src/presets/blob.ts` | The bridge's compiler. Writes a blob from a preset document. |
| `robot/sultana-bot-v4/host/core/blob_writer.h` | The firmware's own writer, for its tests and for `sultana-replay --dump-builtin`. The firmware never writes a blob on a robot. |

What a preset is, and the types a blob is unpacked into, are in
[`robot/sultana-bot-v4/src/face/FacePreset.h`](../../robot/sultana-bot-v4/src/face/FacePreset.h).
What a preset holds and how one is edited is in
[`FACE_PRESETS.md`](../FACE_PRESETS.md); why presets exist is in the
[plan](../archive/face-presets/PLAN.md) they were built from.

## Format numbers

A blob says which layout it is in: its **format**, a number. This page
describes format 1. A firmware reads exactly one format
(`FaceConfig::kBlobFormat`) and refuses any other. The bridge can write
several (`BLOB_FORMATS`), and a device says which it wants.

The format changes when the layout does, and whenever a row gains a field
([`ADDING_A_FACE_PARAMETER.md`](ADDING_A_FACE_PARAMETER.md)). A change that
an older firmware would misread is always a new format, never an edit to an
existing one: robots that have not been updated go on asking for the old
one.

## Conventions

- Integers are little-endian. `u8`, `u16`, `u32` are unsigned; `i16` is
  two's complement.
- `f32` is an IEEE 754 single. The bridge rounds a number to six decimal
  places before making it a single, because that is how the built-in preset
  reaches the firmware as C++ source. A preset then draws the same whether
  it was compiled in or loaded.
- A **name** is ASCII, lower-case letters, digits and underscores only, 1 to
  31 characters, followed by one zero byte. A list of names is those, one
  after another.
- Indices count from 0. "Row" means a row of the expression tables: there
  is one per emotion and one per verb.
- Bytes marked 0 are written as zero and not read.

## Header

48 bytes.

| Offset | Type | What |
|---|---|---|
| 0 | 4 bytes | `SFPB` |
| 4 | u16 | Format: 1 |
| 6 | u16 | Header size: 48 |
| 8 | u32 | Length of the whole blob, in bytes |
| 12 | u32 | CRC-32 (IEEE 802.3) of the whole blob, computed with these four bytes as zero |
| 16 | u32 | The preset's version |
| 20 | 24 bytes | The preset's ID: a name of at most 23 characters, then zeros to fill the field |
| 44 | u16 | Number of sections |
| 46 | u16 | 0 |

A blob is at most 128 KB (`FaceConfig::kBlobMaxBytes`).

## Sections

After the header come the sections, back to back, each:

| Type | What |
|---|---|
| 4 bytes | Tag |
| u32 | Length of the contents, in bytes |
| | The contents |
| | Zero bytes, to make the length a multiple of four |

Nothing follows the last section. Format 1 has the sixteen sections below.
All are required and none may appear twice. A section with any other tag is
skipped. The writers put them in this order, which is what makes two blobs
of one preset identical; the loader does not depend on it.

A section's contents must be exactly as long as what it holds: a section
with bytes left over is refused.

### `EXPR`: the expressions

| Type | What |
|---|---|
| u8 | Number of rows, 1 to 56 |
| 3 bytes | 0 |
| u8 each | Flags of each row: bit 0, the row is an emotion's; bit 1, the face breathes while it shows. No other bit may be set. |

### `EXNM`: their names

One name per row (`neutral`, `verb_thinking`).

### `BASE`: the rows

| Type | What |
|---|---|
| u8 | Fields in a row: 32 |
| 3 bytes | 0 |
| | For each row, for each field in `Face::FieldIndex` order: `i16` value, `u8` strength (0 to 100), one 0 byte |

A value must be within its field's range (`Face::kFieldRanges`). A verb's
row is all zeros: its face comes from its timeline.

### `IDLE`: blink, gaze and bob

One 36-byte entry per row:

| Type | What |
|---|---|
| u16 ×4 | `blink_period_min_ms`, `blink_period_max_ms`, `blink_close_ms`, `blink_open_ms` |
| i16 | `bob_amplitude_px` (−32768 means "follow the arm") |
| u8 | `gaze_style`: 0 off, 1 random glances, 2 orbit, 3 scan |
| u8 | 0 |
| u16 | `gaze_move_ms` |
| i16 ×2 | `gaze_rand_span_x`, `gaze_rand_span_y` |
| u16 | 0 |
| u32 ×3 | `gaze_reroll_min_ms`, `gaze_reroll_max_ms`, `gaze_scan_period_ms` |
| i16 ×2 | `gaze_amp_x`, `gaze_amp_y` |

### `EMOT`: the emotions

| Type | What |
|---|---|
| u8 | Number of emotions, 1 to 32 |
| u8 | The resting emotion |
| u16 | 0 |
| | For each emotion: `f32` valence (−1 to 1), `f32` activation (0 to 1), `u8` its row, `u8` the emotion in this place of the pick order, two 0 bytes |

Each emotion's row must be flagged as an emotion's. The pick order, read
across the entries, names each emotion once: when two emotions are as near
the mood as each other, the earlier one in it wins.

### `EMNM`: their names

One name per emotion (`neutral`, `happy`).

### `TRIS`: the triangulation

The emotions' points, triangulated, for blending between them.

| Type | What |
|---|---|
| u16 | Number of anchors, 1 to 32 |
| u16 | Number of triangles, 0 to 64 |
| | For each anchor: `f32` valence, `f32` activation, `u8` its emotion, three 0 bytes |
| | For each triangle: three `u16` anchor indices, then a `u16` 0 |

The bridge writes one anchor per emotion, at its point, and the Delaunay
triangles over them (`delaunator`, as the Face Editor's preview uses).

### `VERB`: the verbs

| Type | What |
|---|---|
| u8 | Number of verbs, 1 to 25, counting verb 0 |
| 3 bytes | 0 |
| u8 each | Each verb's row |

Verb 0 is "no verb". Its row is the resting emotion's, and is never drawn
as a verb. Every other verb's row must not be flagged as an emotion's.

### `VBNM`: their names

One name per verb, starting with `none` (`thinking`, `attracting_attention`).

### `TIML`: verb timelines

| Type | What |
|---|---|
| u8 | Number of timelines, 0 to 24 |
| 3 bytes | 0 |
| | The timelines |

Each timeline:

| Type | What |
|---|---|
| u8 | Its verb's row |
| u8 | Number of keyframes, 0 to 16 |
| u16 | 0 |
| u32 | `loop_duration_ms` |
| | The keyframes |

Each keyframe:

| Type | What |
|---|---|
| u32 | `time_ms`, not less than the keyframe before it |
| u8 | Number of overrides, 0 to 32 |
| 3 bytes | 0 |
| | For each override: `u8` field, `u8` strength (0 to 100), `i16` value, within that field's range |

A field that a keyframe does not override stays as the keyframes before left
it, and an override of strength 0 lets go of the field
([`VERB_SYSTEM.md`](VERB_SYSTEM.md)). A preset's document means something
else by a gap (the field is on its way between its own keys), so the
compiler writes the value the field has reached into each keyframe between
them (`bridge-server/src/presets/channels.ts`): a blob may hold overrides
the document does not.

### `SNDS`: verb sounds

| Type | What |
|---|---|
| u8 | Number of sounds, 0 to 24 |
| 3 bytes | 0 |
| | The sounds |

Each sound:

| Type | What |
|---|---|
| u8 | Its verb's row |
| u8 | 1 if the notes repeat with every loop, 0 if they play once |
| u8 | Number of notes, 0 to 48 |
| u8 | 0 |
| u32 | `loop_duration_ms` |
| | The notes |

Each note, 16 bytes:

| Type | What |
|---|---|
| u16 ×2 | `start_ms`, `duration_ms` |
| u8 | `midi`, 36 to 84 |
| u8 | `wave`: 0 sine, 1 triangle, 2 square, 3 saw |
| u8 ×2 | `amplitude`, `noise`, each 0 to 100 |
| u16 ×2 | `attack_ms`, `decay_ms` |
| u8 | `sustain`, 0 to 100 |
| u8 | 0 |
| u16 | `release_ms` |

The bridge writes one sound per timeline, with or without notes.

### `TRIG`: what each trigger plays

| Type | What |
|---|---|
| u8 | Number of entries |
| 3 bytes | 0 |
| u8 each | The verb each trigger plays, in `VerbSystem::Trigger` order; 0 for none |

Entry 0 is the "no trigger" slot and must be 0. The count is the number of
triggers the writer knew, 10 today. A firmware with more triggers than the
blob has entries lets the rest play nothing; one with fewer ignores the
extra entries.

### `ESIM`: the mood's tuning

28 bytes, the fields of `EmotionSimConfig` in order: `f32`
`tau_ms_activation`, `tau_ms_valence`, `tau_ms_raw_follow`,
`snap_hysteresis_dist`; `u32` `snap_hysteresis_hold_ms`; `f32`
`dist_sq_tie_eps`, `baseline_activation`.

The three time constants must be more than zero. `baseline_activation` is 0
to 1.

### `FANM`: the animation's tuning

60 bytes, the fields of `FrameAnimConfig` in order: `f32`
`mood_ring_tau_ms`, `emotion_geometry_smooth_tau_ms`; `u32`
`tick_interval_ms`, `tick_interval_stream_ms`, `thinking_flip_dur_ms`,
`thinking_flip_min_ms`, `thinking_flip_max_ms`, `progress_fade_ms`,
`effects_fade_ms`, `breath_period_ms`; `f32` `breath_eye_amp_px`,
`breath_mouth_scale`; `i16` `emotion_bob_amp_follow_arm`; `u16`
`default_blink_close_ms`, `default_blink_open_ms`, `default_gaze_move_ms`;
`u32` `invalid_gaze_reroll_fallback_ms`.

The two time constants must be more than zero. Each frame interval is 1 to
1000. `progress_fade_ms`, `effects_fade_ms` and `default_gaze_move_ms` are
at least 1: the firmware divides by them.

### `VSIM`: the verbs' tuning

`u32` `strain_delay_ms`, `u32` `default_overlay_duration_ms`.

### `COLR`: colours

Background red, green, blue, then a 0 byte; foreground red, green, blue,
then a 0 byte.

## What the loader refuses

Everything above that says "must", and:

- a blob shorter than its header, or whose length is not the one its header
  gives, or longer than 128 KB;
- a blob that fails its checksum;
- a section that runs past the end, is missing, or is given twice;
- a count over the capacity, or an index (a row, an emotion, a verb, a
  field, an anchor) that points outside its table;
- a float that is not finite;
- a name that is empty, too long, or has a character that is not allowed.

A refused blob changes nothing: the preset that was active stays active.
The reason comes back as a sentence (`checkPresetBlob`, `loadPresetBlob`).

The bridge's validator (`bridge-server/src/presets/validate.ts`) applies the
same rules to the document before compiling it, and a few of the editor's
on top, so a preset a robot would refuse is refused when it is saved.

## Tests

- `robot/sultana-bot-v4/host`, `make test`:
  - `fixtures/builtin.blob` is the built-in preset as `blob_writer.h`
    writes it. The test fails if the built-in no longer matches it; `make
    golden` rewrites it.
  - Every fixture is replayed with the built-in loaded from that blob, and
    must give the same trace and the same frames as the compiled-in one.
  - `preset-test/` (built with the address and undefined-behaviour
    sanitizers): a blob loads back as the preset it was written from; a
    blob cut short at any length, or with any one bit changed, is refused;
    about fifty kinds of damage are each refused; every field at each end
    of its range is drawn; and a fuzzer damages blobs at random with the
    checksum made to agree, and runs whatever the loader accepts.
    `PRESET_FUZZ=30000 build/preset-test` runs more of it.
- `robot/sultana-bot-v3/host`, `make test`: the first two, for v3.
- `bridge-server`, `npm test` (`test/presets.test.mjs`):
  - `presets/builtin.json` compiles to `fixtures/builtin.blob`, byte for
    byte, and each robot's `BuiltinPreset.generated.h` is what that JSON
    gives;
  - 300 random presets that pass the bridge's validator are each loaded by
    the firmware (`sultana-replay --check-preset`), where its host build is
    there.

Together these tie the three implementations to one another. After
changing the built-in preset
([`FACE_PRESETS.md`](../FACE_PRESETS.md#changing-the-built-in)), run
`make golden` in both robots' `host/` folders to rewrite `builtin.blob`.

## Trying a preset by hand

```bash
cd bridge-server && npm run build:server
node scripts/compile-preset.mjs PRESET.json /tmp/preset.blob --id try --version 1
../robot/sultana-bot-v4/host/build/sultana-replay --check-preset /tmp/preset.blob
../robot/sultana-bot-v4/host/build/sultana-replay \
  ../robot/sultana-bot-v4/host/fixtures/claude-turn.jsonl --preset /tmp/preset.blob --frames /tmp/frames
```

`PRESET.json` is a preset document: `bridge-server/presets/builtin.json`
is one, and so is what the Face Editor's **Export as JSON** saves.
