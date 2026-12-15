// Writes the built-in preset as the firmware compiles it in:
// `src/face/BuiltinPreset.generated.h` in each robot, from
// presets/builtin.json (scripts/builtin-preset.mjs runs this).
//
// The header holds data only. The types, the capacities and the `Preset`
// its tables are gathered into are the firmware's own
// (robot/*/src/face/FacePreset.h), and nothing in it is named in firmware
// code: emotions, verbs and expressions are indices.
//
// It says the same thing as the blob (blob.ts), in C++: the verbs are
// numbered and the emotions triangulated by the same functions, and both
// robots' tests compare the two (host/fixtures/builtin.blob is the firmware's
// own writing of what this header holds, and test/presets.test.mjs compiles
// builtin.json and compares).

import { presetVerbs, triangulate, type PresetVerb } from './blob.js'
import {
  MAX_EMOTIONS,
  MAX_KEYFRAMES,
  MAX_KEYFRAME_OVERRIDES,
  MAX_NOTES,
  MAX_VERBS,
  MIDI_MAX,
  MIDI_MIN,
  TRIGGER_NAMES,
  expressionSlug,
  firmwareKeyframes,
  type FieldCell,
  type IdleAnimRow,
  type PresetDocument,
} from './document.js'
import { FIELDS, FIELD_COUNT } from './fields.js'
import { validatePreset } from './validate.js'

/** The robots that carry the built-in preset, primary first. Each gets the same file. */
export const FIRMWARE_TARGETS = ['robot/sultana-bot-v4', 'robot/sultana-bot-v3'] as const

/** Where the header lives in a robot's folder. */
export const BUILTIN_HEADER = 'src/face/BuiltinPreset.generated.h'

// The firmware's names for what the document holds as numbers.
const GAZE_STYLES = ['Off', 'IdleRandom', 'Orbit', 'ScanX']
const SOUND_WAVES = ['Sine', 'Triangle', 'Square', 'Saw']
/** An idle row's bob amplitude meaning "follow the emotion's arm". */
const BOB_AMP_FOLLOW_EMOTION_ARM = -32768
/** Fields written with a sign when positive (the two arcs), as they read in the editor. */
const SIGNED_FIELDS = new Set([3, 14])

/** "eye_open_amt" to "EyeOpenAmt": a field's name in `Face::FieldIndex`. */
function fieldEnumName(field: number): string {
  const f = FIELDS[field]
  if (!f) throw new Error(`no field ${field}`)
  return f.name
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')
}

/**
 * A `float` with a sign, for the mood plane's points. Always has a `.`
 * before the `f`: Arduino's compiler reads `1f` as a user-defined literal.
 */
function signedFloat(v: number): string {
  const s = v.toFixed(6).replace(/\.?0+$/, '')
  if (s === '-0') return '+0.0f'
  const n = Number(s)
  const body = s.includes('.') ? s : `${s}.0`
  if (n > 0) return `+${body}f`
  if (n < 0) return `${body}f`
  return '+0.0f'
}

/** A plain `float`. */
function float(v: number): string {
  const n = Number(v)
  if (!Number.isFinite(n)) return '0.0f'
  const s = n.toFixed(6).replace(/\.?0+$/, '')
  if (s === '-0') return '0.0f'
  return `${s.includes('.') ? s : `${s}.0`}f`
}

const strength = (s: number): number => Math.max(0, Math.min(100, s | 0))

/** Quoted strings, `perLine` to a line. */
function stringRows(values: readonly string[], perLine: number): string {
  const lines: string[] = []
  for (let i = 0; i < values.length; i += perLine) {
    lines.push(
      `    ${values
        .slice(i, i + perLine)
        .map((s) => `"${s}"`)
        .join(', ')},`,
    )
  }
  return lines.join('\n')
}

function cell(c: FieldCell, field: number): string {
  const value = c.value | 0
  return `FACE_P(${value > 0 && SIGNED_FIELDS.has(field) ? `+${value}` : value}, ${strength(c.strength)})`
}

/** One emotion's row, on four lines. */
function faceRow(name: string, row: readonly FieldCell[]): string {
  const head = `    /* ${name} */`
  const indent = ' '.repeat(30)
  const cells = (from: number, to: number): string =>
    row
      .slice(from, to)
      .map((c, i) => cell(c, from + i))
      .join(', ')
  return [
    `${head}${' '.repeat(Math.max(1, 27 - head.length))}{ ${cells(0, 11)},`,
    `${indent}${cells(11, 19)},`,
    `${indent}${cells(19, 28)},`,
    `${indent}${cells(28, row.length)} },`,
  ].join('\n')
}

