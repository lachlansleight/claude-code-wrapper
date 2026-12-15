// A verb's keyframes as a person edits them, and as the firmware plays them.
//
// In a document at schema 8 every field is a channel of its own. A keyframe
// is a time, shared by all the channels, and lists the fields that have a
// key there. A field moves in a straight line from one of its keys to its
// next, whatever other fields have keys in between, and from its last key
// round the end of the loop to its first. A key of strength 0 is where the
// verb lets go of the field: its strength fades to nothing on the way there
// and back up on the way out, at the value of the key on the other side.
//
// The firmware (robot/*/src/face/VerbTimeline.cpp) reads keyframes another
// way: a field that a keyframe leaves out stays as the keyframe before left
// it, so it only ever moves across the one gap before its next key. That is
// also what a document at schema 7 meant.
//
// `filledKeyframes` writes the first as the second: at each keyframe a field
// has no key, it adds what the field has reached by then. The firmware is
// then playing the same straight lines (to the nearest whole number), and no
// firmware has to change. `explicitHolds` goes the other way for a schema 7
// timeline, adding the keys that say what it used to imply.
//
// This file imports nothing. The compiler (blob.ts, header.ts) uses it, and
// so does the site's face engine (dashboard/src/face-engine/filledTimeline.ts),
// so the editor draws what a robot is sent.

export interface ChannelOverride {
  field: number
  targetValue: number
  strength: number
}

export interface ChannelKeyframe {
  time_ms: number
  override_count: number
  overrides: ChannelOverride[]
}

/** As much of a timeline as these functions read. */
export interface ChannelTimeline {
  loop_duration_ms: number
  keyframes: readonly {
    time_ms: number
    overrides: readonly ChannelOverride[]
  }[]
}

/** What a field is at one moment. With a strength of 0 the verb is not setting it. */
interface State {
  value: number
  strength: number
}

const same = (a: State, b: State): boolean =>
  a.strength > 0 ? b.strength > 0 && a.value === b.value && a.strength === b.strength : b.strength <= 0

/** To the nearest whole number, halves away from zero, as the firmware's `lroundf`. */
function round(x: number): number {
  const r = Math.round(Math.abs(x))
  return x < 0 ? -r || 0 : r
}

/** A keyframe's overrides with one per field: where a field is listed twice, the later. */
function onePerField(overrides: readonly ChannelOverride[]): ChannelOverride[] {
  const last = new Map<number, number>()
  overrides.forEach((o, i) => last.set(o.field, i))
  return overrides.filter((o, i) => last.get(o.field) === i).map((o) => ({ ...o }))
}

/** Each field's key at each keyframe (or none), fields in the order they first appear. */
function channelsOf(keyframes: ChannelTimeline['keyframes']): Map<number, (ChannelOverride | null)[]> {
  const channels = new Map<number, (ChannelOverride | null)[]>()
  keyframes.forEach((keyframe, j) => {
    for (const o of keyframe.overrides) {
      let keys = channels.get(o.field)
      if (!keys) channels.set(o.field, (keys = keyframes.map(() => null)))
      keys[j] = o
    }
  })
  return channels
}

/** The nearest keyframe from `j` in one direction (round the loop) where `has` holds; `j` itself last. */
function nearest(count: number, j: number, step: 1 | -1, has: (i: number) => boolean): number {
  for (let d = 1; d < count; d++) {
    const i = (j + step * d + count * d) % count
    if (has(i)) return i
  }
  return j
}

/**
 * What a field has reached at keyframe `j`, where it has no key: somewhere
 * on the line from its key before to its key after.
 */
