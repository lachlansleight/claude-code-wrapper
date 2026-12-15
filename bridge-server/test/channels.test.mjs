// A verb's keyframes (src/presets/channels.ts): what a document means by
// them, and what the firmware is given so that it plays that.
//
// In a document each field moves between its own keys. The firmware holds a
// field that a keyframe leaves out, so the compiler fills the keyframes in
// between. The firmware's side is played here by the site's port of its
// sampler (dashboard/src/face-engine/verbTimeline.ts), bundled as the page
// has it.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { compilePreset } from '../dist/presets/blob.js'
import { explicitHolds, filledKeyframes } from '../dist/presets/channels.js'
import { firmwareKeyframes } from '../dist/presets/document.js'
import { FIELDS } from '../dist/presets/fields.js'
import { validatePreset } from '../dist/presets/validate.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPLAY = join(
  root,
  '../robot/sultana-bot-v4/host/build',
  process.platform === 'win32' ? 'sultana-replay.exe' : 'sultana-replay',
)
const builtin = () => JSON.parse(readFileSync(join(root, 'presets/builtin.json'), 'utf8'))

const dir = mkdtempSync(join(tmpdir(), 'sultana-channels-'))
after(() => rmSync(dir, { recursive: true, force: true }))

/** The site's face engine: its port of the firmware's sampler, and the timeline it samples. */
let engine

before(async () => {
  const outfile = join(dir, 'engine.mjs')
  await build({
    stdin: {
      contents: `
        export { sampleVerbTimelineFromTable } from './dashboard/src/face-engine/verbTimeline.ts'
        export { filledTimeline } from './dashboard/src/face-engine/filledTimeline.ts'
      `,
      resolveDir: root,
      loader: 'ts',
    },
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    logLevel: 'silent',
  })
  engine = await import(pathToFileURL(outfile).href)
})

const A = 0
const B = 1

const key = (field, targetValue, strength = 100) => ({ field, targetValue, strength })
const at = (time_ms, ...overrides) => ({ time_ms, override_count: overrides.length, overrides })
const timeline = (loop_duration_ms, ...keyframes) => ({ loop_duration_ms, keyframes })

/** What the firmware has `field` at, `ms` into keyframes it is given as they are: null if the verb is not setting it. */
function played(loop_duration_ms, keyframes, field, ms) {
  const has = new Array(32).fill(false)
  const vals = Array.from({ length: 32 }, () => ({ value: 0, strength: 0 }))
  engine.sampleVerbTimelineFromTable(
    { loop_duration_ms, keyframe_count: keyframes.length, keyframes },
    ms,
    has,
    vals,
  )
  return has[field] ? vals[field] : null
}

/** The same for a document's timeline at schema 8: filled, then played. */
const plays = (t, field, ms) => played(t.loop_duration_ms, filledKeyframes(t), field, ms)

/** What the firmware has every field at after each keyframe, as text to compare. */
function states(keyframes) {
  const held = new Map()
  return keyframes.map((k) => {
    for (const o of k.overrides) {
      if (o.strength > 0) held.set(o.field, `${o.targetValue}/${o.strength}`)
      else held.delete(o.field)
    }
    return `${k.time_ms}: ${[...held].sort((a, b) => a[0] - b[0]).join(' ')}`
  })
}

// One field keyed at 0 and 600, another at 0 and 1200: the case that showed
// the difference. The second used to wait at 500 until 600, then hurry.
const twoChannels = () =>
  timeline(1800, at(0, key(A, 0), key(B, 500)), at(600, key(A, 100)), at(1200, key(B, 750)))