function expressionFlags(doc: PresetDocument): string {
  const lines = doc.expressions.map((name, row) => {
    if (!doc.expressionIsEmotion[row]) return `    kExpressionBreathes,  // ${name}`
    const e = doc.namedEmotionToExpressionIndex.indexOf(row)
    const breathes = e >= 0 ? doc.emotionBreathes[e] : true
    return `    kExpressionIsEmotion${breathes ? ' | kExpressionBreathes' : ''},  // ${name}`
  })
  return `static constexpr uint8_t kExpressionFlags[] = {\n${lines.join('\n')}\n};`
}

function baseTargets(doc: PresetDocument): string {
  const rows = doc.baseTargets.map((row, i) => {
    const name = doc.expressions[i]!
    // A verb's row is empty: its face comes from its timeline.
    if (!doc.expressionIsEmotion[i]) return `    /* ${name} */ FACE_ROW_EMPTY,`
    return faceRow(name, row)
  })
  return `static constexpr Face::FaceParams kBaseTargets[] = {\n${rows.join('\n')}\n};`
}

/** `FACE_ROW_EMPTY`: one `FACE_PZ` per field, ten to a line. */
function emptyRowMacro(): string {
  const cells = Array.from({ length: FIELD_COUNT }, () => 'FACE_PZ')
  const lines: string[] = []
  for (let i = 0; i < cells.length; i += 10) {
    const last = i + 10 >= cells.length
    lines.push(`    ${cells.slice(i, i + 10).join(', ')}${last ? '' : ','} \\`)
  }
  return ['#define FACE_ROW_EMPTY \\', '  { \\', ...lines, '  }'].join('\n')
}

function idleRow(r: IdleAnimRow): string {
  const bob = r.bob_amplitude_px === BOB_AMP_FOLLOW_EMOTION_ARM ? 'kBobAmpFollowEmotionArm' : String(r.bob_amplitude_px)
  return `{${r.blink_period_min_ms}, ${r.blink_period_max_ms}, ${r.blink_close_ms}, ${r.blink_open_ms}, ${bob}, GazeStyle::${GAZE_STYLES[r.gaze_style]}, ${r.gaze_move_ms}, ${r.gaze_rand_span_x}, ${r.gaze_rand_span_y}, ${r.gaze_reroll_min_ms}, ${r.gaze_reroll_max_ms}, ${r.gaze_scan_period_ms}, ${r.gaze_amp_x}, ${r.gaze_amp_y}}`
}

function verbTimelines(doc: PresetDocument, expr: (row: number) => string): string {
  const blocks = doc.verbTimelines.map((t) => {
    // As the blob has them: what the firmware needs to play the document's keyframes.
    const filled = firmwareKeyframes(doc, t)
    const keyframes = filled.map((k) => {
      const overrides = k.overrides
        .map((o) => `             KO(Face::FieldIndex::${fieldEnumName(o.field)}, ${o.targetValue}, ${strength(o.strength)})`)
        .join(',\n')
      return `         {
             ${k.time_ms}u,
             ${k.overrides.length}u,
             {
${overrides},
             },
         }`
    })
    return `    {${expr(t.verb)},
     ${t.loop_duration_ms}u,
     ${filled.length}u,
     {
${keyframes.join(',\n')},
     }}`
  })
  return `#define KO(F, V, S) KeyframeOverride{(uint8_t)(F), (int16_t)(V), (uint8_t)(S)}
static constexpr VerbTimeline kVerbTimelines[] = {
${blocks.join(',\n')},
};
#undef KO`
}

function verbSounds(doc: PresetDocument, expr: (row: number) => string): string {
  const blocks = doc.verbTimelines.map((t) => {
    const notes = t.notes.map(
      (n) =>
        `         SN(${n.start_ms}, ${n.duration_ms}, ${n.midi}, SoundWave::${SOUND_WAVES[n.wave]}, ${n.amplitude}, ${n.noise}, ${n.attack_ms}, ${n.decay_ms}, ${n.sustain}, ${n.release_ms}),`,
    )
    return `    {${expr(t.verb)},
     ${t.loop_duration_ms}u,
     ${t.sound_loop ? 'true' : 'false'},
     ${t.notes.length}u,
     {${notes.length ? `\n${notes.join('\n')}\n     ` : ''}}}`
  })
  return `#define SN(START, DUR, MIDI, WAVE, AMP, NOISE, A, D, S, R) \\
  SoundNote{(uint16_t)(START), (uint16_t)(DUR), (uint8_t)(MIDI), (WAVE), (uint8_t)(AMP), (uint8_t)(NOISE), \\
            (uint16_t)(A), (uint16_t)(D), (uint8_t)(S), (uint16_t)(R)}
static constexpr VerbSound kVerbSounds[] = {
${blocks.join(',\n')},
};
#undef SN`
}

