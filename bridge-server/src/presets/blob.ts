// Compiles a preset document to a blob: the bytes a device downloads and its
// firmware loads (robot/*/src/face/PresetBlob.cpp). The layout is in
// docs/firmware/PRESET_BLOB.md. Change all three together.
//
// The firmware's own writer of this layout (robot/sultana-bot-v4/host/core/
// blob_writer.h, used by its tests) must agree with this one byte for byte:
// robot/sultana-bot-v4/host/fixtures/builtin.blob is the built-in preset as
// that writer has it, and test/presets.test.mjs compiles the same preset
// here and compares.

import Delaunator from 'delaunator'
import {
  TRIGGER_NAMES,
  expressionSlug,
  firmwareKeyframes,
  verbSlug,
  type PresetDocument,
} from './document.js'
import { FIELD_COUNT } from './fields.js'
import { validatePreset } from './validate.js'

/** The blob layouts this bridge can write. A device asks for the one it reads. */
export const BLOB_FORMATS: readonly number[] = [1]

const HEADER_BYTES = 48
const ID_BYTES = 24
const CRC_OFFSET = 12

/** A preset's ID as a device keeps it: at most 23 lower-case letters, digits and underscores. */
const PRESET_ID = /^[a-z0-9_]{1,23}$/

export function isPresetId(id: string): boolean {
  return PRESET_ID.test(id)
}

// --- Bytes -------------------------------------------------------------------

class Out {
  private bytes: number[] = []

  u8(v: number): this {
    this.bytes.push(v & 0xff)
    return this
  }
  u16(v: number): this {
    this.bytes.push(v & 0xff, (v >>> 8) & 0xff)
    return this
  }
  /** A signed 16-bit value, in two's complement. */
  i16(v: number): this {
    return this.u16(v & 0xffff)
  }
  u32(v: number): this {
    this.bytes.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff)
    return this
  }
  f32(v: number): this {
    const view = new DataView(new ArrayBuffer(4))
    view.setFloat32(0, float(v), true)
    for (let i = 0; i < 4; i++) this.bytes.push(view.getUint8(i))
    return this
  }
  zeros(n: number): this {
    for (let i = 0; i < n; i++) this.bytes.push(0)
    return this
  }
  /** The name's characters and a zero byte. */
  name(s: string): this {
    for (let i = 0; i < s.length; i++) this.bytes.push(s.charCodeAt(i) & 0x7f)
    this.bytes.push(0)
    return this
  }
  raw(bytes: ArrayLike<number>): this {
    for (let i = 0; i < bytes.length; i++) this.bytes.push(bytes[i]! & 0xff)
    return this
  }
  get length(): number {
    return this.bytes.length
  }
  toArray(): number[] {
    return this.bytes
  }
}

/**
 * A number as the firmware holds it. The built-in preset reaches the
 * firmware as C++ source with six decimal places, so a blob keeps the same
 * six: a preset then draws the same whether it was compiled in or loaded.
 */