describe("a verb's keyframes", () => {
  test('a field moves straight between its own keys, whatever else has a key in between', () => {
    const t = twoChannels()
    assert.deepEqual(
      [0, 300, 600, 900, 1200].map((ms) => plays(t, B, ms).value),
      [500, 563, 625, 688, 750],
    )
    // Played as they are, the firmware holds the field at the keyframe that leaves it out.
    assert.deepEqual(
      [0, 300, 600, 900, 1200].map((ms) => played(t.loop_duration_ms, t.keyframes, B, ms).value),
      [500, 500, 500, 625, 750],
    )
  })

  test('filling adds a key only where the firmware would otherwise be wrong', () => {
    const filled = filledKeyframes(twoChannels())
    assert.deepEqual(filled, [
      at(0, key(A, 0), key(B, 500)),
      at(600, key(A, 100), key(B, 625)),
      // The first field is on its way back to its first key, round the end of the loop.
      at(1200, key(B, 750), key(A, 50)),
    ])
  })

  test('a field goes from its last key round the end of the loop to its first', () => {
    const t = timeline(1800, at(0, key(A, 0), key(B, 500)), at(1200, key(B, 750)), at(1500, key(A, 90)))
    assert.equal(plays(t, B, 1500).value, 625)
    assert.equal(plays(t, B, 1650).value, 563)
    assert.equal(plays(t, A, 1200).value, 72)
  })

  test('before the first keyframe a field is still on its way there from its last key', () => {
    // Nothing has a key at 0. The firmware's own numbers for this are in v4's preset test.
    const late = timeline(1000, at(200, key(A, 0)), at(600, key(A, 400)))
    assert.deepEqual(
      [0, 100, 199, 200, 400, 600, 800, 999].map((ms) => played(late.loop_duration_ms, late.keyframes, A, ms).value),
      [133, 67, 1, 0, 200, 400, 267, 134],
    )
    // Two fields with keys of their own, the first of them at 300.
    const t = timeline(1800, at(300, key(A, 0), key(B, 500)), at(900, key(A, 100)), at(1500, key(B, 750)))
    assert.equal(plays(t, B, 0).value, 625)
    assert.equal(plays(t, B, 1650).value, 688)
    assert.equal(plays(t, A, 0).value, 25)
    assert.equal(plays(t, A, 1500).value, 50)
    for (let ms = 0; ms < 3600; ms++) {
      const step = Math.abs(plays(t, B, ms + 1).value - plays(t, B, ms).value)
      assert.ok(step <= 1, `a jump of ${step} at ${ms} ms`)
    }
  })

  test('a keyframe past the end of the loop gives no value from outside the keyframes', () => {
    for (const [loop, first, last] of [[1000, 200, 1100], [1000, 200, 1500], [1000, 1200, 1500], [1000, 200, 200]]) {
      const keyframes = [at(first, key(A, 0)), at(last, key(A, 400))]
      for (let ms = 0; ms < 2000; ms++) {
        const got = played(loop, keyframes, A, ms)
        assert.ok(got && got.value >= 0 && got.value <= 400, `${got?.value} at ${ms} ms of ${first}..${last}`)
      }
    }
  })

  test('a field with one key keeps it for the whole loop, wherever the key is', () => {
    const t = timeline(1800, at(0, key(A, 0)), at(600, key(A, 100), key(B, 40)), at(1200, key(A, 0)))
    for (const ms of [0, 300, 600, 1000, 1500, 1799]) assert.deepEqual(plays(t, B, ms), { value: 40, strength: 100 })
  })

  test('a key of strength 0 is where the verb lets go of the field', () => {
    const t = timeline(1800, at(0, key(A, 0), key(B, 500)), at(600, key(A, 100)), at(1200, key(B, 0, 0)))
    assert.deepEqual(plays(t, B, 600), { value: 500, strength: 50 })
    assert.deepEqual(plays(t, B, 900), { value: 500, strength: 25 })
    assert.equal(plays(t, B, 1200), null)
    // And it takes hold again on the way round to the first key.
    assert.deepEqual(plays(t, B, 1500), { value: 500, strength: 50 })
  })

  test('a timeline with a key for every field at every keyframe is left as it is', () => {
    const t = timeline(1800, at(0, key(A, 0), key(B, 500)), at(600, key(A, 100), key(B, 0, 0)), at(1200, key(B, 750), key(A, 3)))
    assert.deepEqual(filledKeyframes(t), t.keyframes)
    const one = timeline(1000, at(0, key(A, 7), key(B, 9, 40)))
    assert.deepEqual(filledKeyframes(one), one.keyframes)
    assert.deepEqual(filledKeyframes(timeline(1000)), [])
  })

  test('the engine draws a timeline as a robot is sent it, and again after it is edited', () => {
    const tab = { verb: 0, sound_loop: false, notes: [], keyframe_count: 3, ...twoChannels() }
    const first = engine.filledTimeline(tab)
    assert.deepEqual(first.keyframes, filledKeyframes(tab))
    assert.equal(engine.filledTimeline(tab), first, 'kept while nothing changes')
    // The editor changes a timeline in place.
    tab.keyframes[2].overrides[0].targetValue = 900
    assert.deepEqual(engine.filledTimeline(tab).keyframes[1].overrides, [key(A, 100), key(B, 700)])
  })
})

