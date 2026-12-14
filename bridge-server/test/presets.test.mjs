// Face presets: the document's rules (src/presets/validate.ts) and the blob
// the bridge compiles a preset into (src/presets/blob.ts).
//
// The blob is read by firmware, so the tests are tied to the firmware's own
// files: the built-in preset as the firmware writes it out
// (robot/sultana-bot-v4/host/fixtures/builtin.blob) must be exactly what
// this compiler makes of the editor's saved copy of that preset. Where the
// firmware's host build is there (robot/sultana-bot-v4/host, `make`), its
// loader is also asked directly about blobs made here.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { BLOB_FORMATS, compilePreset, crc32, isPresetId } from '../dist/presets/blob.js'
import { builtinPreset } from '../dist/presets/builtin.js'
import { TRIGGER_NAMES } from '../dist/presets/document.js'
import { FIELDS } from '../dist/presets/fields.js'
import { validatePreset } from '../dist/presets/validate.js'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const BUILTIN_DOC = join(repo, 'face-editor/src/app/_lib/face-engine/FACE_CONFIG_DATA.snapshot.json')
const BUILTIN_BLOB = join(repo, 'robot/sultana-bot-v4/host/fixtures/builtin.blob')
const BUILTIN_BLOB_V3 = join(repo, 'robot/sultana-bot-v3/host/fixtures/builtin.blob')
const REPLAY = join(repo, 'robot/sultana-bot-v4/host/build', process.platform === 'win32' ? 'sultana-replay.exe' : 'sultana-replay')

const builtin = () => JSON.parse(readFileSync(BUILTIN_DOC, 'utf8'))

/** The built-in with one change made to it. */
const changed = (change) => {
  const doc = builtin()
  change(doc)
  return doc
}

const verbRow = (doc, n = 0) => doc.expressions.findIndex((_, i) => !doc.expressionIsEmotion[i] && n-- === 0)
const emotionRow = (doc) => doc.namedEmotionToExpressionIndex[0]

