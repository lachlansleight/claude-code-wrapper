// Whether a value is a preset this bridge will store and compile.
//
// The rules are the firmware loader's (robot/*/src/face/PresetBlob.cpp) and
// a few the editor adds. A document that passes compiles to a blob that
// every robot reading that format accepts; one a robot would refuse is
// refused here, where the person saving it can be told why.
//
// The value comes from a request body, so nothing about it is assumed.

import {
  MAX_EMOTIONS,
  MAX_EXPRESSIONS,
  MAX_KEYFRAMES,
  MAX_KEYFRAME_OVERRIDES,
  MAX_NOTES,
  MAX_VERBS,
  MIDI_MAX,
  MIDI_MIN,
  NAME_MAX,
  PRESET_SCHEMAS,
  TRIGGER_NAMES,
  expressionSlug,
  verbSlug,
  type PresetDocument,
} from './document.js'
import { FIELDS, FIELD_COUNT } from './fields.js'

const U16 = 0xffff
const U32 = 0xffffffff
const I16_MIN = -32768
const I16_MAX = 32767

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
const isNum = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max

/** A name as the firmware keeps it: lower-case letters, digits and underscores. */
const FIRMWARE_NAME = /^[a-z0-9_]+$/
const EMOTION_SLUG = /^[a-z][a-z0-9_]*$/
const EXPRESSION_NAME = /^[A-Z][A-Za-z0-9]*$/

function nameProblem(slug: string): string | null {
  if (!FIRMWARE_NAME.test(slug)) return 'has characters other than letters, digits and underscores'
  if (slug.length > NAME_MAX) return `is longer than ${NAME_MAX} characters`
  return null
}

/** Every `key` of `o` must be an integer in its range; returns the first that isn't. */
function badInt(o: Obj, ranges: Record<string, [number, number]>): string | null {
  for (const [key, [min, max]] of Object.entries(ranges)) {
    if (!isInt(o[key], min, max)) return key
  }
  return null
}

const IDLE_RANGES: Record<string, [number, number]> = {
  blink_period_min_ms: [0, U16],
  blink_period_max_ms: [0, U16],
  blink_close_ms: [0, U16],
  blink_open_ms: [0, U16],
  bob_amplitude_px: [I16_MIN, I16_MAX],
  gaze_style: [0, 3],
  gaze_move_ms: [0, U16],
  gaze_rand_span_x: [I16_MIN, I16_MAX],
  gaze_rand_span_y: [I16_MIN, I16_MAX],
  gaze_reroll_min_ms: [0, U32],
  gaze_reroll_max_ms: [0, U32],
  gaze_scan_period_ms: [0, U32],
  gaze_amp_x: [I16_MIN, I16_MAX],
  gaze_amp_y: [I16_MIN, I16_MAX],
}

const NOTE_RANGES: Record<string, [number, number]> = {
  start_ms: [0, U16],
  duration_ms: [1, U16],
  midi: [MIDI_MIN, MIDI_MAX],
  wave: [0, 3],
  amplitude: [0, 100],
  noise: [0, 100],
  attack_ms: [0, U16],
  decay_ms: [0, U16],
  sustain: [0, 100],
  release_ms: [0, U16],
}

/** A time constant the firmware divides by. */
const isTimeConstant = (v: unknown) => isNum(v, 0, 1e9) && v > 0

/**
 * Why `value` is not a preset, as a sentence for the person who saved it;
 * null if it is one.
 */