describe('a timeline from before schema 8', () => {
  test('gets the keys that say what it used to imply', () => {
    assert.deepEqual(explicitHolds(twoChannels()), [
      at(0, key(A, 0), key(B, 500)),
      // The second field stayed put until the keyframe before its next key.
      at(600, key(A, 100), key(B, 500)),
      // The first stayed where its last key left it, to the end of the loop.
      at(1200, key(B, 750), key(A, 100)),
    ])
  })

  test('a field that never changes keeps its one key', () => {
    const t = timeline(1800, at(0, key(A, 0), key(B, 500)), at(600, key(A, 100)), at(1200, key(A, 0)))
    assert.deepEqual(explicitHolds(t), t.keyframes)
  })

  test('a field the verb had not yet set, or had let go of, gets keys of strength 0', () => {
    const t = timeline(1800, at(0, key(A, 0)), at(600, key(A, 100)), at(1200, key(A, 0), key(B, 40)))
    assert.deepEqual(explicitHolds(t), [
      at(0, key(A, 0), key(B, 40, 0)),
      at(600, key(A, 100), key(B, 40, 0)),
      at(1200, key(A, 0), key(B, 40)),
    ])
  })

  test('plays exactly as it did, whatever it holds', () => {
    // Timelines made from a fixed seed: up to six keyframes over six fields,
    // each field keyed in about half of them, some at strength 0.
    let seed = 20261215
    const random = (n) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return Math.floor((seed / 0x100000000) * n)
    }
    for (let n = 0; n < 400; n++) {
      const count = 1 + random(6)
      const keyframes = []
      let time = random(2) * 60
      for (let j = 0; j < count; j++) {
        const overrides = []
        for (let field = 0; field < 6; field++) {
          if (random(2)) overrides.push(key(field, random(201) - 100, [0, 50, 100, 100][random(4)]))
        }
        keyframes.push(at(time, ...overrides))
        time += 60 * (1 + random(10))
      }
      const old = timeline(time + 60 * random(5), ...keyframes)
      const now = timeline(old.loop_duration_ms, ...explicitHolds(old))
      const filled = filledKeyframes(now)
      assert.deepEqual(states(filled), states(old.keyframes), `timeline ${n}: ${JSON.stringify(old)}`)
      assert.deepEqual(
        filled.map((k) => k.time_ms),
        old.keyframes.map((k) => k.time_ms),
      )
      for (const k of now.keyframes) {
        assert.equal(new Set(k.overrides.map((o) => o.field)).size, k.overrides.length, 'one key per field')
      }
    }
  })
})

describe('the bridge and a schema 7 preset', () => {
  /** The built-in with one verb given the two-channel timeline, in two of its own fields. */
  function withGap(schemaVersion) {
    const doc = builtin()
    doc.schemaVersion = schemaVersion
    const t = doc.verbTimelines.find((v) => v.keyframes.length === 1 && v.keyframes[0].overrides.length >= 2)
    const [a, b] = t.keyframes[0].overrides
    const far = (o) => {
      const { min, max } = FIELDS[o.field]
      return o.targetValue - min > max - o.targetValue ? min : max
    }
    t.keyframes.push(at(600, { ...a }), at(1200, { ...b, targetValue: far(b) }))
    t.keyframe_count = t.keyframes.length
    t.loop_duration_ms = Math.max(t.loop_duration_ms, 1800)
    return { doc, t, field: b.field }
  }

  test('it is still a preset, and compiles as it always did', () => {
    const old = withGap(7)
    assert.equal(validatePreset(old.doc), null)
    assert.equal(firmwareKeyframes(old.doc, old.t), old.t.keyframes, 'its keyframes go to the firmware as they are')

    const now = withGap(8)
    assert.equal(validatePreset(now.doc), null)
    const filled = firmwareKeyframes(now.doc, now.t)
    assert.equal(filled[1].overrides.length, 2, 'at schema 8 the gap is filled')
    const [from, to] = [now.t.keyframes[0], now.t.keyframes[2]].map(
      (k) => k.overrides.find((o) => o.field === now.field).targetValue,
    )
    assert.deepEqual(filled[1].overrides[1], key(now.field, Math.round((from + to) / 2)), 'with the value half way')

    const blobs = [old.doc, now.doc].map((doc) => compilePreset(doc, { id: 'fp_channels', version: 1 }))
    assert.ok(blobs[1].length > blobs[0].length, 'and the blob has the keys that fill it')
    if (existsSync(REPLAY)) {
      // The firmware loads both.
      blobs.forEach((blob, i) => {
        const file = join(dir, `gap-${i}.blob`)
        writeFileSync(file, blob)
        execFileSync(REPLAY, ['--check-preset', file], { stdio: 'pipe' })
      })
    }
  })

  test('schemas other than 7 and 8 are refused', () => {
    for (const schemaVersion of [6, 9, '8', undefined]) {
      assert.match(validatePreset({ ...builtin(), schemaVersion }) ?? '', /schemaVersion/)
    }
  })
})