describe('a preset document', () => {
  test('the built-in preset is one', () => {
    assert.equal(validatePreset(builtin()), null)
  })

  test('what is not a preset is refused, with a reason', () => {
    for (const value of [null, 42, 'preset', [], {}]) {
      assert.equal(typeof validatePreset(value), 'string')
    }
  })

  // Each is one change to the built-in, and a word the reason must contain.
  const refusals = [
    ['another schema', (d) => (d.schemaVersion = 6), 'schemaVersion'],
    ['no expressions', (d) => (d.expressions = []), 'expressions'],
    ['an expression listed twice', (d) => (d.expressions[1] = d.expressions[0]), 'twice'],
    ['a verb not named as one', (d) => (d.expressions[verbRow(d)] = 'Thinking'), 'VerbThinking'],
    ['a name the firmware cannot hold', (d) => (d.expressions[verbRow(d)] = 'Verb' + 'Long'.repeat(10)), 'longer'],
    ['too few emotions', (d) => (d.emotionNames.length = 2), 'three'],
    ['an emotion with a bad name', (d) => (d.emotionNames[1] = 'Not A Slug'), 'lower-case'],
    ['an emotion listed twice', (d) => (d.emotionNames[1] = d.emotionNames[0]), 'twice'],
    ['a point outside the mood', (d) => (d.emotionPoints[0].v = 1.5), 'valence'],
    ['a point that is not a number', (d) => (d.emotionPoints[0].a = null), 'valence'],
    ['an emotion on a verb\'s row', (d) => (d.namedEmotionToExpressionIndex[0] = verbRow(d)), 'row of its own'],
    ['two emotions on one row', (d) => (d.namedEmotionToExpressionIndex[1] = d.namedEmotionToExpressionIndex[0]), 'shares'],
    ['a pick order that repeats', (d) => (d.pickOrderIndices[0] = d.pickOrderIndices[1]), 'pickOrderIndices'],
    ['a resting emotion that is not one', (d) => (d.restingEmotion = 'nowhere'), 'restingEmotion'],
    ['breathing left out for an emotion', (d) => d.emotionBreathes.pop(), 'emotionBreathes'],
    ['a row with a field missing', (d) => d.baseTargets[0].pop(), 'fields'],
    ['a strength over 100', (d) => (d.baseTargets[0][0].strength = 101), 'strength'],
    ['a ring colour below zero', (d) => (d.baseTargets[emotionRow(d)][21].value = -1), 'ring_r'],
    ['a value that is not whole', (d) => (d.baseTargets[emotionRow(d)][0].value = 1.5), 'whole number'],
    ['a gaze style that does not exist', (d) => (d.idleAnim[0].gaze_style = 9), 'gaze_style'],
    ['a timeline for an emotion', (d) => (d.verbTimelines[0].verb = emotionRow(d)), 'verbs'],
    ['two timelines for one verb', (d) => (d.verbTimelines[1].verb = d.verbTimelines[0].verb), 'two timelines'],
    ['keyframes out of order', (d) => (d.verbTimelines[0].keyframes[0].time_ms = 999999), 'order'],
    ['a keyframe count that is wrong', (d) => (d.verbTimelines[0].keyframe_count += 1), 'keyframe_count'],
    ['a keyframe on a field that does not exist', (d) => (d.verbTimelines[0].keyframes[0].overrides[0].field = 32), 'does not exist'],
    ['a keyframe outside its field\'s range', (d) => {
      const o = d.verbTimelines[0].keyframes[0].overrides[0]
      o.targetValue = FIELDS[o.field].max + 1
    }, 'whole number from'],
    ['too many keyframes', (d) => {
      const t = d.verbTimelines[0]
      while (t.keyframes.length < 17) t.keyframes.push({ time_ms: 9000000, override_count: 0, overrides: [] })
      t.keyframe_count = t.keyframes.length
    }, 'at most 16'],
    ['a note past the end of its loop', (d) => {
      const t = d.verbTimelines[0]
      t.notes = [{ start_ms: t.loop_duration_ms, duration_ms: 10, midi: 60, wave: 0, amplitude: 50, noise: 0, attack_ms: 0, decay_ms: 0, sustain: 100, release_ms: 0 }]
    }, 'within'],
    ['a note out of range', (d) => {
      d.verbTimelines[0].notes = [{ start_ms: 0, duration_ms: 10, midi: 3, wave: 0, amplitude: 50, noise: 0, attack_ms: 0, decay_ms: 0, sustain: 100, release_ms: 0 }]
    }, 'midi'],
    ['a trigger that plays an emotion', (d) => (d.triggers.reading = d.expressions[emotionRow(d)]), 'reading'],
    ['a trigger that plays nothing known', (d) => (d.triggers.asleep = 'VerbNowhere'), 'asleep'],
    ['a time constant of zero', (d) => (d.emotionSim.tau_ms_valence = 0), 'time constant'],
    ['a baseline outside the mood', (d) => (d.emotionSim.baseline_activation = 2), 'baseline_activation'],
    ['a frame interval of zero', (d) => (d.frameAnim.tick_interval_ms = 0), 'frame interval'],
    ['a fade of zero', (d) => (d.frameAnim.progress_fade_ms = 0), 'fades'],
    ['a breath that is not finite', (d) => (d.frameAnim.breath_eye_amp_px = Number.POSITIVE_INFINITY), 'breath'],
    ['a strain delay that is not a number', (d) => (d.verbSim.strain_delay_ms = '5000'), 'verbSim'],
    ['a colour out of range', (d) => (d.colours.background = [0, 0, 256]), 'colours'],
    ['no colours', (d) => delete d.colours, 'colours'],
  ]
  for (const [what, change, word] of refusals) {
    test(`refused: ${what}`, () => {
      const reason = validatePreset(changed(change))
      assert.equal(typeof reason, 'string', 'it was accepted')
      assert.ok(reason.includes(word), `the reason does not mention "${word}": ${reason}`)
    })
  }

  test('a trigger may play nothing', () => {
    assert.equal(validatePreset(changed((d) => (d.triggers.waking = null))), null)
  })
})

describe("the bridge's copy of the built-in preset", () => {
  test('is the one the face editor saved', () => {
    // presets/builtin.json is written by the editor's Save, with its own
    // snapshot. If they differ, one was changed by hand: npm run emit-config
    // in face-editor rewrites both.
    assert.deepEqual(JSON.parse(readFileSync(join(repo, 'bridge-server/presets/builtin.json'), 'utf8')), builtin())
  })

  test("is the face the site's home page draws", () => {
    // The site carries the face engine and, with it, the editor's generated
    // data file. npm run emit-config in face-editor writes both copies.
    const generated = 'src/app/_lib/face-engine/FACE_CONFIG_DATA.ts'
    assert.equal(
      readFileSync(join(repo, 'bridge-server/dashboard/src/face-engine/FACE_CONFIG_DATA.ts'), 'utf8'),
      readFileSync(join(repo, 'face-editor', generated), 'utf8'),
    )
  })

  test('is a preset, and each caller gets a copy of its own', () => {
    const a = builtinPreset()
    assert.equal(validatePreset(a), null)
    a.restingEmotion = 'changed'
    assert.notEqual(builtinPreset().restingEmotion, 'changed')
  })
})

