// A face preset as it is stored and edited: a JSON document, at schema 8.
// The shape is the one the Face Editor reads and writes (its
// `FaceConfigSnapshot`, dashboard/src/preset-document/snapshot.ts),
// redundancies and all (`keyframe_count` beside `keyframes`, and so on).
//
// A device never sees this. The bridge compiles it to a blob (blob.ts), and
// the limits below are the firmware's (robot/*/src/face/FacePreset.h).
//
// Schema 7 has the same shape and is still read: presets stored before
// schema 8 stay as they are until the Face Editor next saves them. The two
// differ in what a verb's keyframes mean (channels.ts): at 8 a field moves
// between its own keys, at 7 it stayed put until the keyframe before its
// next one, which is how the firmware plays keyframes.

import { filledKeyframes } from './channels.js'

/** The document schema the Face Editor writes, and the built-in is at. */
export const PRESET_SCHEMA_VERSION = 8

/** The schemas this bridge stores and compiles. */
export const PRESET_SCHEMAS: readonly number[] = [7, 8]

/** Most emotions and verbs a preset may hold. */
export const MAX_EMOTIONS = 32
export const MAX_VERBS = 24
/** One row of fields per emotion and per verb. */
export const MAX_EXPRESSIONS = MAX_EMOTIONS + MAX_VERBS

export const MAX_KEYFRAMES = 16
export const MAX_KEYFRAME_OVERRIDES = 32
export const MAX_NOTES = 48
export const MIDI_MIN = 36
export const MIDI_MAX = 84

/** Longest name of an emotion, verb or expression as the firmware knows it. */
export const NAME_MAX = 31

/**
 * The situations the firmware plays a verb for, in the order of its
 * `VerbSystem::Trigger` enum (which starts with None, so a trigger's value
 * there is its index here plus one).
 */
export const TRIGGER_NAMES = [
  'thinking',
  'reading',
  'writing',
  'executing',
  'straining',
  'asleep',
  'waking',
  'attention',
  'celebrating',
] as const

export type TriggerName = (typeof TRIGGER_NAMES)[number]

export interface FieldCell {
  value: number
  /** 0..100: how hard this row insists on the value when rows are blended. */
  strength: number
}

export interface EmotionPoint {
  /** Valence, -1..1. */
  v: number
  /** Activation, 0..1. */
  a: number
}

export interface KeyframeOverride {
  /** Index into the fields (fields.ts). */
  field: number
  targetValue: number
  strength: number
}

/** A time in the verb's loop, and the fields that have a key there. */
export interface VerbKeyframe {
  time_ms: number
  override_count: number
  overrides: KeyframeOverride[]
}

export interface SoundNote {
  start_ms: number
  duration_ms: number
  midi: number
  /** 0 sine, 1 triangle, 2 square, 3 saw. */
  wave: number
  amplitude: number
  noise: number
  attack_ms: number
  decay_ms: number
  sustain: number
  release_ms: number
}

export interface VerbTimeline {
  /** Index of the verb's row in `expressions`. */
  verb: number
  loop_duration_ms: number
  keyframe_count: number
  keyframes: VerbKeyframe[]
  /** True if the notes repeat with every loop; false if they play once. */
  sound_loop: boolean
  notes: SoundNote[]
}

export interface IdleAnimRow {
  blink_period_min_ms: number
  blink_period_max_ms: number
  blink_close_ms: number
  blink_open_ms: number
  bob_amplitude_px: number
  /** 0 off, 1 random glances, 2 orbit, 3 scan. */
  gaze_style: number
  gaze_move_ms: number
  gaze_rand_span_x: number
  gaze_rand_span_y: number
  gaze_reroll_min_ms: number
  gaze_reroll_max_ms: number
  gaze_scan_period_ms: number
  gaze_amp_x: number
  gaze_amp_y: number
}

export interface EmotionSimConfig {
  tau_ms_activation: number
  tau_ms_valence: number
  tau_ms_raw_follow: number
  snap_hysteresis_dist: number
  snap_hysteresis_hold_ms: number
  dist_sq_tie_eps: number
  baseline_activation: number
}

export interface FrameAnimConfig {
  mood_ring_tau_ms: number
  emotion_geometry_smooth_tau_ms: number
  tick_interval_ms: number
  tick_interval_stream_ms: number
  thinking_flip_dur_ms: number
  thinking_flip_min_ms: number
  thinking_flip_max_ms: number
  progress_fade_ms: number
  effects_fade_ms: number
  breath_period_ms: number
  breath_eye_amp_px: number
  breath_mouth_scale: number
  emotion_bob_amp_follow_arm: number
  default_blink_close_ms: number
  default_blink_open_ms: number
  default_gaze_move_ms: number
  invalid_gaze_reroll_fallback_ms: number
}

export interface VerbSimConfig {
  strain_delay_ms: number
  default_overlay_duration_ms: number
}

export type Rgb = [number, number, number]

export interface PresetDocument {
  schemaVersion: number
  /**
   * One name per row of the expression tables, in PascalCase: an emotion's
   * ("Neutral") or a verb's ("VerbThinking"). The firmware knows them in
   * snake case.
   */
  expressions: string[]
  expressionIsEmotion: boolean[]

  /** Emotions, by slug ("neutral"). The arrays below run parallel to this. */
  emotionNames: string[]
  emotionPoints: EmotionPoint[]
  emotionBreathes: boolean[]
  /** Emotion indices: when two are as near as each other, the earlier wins. */
  pickOrderIndices: number[]
  /** Each emotion's row in `expressions`. */
  namedEmotionToExpressionIndex: number[]
  /** Slug of the emotion the mood rests at. */
  restingEmotion: string

  /** One row of fields per expression. A verb's row is not used. */
  baseTargets: FieldCell[][]
  idleAnim: IdleAnimRow[]

  verbTimelines: VerbTimeline[]
  /** The verb each trigger plays, as its expression name, or null for none. */
  triggers: Record<TriggerName, string | null>

  emotionSim: EmotionSimConfig
  frameAnim: FrameAnimConfig
  verbSim: VerbSimConfig
  colours: { background: Rgb; foreground: Rgb }
}

/**
 * A verb's keyframes as the firmware plays them: at schema 8, with each
 * field's line between its keys written out at the keyframes in between; at
 * schema 7, as they are.
 */
export function firmwareKeyframes(doc: PresetDocument, timeline: VerbTimeline): VerbKeyframe[] {
  return doc.schemaVersion >= 8 ? filledKeyframes(timeline) : timeline.keyframes
}

/** "VerbAttractingAttention" to "verb_attracting_attention": a row's name in the firmware. */
export function expressionSlug(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()
}

/** "VerbAttractingAttention" to "attracting_attention"; null for a name that is not a verb's. */
export function verbSlug(expressionName: string): string | null {
  if (!expressionName.startsWith('Verb')) return null
  const tail = expressionName.slice(4)
  if (!tail) return null
  return tail
    .replace(/([A-Z])/g, '_$1')
    .toLowerCase()
    .replace(/^_/, '')
}