function float(v: number): number {
  return Math.fround(Number(v.toFixed(6)))
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

/** CRC-32 (IEEE 802.3). */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

// --- What the firmware calls things -----------------------------------------

export interface PresetVerb {
  slug: string
  /** The verb's row in the expression tables. */
  row: number
}

/**
 * The verbs in the order the firmware numbers them: "none" first (its row
 * is the resting emotion's, and is never drawn as a verb), then each verb's
 * row in the order of the expressions.
 */
export function presetVerbs(doc: PresetDocument, restingRow: number): PresetVerb[] {
  const verbs: PresetVerb[] = [{ slug: 'none', row: restingRow }]
  doc.expressions.forEach((name, row) => {
    if (doc.expressionIsEmotion[row]) return
    const slug = verbSlug(name)
    if (slug && slug !== 'none') verbs.push({ slug, row })
  })
  return verbs
}

/** Delaunay triangles over the emotions' points, as triples of emotion indices. */
export function triangulate(doc: PresetDocument): [number, number, number][] {
  if (doc.emotionPoints.length < 3) return []
  const d = Delaunator.from(
    doc.emotionPoints,
    (p) => p.v,
    (p) => p.a,
  )
  const triangles: [number, number, number][] = []
  for (let i = 0; i < d.triangles.length; i += 3) {
    triangles.push([d.triangles[i]!, d.triangles[i + 1]!, d.triangles[i + 2]!])
  }
  return triangles
}

const EXPRESSION_IS_EMOTION = 0x01
const EXPRESSION_BREATHES = 0x02

// --- The blob ----------------------------------------------------------------

export interface CompileOptions {
  /** The preset's ID, as the device will know it. */
  id: string
  /** The preset's version. */
  version: number
  /** The layout to write: one of BLOB_FORMATS. */
  format?: number
}

/**
 * The preset as a blob. Throws if the document is not a preset, if the ID is
 * not one a device can keep, or if the format is not one this bridge writes.
 */
export function compilePreset(document: unknown, options: CompileOptions): Uint8Array {
  const format = options.format ?? 1
  if (!BLOB_FORMATS.includes(format)) throw new Error(`blob format ${format} is not one this bridge writes`)
  if (!isPresetId(options.id)) throw new Error('a preset ID is at most 23 lower-case letters, digits and underscores')
  if (!Number.isInteger(options.version) || options.version < 0 || options.version > 0xffffffff) {
    throw new Error('a preset version is a whole number')
  }
  const problem = validatePreset(document)
  if (problem) throw new Error(problem)
  const doc = document as PresetDocument

  const emotionCount = doc.emotionNames.length
  const resting = doc.emotionNames.indexOf(doc.restingEmotion)
  const verbs = presetVerbs(doc, doc.namedEmotionToExpressionIndex[resting]!)

  const sections: { tag: string; body: Out }[] = []
  const add = (tag: string, body: Out) => sections.push({ tag, body })

  // Expressions: a flag byte each.
  {
    const o = new Out().u8(doc.expressions.length).zeros(3)
    doc.expressions.forEach((_, row) => {
      if (!doc.expressionIsEmotion[row]) return void o.u8(EXPRESSION_BREATHES)
      const emotion = doc.namedEmotionToExpressionIndex.indexOf(row)
      o.u8(EXPRESSION_IS_EMOTION | (doc.emotionBreathes[emotion] ? EXPRESSION_BREATHES : 0))
    })
    add('EXPR', o)
  }
  {
    const o = new Out()
    for (const name of doc.expressions) o.name(expressionSlug(name))
    add('EXNM', o)
  }
  // Rows. A verb's row is empty: its face comes from its timeline.
  {
    const o = new Out().u8(FIELD_COUNT).zeros(3)
    doc.baseTargets.forEach((row, i) => {
      for (const cell of row) {
        if (doc.expressionIsEmotion[i]) o.i16(cell.value).u8(cell.strength).u8(0)
        else o.zeros(4)
      }
    })
    add('BASE', o)
  }
  {
    const o = new Out()
    for (const r of doc.idleAnim) {
      o.u16(r.blink_period_min_ms).u16(r.blink_period_max_ms).u16(r.blink_close_ms).u16(r.blink_open_ms)
      o.i16(r.bob_amplitude_px).u8(r.gaze_style).u8(0)
      o.u16(r.gaze_move_ms).i16(r.gaze_rand_span_x).i16(r.gaze_rand_span_y).u16(0)
      o.u32(r.gaze_reroll_min_ms).u32(r.gaze_reroll_max_ms).u32(r.gaze_scan_period_ms)
      o.i16(r.gaze_amp_x).i16(r.gaze_amp_y)
    }
    add('IDLE', o)
  }

  // Emotions: a point, a row, and a place in the pick order each.
  {
    const o = new Out().u8(emotionCount).u8(resting).zeros(2)
    for (let i = 0; i < emotionCount; i++) {
      const p = doc.emotionPoints[i]!
      o.f32(p.v).f32(p.a).u8(doc.namedEmotionToExpressionIndex[i]!).u8(doc.pickOrderIndices[i]!).zeros(2)
    }
    add('EMOT', o)
  }
  {
    const o = new Out()
    for (const name of doc.emotionNames) o.name(name)
    add('EMNM', o)
  }
  // The triangulation: an anchor at each emotion's point, and the triangles over them.
  {
    const triangles = triangulate(doc)
    const o = new Out().u16(emotionCount).u16(triangles.length)
    doc.emotionPoints.forEach((p, i) => o.f32(p.v).f32(p.a).u8(i).zeros(3))
    for (const t of triangles) o.u16(t[0]).u16(t[1]).u16(t[2]).u16(0)
    add('TRIS', o)
  }

  // Verbs.
  {
    const o = new Out().u8(verbs.length).zeros(3)
    for (const v of verbs) o.u8(v.row)
    add('VERB', o)
  }
  {
    const o = new Out()
    for (const v of verbs) o.name(v.slug)
    add('VBNM', o)
  }
  {
    const o = new Out().u8(doc.verbTimelines.length).zeros(3)
    for (const t of doc.verbTimelines) {
      // What the firmware needs to play the document's keyframes (channels.ts).
      const keyframes = firmwareKeyframes(doc, t)
      o.u8(t.verb).u8(keyframes.length).u16(0).u32(t.loop_duration_ms)
      for (const k of keyframes) {
        o.u32(k.time_ms).u8(k.overrides.length).zeros(3)
        for (const v of k.overrides) o.u8(v.field).u8(v.strength).i16(v.targetValue)
      }
    }
    add('TIML', o)
  }
  // A verb's notes: one entry per timeline, with or without notes.
  {
    const o = new Out().u8(doc.verbTimelines.length).zeros(3)
    for (const t of doc.verbTimelines) {
      o.u8(t.verb).u8(t.sound_loop ? 1 : 0).u8(t.notes.length).u8(0).u32(t.loop_duration_ms)
      for (const n of t.notes) {
        o.u16(n.start_ms).u16(n.duration_ms).u8(n.midi).u8(n.wave).u8(n.amplitude).u8(n.noise)
        o.u16(n.attack_ms).u16(n.decay_ms).u8(n.sustain).u8(0).u16(n.release_ms)
      }
    }
    add('SNDS', o)
  }
  // The verb each trigger plays, in the firmware's order: none first.
  {
    const o = new Out().u8(TRIGGER_NAMES.length + 1).zeros(3).u8(0)
    for (const trigger of TRIGGER_NAMES) {
      const name = doc.triggers[trigger]
      const row = name === null ? -1 : doc.expressions.indexOf(name)
      const verb = verbs.findIndex((v, i) => i > 0 && v.row === row)
      o.u8(verb < 0 ? 0 : verb)
    }
    add('TRIG', o)
  }

  // General.
  {
    const s = doc.emotionSim
    add(
      'ESIM',
      new Out()
        .f32(s.tau_ms_activation)
        .f32(s.tau_ms_valence)
        .f32(s.tau_ms_raw_follow)
        .f32(s.snap_hysteresis_dist)
        .u32(s.snap_hysteresis_hold_ms)
        .f32(s.dist_sq_tie_eps)
        .f32(s.baseline_activation),
    )
  }
  {
    const a = doc.frameAnim
    add(
      'FANM',
      new Out()
        .f32(a.mood_ring_tau_ms)
        .f32(a.emotion_geometry_smooth_tau_ms)
        .u32(a.tick_interval_ms)
        .u32(a.tick_interval_stream_ms)
        .u32(a.thinking_flip_dur_ms)
        .u32(a.thinking_flip_min_ms)
        .u32(a.thinking_flip_max_ms)
        .u32(a.progress_fade_ms)
        .u32(a.effects_fade_ms)
        .u32(a.breath_period_ms)
        .f32(a.breath_eye_amp_px)
        .f32(a.breath_mouth_scale)
        .i16(a.emotion_bob_amp_follow_arm)
        .u16(a.default_blink_close_ms)
        .u16(a.default_blink_open_ms)
        .u16(a.default_gaze_move_ms)
        .u32(a.invalid_gaze_reroll_fallback_ms),
    )
  }
  add('VSIM', new Out().u32(doc.verbSim.strain_delay_ms).u32(doc.verbSim.default_overlay_duration_ms))
  {
    const { background: bg, foreground: fg } = doc.colours
    add('COLR', new Out().u8(bg[0]).u8(bg[1]).u8(bg[2]).u8(0).u8(fg[0]).u8(fg[1]).u8(fg[2]).u8(0))
  }

  // The header, then each section: a tag, a length, the contents, and zeros
  // up to a multiple of four bytes.
  const blob = new Out()
  blob.raw([0x53, 0x46, 0x50, 0x42]) // "SFPB"
  blob.u16(format).u16(HEADER_BYTES)
  blob.u32(0) // the length, filled in below
  blob.u32(0) // the checksum, likewise
  blob.u32(options.version)
  blob.name(options.id).zeros(ID_BYTES - options.id.length - 1)
  blob.u16(sections.length).u16(0)
  for (const { tag, body } of sections) {
    blob.raw([...tag].map((c) => c.charCodeAt(0)))
    blob.u32(body.length)
    blob.raw(body.toArray())
    blob.zeros((4 - (body.length % 4)) % 4)
  }

  const bytes = Uint8Array.from(blob.toArray())
  const view = new DataView(bytes.buffer)
  view.setUint32(8, bytes.length, true)
  // The checksum is of the whole blob with its own four bytes as zero.
  view.setUint32(CRC_OFFSET, crc32(bytes), true)
  return bytes
}