describe('a preset blob', () => {
  const firmwareBlob = readFileSync(BUILTIN_BLOB)

  test("the built-in compiles to the firmware's own blob of it, byte for byte", () => {
    const blob = compilePreset(builtin(), { id: 'builtin', version: 0 })
    assert.equal(Buffer.compare(Buffer.from(blob), firmwareBlob), 0,
      'compilePreset() and the firmware disagree about the built-in preset. If the built-in changed, ' +
        'run `make golden` in robot/sultana-bot-v4/host (and v3); if the layout changed, change both writers.')
  })

  test('both robots hold the same built-in', { skip: !existsSync(BUILTIN_BLOB_V3) && 'v3 has no blob fixture' }, () => {
    assert.equal(Buffer.compare(readFileSync(BUILTIN_BLOB_V3), firmwareBlob), 0)
  })

  test('its header carries the ID, the version, its length and a checksum of the rest', () => {
    const blob = compilePreset(builtin(), { id: 'fp_abc123', version: 42 })
    const view = new DataView(blob.buffer)
    assert.equal(Buffer.from(blob.subarray(0, 4)).toString(), 'SFPB')
    assert.equal(view.getUint16(4, true), 1)
    assert.equal(view.getUint32(8, true), blob.length)
    assert.equal(view.getUint32(16, true), 42)
    assert.equal(Buffer.from(blob.subarray(20, 29)).toString(), 'fp_abc123')
    assert.equal(blob[29], 0)
    const zeroed = Uint8Array.from(blob)
    zeroed.fill(0, 12, 16)
    assert.equal(view.getUint32(12, true), crc32(zeroed))
    assert.equal(blob.length % 4, 0)
  })

  test('the same preset always compiles to the same bytes', () => {
    const a = compilePreset(builtin(), { id: 'fp_same', version: 1 })
    const b = compilePreset(builtin(), { id: 'fp_same', version: 1 })
    assert.equal(Buffer.compare(Buffer.from(a), Buffer.from(b)), 0)
  })

  test('a document that is not a preset does not compile', () => {
    assert.throws(() => compilePreset(changed((d) => (d.restingEmotion = 'nowhere')), { id: 'fp_x', version: 1 }), /restingEmotion/)
    assert.throws(() => compilePreset({}, { id: 'fp_x', version: 1 }))
  })

  test('nor does it for an ID a device cannot keep, or a format this bridge does not write', () => {
    assert.throws(() => compilePreset(builtin(), { id: 'Not An ID', version: 1 }), /ID/)
    assert.throws(() => compilePreset(builtin(), { id: 'x'.repeat(24), version: 1 }), /ID/)
    assert.throws(() => compilePreset(builtin(), { id: 'fp_x', version: -1 }), /version/)
    assert.throws(() => compilePreset(builtin(), { id: 'fp_x', version: 1, format: 99 }), /format/)
    assert.ok(isPresetId('fp_abcdefghij') && !isPresetId('') && !isPresetId('fp-dash'))
    assert.deepEqual([...BLOB_FORMATS], [1])
  })
})