function triggerVerbs(doc: PresetDocument, verbs: readonly PresetVerb[]): string {
  const lines = ['    PRESET_VERB(0),  // (no trigger)']
  for (const name of TRIGGER_NAMES) {
    const verbName = doc.triggers[name]
    if (verbName === null) {
      lines.push(`    PRESET_VERB(0),  // ${name}: plays nothing`)
      continue
    }
    const row = doc.expressions.indexOf(verbName)
    const v = verbs.findIndex((verb, i) => i > 0 && verb.row === row)
    if (v < 0) throw new Error(`trigger "${name}" plays "${verbName}", which is not a verb`)
    lines.push(`    PRESET_VERB(${v}),  // ${name}: ${verbs[v]!.slug}`)
  }
  return `/// The verb each \`VerbSystem::Trigger\` plays, in that enum's order.
static constexpr VerbSystem::Verb kTriggerVerbs[] = {
${lines.join('\n')}
};`
}

/**
 * `BuiltinPreset.generated.h` for a preset document. Throws, saying why, if
 * the document is not a preset.
 */
export function builtinHeader(document: unknown): string {
  const problem = validatePreset(document)
  if (problem) throw new Error(problem)
  const doc = document as PresetDocument

  const resting = doc.emotionNames.indexOf(doc.restingEmotion)
  const verbs = presetVerbs(doc, doc.namedEmotionToExpressionIndex[resting]!)
  const expr = (row: number): string => `PRESET_EXPR(${row}) /* ${doc.expressions[row] ?? '?'} */`
  const emotion = (i: number): string => `PRESET_EMOTION(${i}) /* ${doc.emotionNames[i] ?? '?'} */`
  const s = doc.emotionSim
  const f = doc.frameAnim

  return `#pragma once

/**
 * @file BuiltinPreset.generated.h
 * @brief The built-in face preset's data. GENERATED from
 *        bridge-server/presets/builtin.json (\`npm run builtin\` in
 *        bridge-server): do not edit by hand.
 *
 * Data only: the types, the capacities and the \`Preset\` these tables are
 * gathered into are in \`FacePreset.h\`. Included by \`FacePreset.cpp\` and
 * nowhere else; everything else reads the tables through
 * \`FaceConfig::active()\`.
 */

#include "FacePreset.h"

namespace FaceConfig {
namespace Builtin {

#define PRESET_EXPR(I) ((Face::Expression)(I))
#define PRESET_EMOTION(I) ((EmotionSystem::NamedEmotion)(I))
#define PRESET_VERB(I) ((VerbSystem::Verb)(I))

// ─── Expressions: one row per emotion and per verb ───────────────────────

static constexpr const char* kExpressionNames[] = {
${stringRows(doc.expressions.map(expressionSlug), 6)}
};

${expressionFlags(doc)}

#define FACE_P(V, S) ::Face::ParamI16{ (int16_t)(V), (uint8_t)(S) }
#define FACE_PZ ::Face::ParamI16{ 0, 0 }
${emptyRowMacro()}
${baseTargets(doc)}
#undef FACE_ROW_EMPTY
#undef FACE_PZ
#undef FACE_P

static constexpr IdleAnimRow kIdleAnim[] = {
${doc.idleAnim.map((row, i) => `    /* ${doc.expressions[i]!} */ ${idleRow(row)}`).join(',\n')},
};

// ─── Emotions ────────────────────────────────────────────────────────────

static constexpr const char* kEmotionNames[] = {
${stringRows(doc.emotionNames, 6)}
};

static constexpr EmotionPoint kEmotionPoints[] = {
${doc.emotionPoints.map((p, i) => `    {${signedFloat(p.v)}, ${signedFloat(p.a)}},  // ${doc.emotionNames[i]!}`).join('\n')}
};

/// When two emotions are as near as each other, the earlier one here wins.
static constexpr EmotionSystem::NamedEmotion kPickOrder[] = {
${doc.pickOrderIndices.map((i) => `    ${emotion(i)},`).join('\n')}
};

/// Each emotion's row in the expression tables.
static constexpr Face::Expression kEmotionExpressions[] = {
${doc.namedEmotionToExpressionIndex.map((row, i) => `    PRESET_EXPR(${row}),  // ${doc.emotionNames[i]!}`).join('\n')}
};

/// The emotion the mood rests at.
static constexpr EmotionSystem::NamedEmotion kRestingEmotion = ${emotion(resting)};