export function validatePreset(value: unknown): string | null {
  if (!isObj(value)) return 'a preset is an object'
  const doc = value
  if (!PRESET_SCHEMAS.includes(doc.schemaVersion as number)) {
    return `schemaVersion must be ${PRESET_SCHEMAS.join(' or ')}`
  }

  // --- Expressions: one row per emotion and per verb -------------------------
  const expressions = doc.expressions
  if (!Array.isArray(expressions) || expressions.length === 0) return 'expressions must be a list of names'
  if (expressions.length > MAX_EXPRESSIONS) return `at most ${MAX_EXPRESSIONS} expressions`
  const isEmotion = doc.expressionIsEmotion
  if (!Array.isArray(isEmotion) || isEmotion.length !== expressions.length) {
    return 'expressionIsEmotion must have one entry per expression'
  }
  const seenRows = new Set<string>()
  const verbRows: number[] = []
  for (let i = 0; i < expressions.length; i++) {
    const name = expressions[i]
    if (typeof name !== 'string' || !EXPRESSION_NAME.test(name)) {
      return `expression ${i} must be a name like "Neutral" or "VerbThinking"`
    }
    if (typeof isEmotion[i] !== 'boolean') return 'expressionIsEmotion must hold true or false'
    const slug = expressionSlug(name)
    const problem = nameProblem(slug)
    if (problem) return `expression "${name}" ${problem}`
    if (seenRows.has(slug)) return `expression "${name}" is listed twice`
    seenRows.add(slug)
    if (!isEmotion[i]) {
      const v = verbSlug(name)
      if (!v || v === 'none') return `"${name}" is not an emotion, so it must be named like "VerbThinking"`
      verbRows.push(i)
    } else if (name.startsWith('Verb')) {
      return `"${name}" is an emotion, so its name must not start with "Verb"`
    }
  }
  if (verbRows.length > MAX_VERBS) return `at most ${MAX_VERBS} verbs`

  // --- Emotions --------------------------------------------------------------
  const emotionNames = doc.emotionNames
  if (!Array.isArray(emotionNames) || emotionNames.length < 3) {
    return 'a preset needs at least three emotions, to blend between'
  }
  if (emotionNames.length > MAX_EMOTIONS) return `at most ${MAX_EMOTIONS} emotions`
  const emotionCount = emotionNames.length
  const seenEmotions = new Set<string>()
  for (const name of emotionNames) {
    if (typeof name !== 'string' || !EMOTION_SLUG.test(name)) {
      return 'an emotion\'s name must be lower-case letters, digits and underscores, starting with a letter'
    }
    if (name.length > NAME_MAX) return `emotion "${name}" is longer than ${NAME_MAX} characters`
    if (seenEmotions.has(name)) return `emotion "${name}" is listed twice`
    seenEmotions.add(name)
  }

  const points = doc.emotionPoints
  if (!Array.isArray(points) || points.length !== emotionCount) {
    return 'emotionPoints must have one point per emotion'
  }
  for (let i = 0; i < emotionCount; i++) {
    const p = points[i]
    if (!isObj(p) || !isNum(p.v, -1, 1) || !isNum(p.a, 0, 1)) {
      return `emotion "${emotionNames[i]}" must sit at a valence of -1 to 1 and an activation of 0 to 1`
    }
  }

  const breathes = doc.emotionBreathes
  if (!Array.isArray(breathes) || breathes.length !== emotionCount || !breathes.every((b) => typeof b === 'boolean')) {
    return 'emotionBreathes must have true or false for each emotion'
  }

  const emotionRows = doc.namedEmotionToExpressionIndex
  if (!Array.isArray(emotionRows) || emotionRows.length !== emotionCount) {
    return 'namedEmotionToExpressionIndex must have one row per emotion'
  }
  const usedRows = new Set<number>()
  for (let i = 0; i < emotionCount; i++) {
    const row = emotionRows[i]
    if (!isInt(row, 0, expressions.length - 1) || !isEmotion[row]) {
      return `emotion "${emotionNames[i]}" must have a row of its own among the expressions`
    }
    if (usedRows.has(row)) return `emotion "${emotionNames[i]}" shares its row with another`
    usedRows.add(row)
  }
  if (usedRows.size !== isEmotion.filter(Boolean).length) {
    return 'every emotion row among the expressions must belong to an emotion'
  }

  const pickOrder = doc.pickOrderIndices
  if (
    !Array.isArray(pickOrder) ||
    pickOrder.length !== emotionCount ||
    !pickOrder.every((i) => isInt(i, 0, emotionCount - 1)) ||
    new Set(pickOrder).size !== emotionCount
  ) {
    return 'pickOrderIndices must list every emotion once'
  }

  if (typeof doc.restingEmotion !== 'string' || !seenEmotions.has(doc.restingEmotion)) {
    return 'restingEmotion must be one of the emotions'
  }

  // --- Rows ------------------------------------------------------------------
  const rows = doc.baseTargets
  if (!Array.isArray(rows) || rows.length !== expressions.length) {
    return 'baseTargets must have one row per expression'
  }
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (!Array.isArray(row) || row.length !== FIELD_COUNT) {
      return `the row of "${expressions[i]}" must have ${FIELD_COUNT} fields`
    }
    for (let f = 0; f < FIELD_COUNT; f++) {
      const cell = row[f]
      const field = FIELDS[f]!
      if (!isObj(cell) || !isInt(cell.strength, 0, 100)) {
        return `${field.name} of "${expressions[i]}" needs a strength of 0 to 100`
      }
      if (!isInt(cell.value, field.min, field.max)) {
        return `${field.name} of "${expressions[i]}" must be a whole number from ${field.min} to ${field.max}`
      }
    }
  }

  const idle = doc.idleAnim
  if (!Array.isArray(idle) || idle.length !== expressions.length) {
    return 'idleAnim must have one row per expression'
  }
  for (let i = 0; i < idle.length; i++) {
    const row = idle[i]
    const bad = isObj(row) ? badInt(row, IDLE_RANGES) : 'row'
    if (bad) return `idleAnim of "${expressions[i]}": ${bad} is missing or out of range`
  }

  // --- Verbs -----------------------------------------------------------------
  const timelines = doc.verbTimelines
  if (!Array.isArray(timelines) || timelines.length > MAX_VERBS) {
    return `verbTimelines must be a list of at most ${MAX_VERBS}`
  }
  const timelineRows = new Set<number>()
  for (const t of timelines) {
    if (!isObj(t) || !isInt(t.verb, 0, expressions.length - 1) || isEmotion[t.verb]) {
      return 'a verb timeline must belong to one of the verbs'
    }
    const name = expressions[t.verb] as string
    if (timelineRows.has(t.verb)) return `"${name}" has two timelines`
    timelineRows.add(t.verb)
    if (!isInt(t.loop_duration_ms, 0, U32)) return `"${name}": loop_duration_ms must be a whole number of ms`
    const keyframes = t.keyframes
    if (!Array.isArray(keyframes) || keyframes.length > MAX_KEYFRAMES) {
      return `"${name}" may have at most ${MAX_KEYFRAMES} keyframes`
    }
    if (t.keyframe_count !== keyframes.length) return `"${name}": keyframe_count must be the number of keyframes`
    let previous = 0
    for (const k of keyframes) {
      if (!isObj(k) || !isInt(k.time_ms, 0, U32)) return `"${name}": a keyframe needs a time in ms`
      if (k.time_ms < previous) return `"${name}": its keyframes must be in order of time`
      previous = k.time_ms
      const overrides = k.overrides
      if (!Array.isArray(overrides) || overrides.length > MAX_KEYFRAME_OVERRIDES) {
        return `"${name}" at ${k.time_ms} ms may set at most ${MAX_KEYFRAME_OVERRIDES} fields`
      }
      if (k.override_count !== overrides.length) {
        return `"${name}" at ${k.time_ms} ms: override_count must be the number of overrides`
      }
      for (const o of overrides) {
        if (!isObj(o) || !isInt(o.field, 0, FIELD_COUNT - 1)) {
          return `"${name}" at ${k.time_ms} ms sets a field that does not exist`
        }
        const field = FIELDS[o.field]!
        if (!isInt(o.strength, 0, 100)) {
          return `"${name}" at ${k.time_ms} ms: ${field.name} needs a strength of 0 to 100`
        }
        if (!isInt(o.targetValue, field.min, field.max)) {
          return `"${name}" at ${k.time_ms} ms: ${field.name} must be a whole number from ${field.min} to ${field.max}`
        }
      }
    }
    if (typeof t.sound_loop !== 'boolean') return `"${name}": sound_loop must be true or false`
    const notes = t.notes
    if (!Array.isArray(notes) || notes.length > MAX_NOTES) return `"${name}" may have at most ${MAX_NOTES} notes`
    for (const n of notes) {
      const bad = isObj(n) ? badInt(n, NOTE_RANGES) : 'note'
      if (bad) return `"${name}": a note's ${bad} is missing or out of range`
      const note = n as Obj
      if ((note.start_ms as number) + (note.duration_ms as number) > t.loop_duration_ms) {
        return `"${name}": a note must end within the verb's loop (${t.loop_duration_ms} ms)`
      }
    }
  }

  const triggers = doc.triggers
  if (!isObj(triggers)) return 'triggers must say which verb each trigger plays'
  for (const trigger of TRIGGER_NAMES) {
    const verb = triggers[trigger]
    if (verb === null) continue
    const row = typeof verb === 'string' ? expressions.indexOf(verb) : -1
    if (row < 0 || isEmotion[row]) {
      return `trigger "${trigger}" must play one of the verbs, or null for none`
    }
  }

  // --- General ---------------------------------------------------------------
  const sim = doc.emotionSim
  if (!isObj(sim)) return 'emotionSim is missing'
  if (!isTimeConstant(sim.tau_ms_activation) || !isTimeConstant(sim.tau_ms_valence) || !isTimeConstant(sim.tau_ms_raw_follow)) {
    return 'emotionSim: each time constant must be more than zero'
  }
  if (!isNum(sim.snap_hysteresis_dist, -100, 100) || !isNum(sim.dist_sq_tie_eps, -100, 100)) {
    return 'emotionSim: snap_hysteresis_dist and dist_sq_tie_eps must be numbers from -100 to 100'
  }
  if (!isInt(sim.snap_hysteresis_hold_ms, 0, U32)) return 'emotionSim: snap_hysteresis_hold_ms must be a whole number of ms'
  if (!isNum(sim.baseline_activation, 0, 1)) return 'emotionSim: baseline_activation must be from 0 to 1'

  const anim = doc.frameAnim
  if (!isObj(anim)) return 'frameAnim is missing'
  if (!isTimeConstant(anim.mood_ring_tau_ms) || !isTimeConstant(anim.emotion_geometry_smooth_tau_ms)) {
    return 'frameAnim: each time constant must be more than zero'
  }
  if (!isInt(anim.tick_interval_ms, 1, 1000) || !isInt(anim.tick_interval_stream_ms, 1, 1000)) {
    return 'frameAnim: each frame interval must be from 1 to 1000 ms'
  }
  // The firmware divides by each of these.
  if (!isInt(anim.progress_fade_ms, 1, U32) || !isInt(anim.effects_fade_ms, 1, U32) || !isInt(anim.default_gaze_move_ms, 1, U16)) {
    return 'frameAnim: the fades and the default gaze move must be at least 1 ms'
  }
  if (!isNum(anim.breath_eye_amp_px, -1000, 1000) || !isNum(anim.breath_mouth_scale, -1000, 1000)) {
    return 'frameAnim: the breath must be a number from -1000 to 1000'
  }
  const badAnim = badInt(anim, {
    thinking_flip_dur_ms: [0, U32],
    thinking_flip_min_ms: [0, U32],
    thinking_flip_max_ms: [0, U32],
    breath_period_ms: [0, U32],
    emotion_bob_amp_follow_arm: [I16_MIN, I16_MAX],
    default_blink_close_ms: [0, U16],
    default_blink_open_ms: [0, U16],
    invalid_gaze_reroll_fallback_ms: [0, U32],
  })
  if (badAnim) return `frameAnim: ${badAnim} is missing or out of range`

  const verbSim = doc.verbSim
  if (!isObj(verbSim) || !isInt(verbSim.strain_delay_ms, 0, U32) || !isInt(verbSim.default_overlay_duration_ms, 0, U32)) {
    return 'verbSim: strain_delay_ms and default_overlay_duration_ms must be whole numbers of ms'
  }

  const colours = doc.colours
  const isColour = (c: unknown) => Array.isArray(c) && c.length === 3 && c.every((v) => isInt(v, 0, 255))
  if (!isObj(colours) || !isColour(colours.background) || !isColour(colours.foreground)) {
    return 'colours.background and colours.foreground must each be [red, green, blue], 0 to 255'
  }

  return null
}

/** `value` as a preset, or an error saying why it is not one. */
export function asPreset(value: unknown): PresetDocument {
  const problem = validatePreset(value)
  if (problem) throw new Error(problem)
  return value as PresetDocument
}