// A small generator of presets that keep to the rules, each a few random
// changes away from the built-in.
function randomPreset(next) {
  const doc = builtin()
  const pick = (n) => next() % n
  const between = (min, max) => min + pick(max - min + 1)
  const verbs = doc.expressions.filter((_, i) => !doc.expressionIsEmotion[i])
  const changes = 1 + pick(8)
  for (let c = 0; c < changes; c++) {
    switch (pick(10)) {
      case 0: {
        const row = doc.namedEmotionToExpressionIndex[pick(doc.emotionNames.length)]
        const f = pick(FIELDS.length)
        doc.baseTargets[row][f] = { value: between(FIELDS[f].min, FIELDS[f].max), strength: between(0, 100) }
        break
      }
      case 1:
        doc.emotionPoints[pick(doc.emotionPoints.length)] = { v: between(-1000, 1000) / 1000, a: between(0, 1000) / 1000 }
        break
      case 2:
        doc.triggers[TRIGGER_NAMES[pick(TRIGGER_NAMES.length)]] = pick(4) === 0 ? null : verbs[pick(verbs.length)]
        break
      case 3:
        doc.emotionBreathes[pick(doc.emotionBreathes.length)] = pick(2) === 0
        break
      case 4:
        doc.restingEmotion = doc.emotionNames[pick(doc.emotionNames.length)]
        break
      case 5: {
        const t = doc.verbTimelines[pick(doc.verbTimelines.length)]
        const count = pick(17)
        t.keyframes = []
        let time = 0
        for (let k = 0; k < count; k++) {
          const overrides = []
          for (let o = pick(33); o > 0; o--) {
            const f = pick(FIELDS.length)
            overrides.push({ field: f, targetValue: between(FIELDS[f].min, FIELDS[f].max), strength: between(0, 100) })
          }
          t.keyframes.push({ time_ms: time, override_count: overrides.length, overrides })
          time += pick(2000)
        }
        t.keyframe_count = count
        t.loop_duration_ms = pick(3) === 0 ? 0 : time + pick(3000)
        t.notes = []
        break
      }
      case 6: {
        const t = doc.verbTimelines[pick(doc.verbTimelines.length)]
        if (t.loop_duration_ms < 200 || t.loop_duration_ms > 60000) break
        t.sound_loop = pick(2) === 0
        t.notes = []
        for (let n = pick(49); n > 0; n--) {
          const start = pick(t.loop_duration_ms - 100)
          t.notes.push({
            start_ms: start, duration_ms: between(1, Math.min(t.loop_duration_ms - start, 60000)),
            midi: between(36, 84), wave: pick(4), amplitude: between(0, 100), noise: between(0, 100),
            attack_ms: pick(65536), decay_ms: pick(65536), sustain: between(0, 100), release_ms: pick(65536),
          })
        }
        break
      }
      case 7:
        doc.colours = { background: [pick(256), pick(256), pick(256)], foreground: [pick(256), pick(256), pick(256)] }
        break
      case 8:
        doc.emotionSim.dist_sq_tie_eps = between(-100000, 100000) / 1000
        doc.emotionSim.tau_ms_valence = between(1, 1000000)
        doc.frameAnim.tick_interval_ms = between(1, 1000)
        doc.frameAnim.breath_eye_amp_px = between(-1000000, 1000000) / 1000
        doc.verbSim.strain_delay_ms = pick(100000)
        break
      default: {
        const row = doc.idleAnim[pick(doc.idleAnim.length)]
        row.gaze_style = pick(4)
        row.bob_amplitude_px = between(-32768, 32767)
        row.gaze_reroll_min_ms = pick(100000)
        row.gaze_reroll_max_ms = pick(100000)
        row.gaze_scan_period_ms = pick(100000)
      }
    }
  }
  return doc
}

describe('the bridge and the firmware agree on what a preset is', () => {
  const skip = !existsSync(REPLAY) && "the firmware's host build is not there (make, in robot/sultana-bot-v4/host)"

  test('every preset this bridge accepts, the firmware loads', { skip }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'sultana-presets-'))
    try {
      let seed = 0x2545f491
      const next = () => {
        seed ^= seed << 13
        seed ^= seed >>> 17
        seed ^= seed << 5
        return (seed >>>= 0)
      }
      const args = []
      for (let i = 0; i < 300; i++) {
        const doc = randomPreset(next)
        const problem = validatePreset(doc)
        assert.equal(problem, null, `the generator made a preset the bridge refuses: ${problem}`)
        const file = join(dir, `${i}.blob`)
        writeFileSync(file, compilePreset(doc, { id: `fp_random_${i}`, version: i }))
        args.push('--check-preset', file)
      }
      // Exits 1, naming each blob it refused and why, if the firmware would not load one.
      try {
        execFileSync(REPLAY, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      } catch (err) {
        const refused = String(err.stdout ?? '').split('\n').filter((line) => line.startsWith('refused'))
        assert.fail(`the firmware refused ${refused.length} of 300 presets the bridge accepted:\n${refused.slice(0, 5).join('\n')}`)
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("the firmware refuses this bridge's blob once it is damaged", { skip }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'sultana-presets-'))
    try {
      const blob = compilePreset(builtin(), { id: 'fp_damaged', version: 1 })
      blob[blob.length - 5] ^= 0x40
      const file = join(dir, 'damaged.blob')
      writeFileSync(file, blob)
      assert.throws(() => execFileSync(REPLAY, ['--check-preset', file], { stdio: 'pipe' }))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