// Delaunay triangulation of the emotion points, for blending between them.
static constexpr EmotionSystem::Anchor kAnchors[] = {
${doc.emotionPoints.map((p, i) => `    {${signedFloat(p.v)}, ${signedFloat(p.a)}, ${emotion(i)}},`).join('\n')}
};

static constexpr EmotionSystem::Triangle kTriangles[] = {
${triangulate(doc)
  .map((t) => `    {${t[0]}, ${t[1]}, ${t[2]}},`)
  .join('\n')}
};

// ─── Verbs (index 0 is "none") ───────────────────────────────────────────

static constexpr const char* kVerbSlugs[] = {
${stringRows(
  verbs.map((v) => v.slug),
  5,
)}
};

static constexpr Face::Expression kVerbExpressions[] = {
${verbs
  .map((v, i) =>
    i === 0
      ? `    PRESET_EXPR(${v.row}),  // none: the resting emotion's row, never drawn as a verb`
      : `    PRESET_EXPR(${v.row}),  // ${v.slug}`,
  )
  .join('\n')}
};

${verbTimelines(doc, expr)}

// A verb's notes for the speaker; a robot without one ignores them.
${verbSounds(doc, expr)}

${triggerVerbs(doc, verbs)}

// ─── General ─────────────────────────────────────────────────────────────

static constexpr EmotionSimConfig kEmotionSim = {
    ${float(s.tau_ms_activation)},  // tau_ms_activation
    ${float(s.tau_ms_valence)}, // tau_ms_valence
    ${float(s.tau_ms_raw_follow)},    // tau_ms_raw_follow
    ${float(s.snap_hysteresis_dist)},    // snap_hysteresis_dist
    ${s.snap_hysteresis_hold_ms},      // snap_hysteresis_hold_ms
    ${float(s.dist_sq_tie_eps)},    // dist_sq_tie_eps
    ${float(s.baseline_activation)},     // baseline_activation
};

static constexpr FrameAnimConfig kFrameAnim = {
    ${float(f.mood_ring_tau_ms)}, // mood_ring_tau_ms
    ${float(f.emotion_geometry_smooth_tau_ms)}, // emotion_geometry_smooth_tau_ms
    ${f.tick_interval_ms},     // tick_interval_ms
    ${f.tick_interval_stream_ms},     // tick_interval_stream_ms
    ${f.thinking_flip_dur_ms},    // thinking_flip_dur_ms
    ${f.thinking_flip_min_ms},    // thinking_flip_min_ms
    ${f.thinking_flip_max_ms},    // thinking_flip_max_ms
    ${f.progress_fade_ms},    // progress_fade_ms
    ${f.effects_fade_ms},    // effects_fade_ms
    ${f.breath_period_ms},   // breath_period_ms
    ${float(f.breath_eye_amp_px)},   // breath_eye_amp_px
    ${float(f.breath_mouth_scale)},   // breath_mouth_scale
    ${f.emotion_bob_amp_follow_arm},      // emotion_bob_amp_follow_arm
    ${f.default_blink_close_ms},     // default_blink_close_ms
    ${f.default_blink_open_ms},     // default_blink_open_ms
    ${f.default_gaze_move_ms},     // default_gaze_move_ms
    ${f.invalid_gaze_reroll_fallback_ms},   // invalid_gaze_reroll_fallback_ms
};

static constexpr VerbSimConfig kVerbSim = {
    ${doc.verbSim.strain_delay_ms}, // strain_delay_ms
    ${doc.verbSim.default_overlay_duration_ms}, // default_overlay_duration_ms
};

static constexpr Rgb kBackground = {${doc.colours.background.join(', ')}};
static constexpr Rgb kForeground = {${doc.colours.foreground.join(', ')}};

#undef PRESET_VERB
#undef PRESET_EMOTION
#undef PRESET_EXPR

// What this data was written for. A firmware with other limits must not
// build with it.
static_assert((size_t)Face::FieldIndex::Count == ${FIELD_COUNT}, "a row has ${FIELD_COUNT} fields");
static_assert(kVerbKeyframeOverridesMax == ${MAX_KEYFRAME_OVERRIDES}, "overrides per keyframe");
static_assert(kVerbKeyframesMax == ${MAX_KEYFRAMES}, "keyframes per verb");
static_assert(kVerbSoundNotesMax == ${MAX_NOTES}, "notes per verb");
static_assert(kSoundMidiMin == ${MIDI_MIN} && kSoundMidiMax == ${MIDI_MAX}, "note range");
static_assert(kMaxEmotions == ${MAX_EMOTIONS} && kMaxVerbs == ${MAX_VERBS}, "preset capacity");

}  // namespace Builtin
}  // namespace FaceConfig
`
}