function reached(timeline: ChannelTimeline, keys: readonly (ChannelOverride | null)[], j: number): State {
  const frames = timeline.keyframes
  const loop = timeline.loop_duration_ms
  const before = nearest(frames.length, j, -1, (i) => keys[i] != null)
  const after = nearest(frames.length, j, 1, (i) => keys[i] != null)
  const a = keys[before]!
  const b = keys[after]!
  // A key found by going round the end of the loop is a loop away.
  const from = frames[before]!.time_ms - (before > j ? loop : 0)
  const to = frames[after]!.time_ms + (after < j ? loop : 0)
  const span = to - from
  const u = span > 0 ? Math.min(1, Math.max(0, (frames[j]!.time_ms - from) / span)) : 0

  if (a.strength > 0 && b.strength > 0) {
    return {
      value: round(a.targetValue + (b.targetValue - a.targetValue) * u),
      strength: round(a.strength + (b.strength - a.strength) * u),
    }
  }
  if (a.strength > 0) return { value: a.targetValue, strength: round(a.strength * (1 - u)) }
  if (b.strength > 0) return { value: b.targetValue, strength: round(b.strength * u) }
  return { value: a.targetValue, strength: 0 }
}

/**
 * A schema 8 timeline's keyframes as the firmware needs them. Every key the
 * timeline has is kept as it is; each keyframe also gets, for every field
 * with no key there, what that field has reached, unless the firmware would
 * already have it at that from the keyframes before.
 */
export function filledKeyframes(timeline: ChannelTimeline): ChannelKeyframe[] {
  const channels = channelsOf(timeline.keyframes)
  const fields = [...channels.keys()].sort((a, b) => a - b)
  /** What the firmware has each field at, after the keyframes so far. */
  const held = new Map<number, State>()

  return timeline.keyframes.map((keyframe, j) => {
    const overrides = onePerField(keyframe.overrides)
    for (const o of overrides) held.set(o.field, { value: o.targetValue, strength: o.strength })
    for (const field of fields) {
      const keys = channels.get(field)!
      if (keys[j]) continue
      const want = reached(timeline, keys, j)
      const have = held.get(field) ?? { value: want.value, strength: 0 }
      if (same(want, have)) continue
      overrides.push({ field, targetValue: want.value, strength: want.strength > 0 ? want.strength : 0 })
      held.set(field, want)
    }
    return { time_ms: keyframe.time_ms, override_count: overrides.length, overrides }
  })
}

/**
 * A schema 7 timeline's keyframes as schema 8 has them, playing exactly as
 * before. Where a field used to stay put until the keyframe before its next
 * key, it now has a key there saying so; where the verb had not yet set a
 * field, or had let go of it, it has a key of strength 0. Keys that then say
 * nothing (the same as the field's keys on both sides) are left out.
 */
export function explicitHolds(timeline: ChannelTimeline): ChannelKeyframe[] {
  const frames = timeline.keyframes
  const count = frames.length
  const channels = channelsOf(frames)

  /** The keys each field ends up with: its state at every keyframe it keeps one. */
  const kept = new Map<number, (State | null)[]>()
  for (const [field, keys] of channels) {
    if (!keys.some((k) => k && k.strength > 0)) continue // never set: nothing to keep
    // A key of strength 0 needs a value in the field's range: one the field takes.
    const first = keys.find((k) => k && k.strength > 0)!
    const states: State[] = []
    let state: State = { value: first.targetValue, strength: 0 }
    for (let j = 0; j < count; j++) {
      const key = keys[j]
      if (key) state = { value: key.targetValue, strength: key.strength > 0 ? key.strength : 0 }
      states.push(state)
    }
    const keep: (State | null)[] = [...states]
    let left = count
    for (let j = count - 1; j >= 0 && left > 1; j--) {
      const before = nearest(count, j, -1, (i) => keep[i] !== null)
      const after = nearest(count, j, 1, (i) => keep[i] !== null)
      if (same(states[before]!, states[j]!) && same(states[j]!, states[after]!)) {
        keep[j] = null
        left--
      }
    }
    kept.set(field, keep)
  }

  const fields = [...kept.keys()].sort((a, b) => a - b)
  return frames.map((keyframe, j) => {
    const key = (field: number): ChannelOverride | null => {
      const state = kept.get(field)?.[j]
      return state ? { field, targetValue: state.value, strength: state.strength } : null
    }
    // The keys the keyframe had, in its order, then the ones it gained.
    const had = onePerField(keyframe.overrides).map((o) => o.field)
    const overrides = [...had, ...fields.filter((f) => !had.includes(f))]
      .map(key)
      .filter((o): o is ChannelOverride => o !== null)
    return { time_ms: keyframe.time_ms, override_count: overrides.length, overrides }
  })
}
