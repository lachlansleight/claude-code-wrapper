// The LED ring across a verb change, as the site's face engine works it out
// (dashboard/src/face-engine/ledRingBlend.ts). The scenarios and the numbers
// are those of the firmware's own test (testLedDissolve in
// robot/sultana-bot-v4/host/preset-test/preset_test.cpp): change both.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dir = mkdtempSync(join(tmpdir(), 'sultana-led-'))
after(() => rmSync(dir, { recursive: true, force: true }))

let engine

before(async () => {
  const outfile = join(dir, 'engine.mjs')
  await build({
    stdin: {
      contents: `
        export { createLedRingBlend } from './dashboard/src/face-engine/ledRingBlend.ts'
        export { Expression, FieldIndex } from './dashboard/src/face-engine/engineBase.ts'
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

const SPIN = 1
const STILL = 2

/** "spin" takes a one-LED spotlight three times round each second; "still" holds one on LED 2. */
function setup() {
  const { FieldIndex, Expression } = engine
  const set = (field, targetValue) => ({ field, targetValue, strength: 100 })
  const keyframe = (time_ms, overrides) => ({ time_ms, override_count: overrides.length, overrides })
  const tables = {
    [SPIN]: {
      loop_duration_ms: 1000,
      keyframe_count: 2,
      keyframes: [
        keyframe(0, [
          set(FieldIndex.LedSpotBrightness, 1000),
          set(FieldIndex.LedSpotSize, 125),
          set(FieldIndex.LedSpotPos, 0),
        ]),
        keyframe(1000, [set(FieldIndex.LedSpotPos, 3000)]),
      ],
    },
    [STILL]: {
      loop_duration_ms: 0,
      keyframe_count: 1,
      keyframes: [
        keyframe(0, [
          set(FieldIndex.LedSpotBrightness, 1000),
          set(FieldIndex.LedSpotSize, 125),
          set(FieldIndex.LedSpotPos, 250),
        ]),
      ],
    },
  }
  // The emotion under the verbs: every LED at 0.3, no spotlight.
  const emotion = Array.from({ length: FieldIndex.Count }, () => ({ value: 0, strength: 50 }))
  emotion[FieldIndex.LedBrightness] = { value: 300, strength: 50 }
  emotion[FieldIndex.LedSpotSize] = { value: 200, strength: 50 }

  const blend = engine.createLedRingBlend()
  const tick = (verb, nowMs, timeInVerbMs) => blend.tick(verb, nowMs, timeInVerbMs, emotion, v => tables[v])
  /** The spotlight adds `want[i]` to LED i, and every LED is at 0.3. */
  const spotIs = (want, what) => {
    const lights = blend.lights()
    lights.forEach((light, i) => {
      assert.ok(Math.abs(light.add - want[i]) <= 0.002, `${what}: LED ${i} adds ${light.add}, want ${want[i]}`)
      assert.ok(Math.abs(light.scale - 0.3) <= 0.002, `${what}: LED ${i} is at ${light.scale}`)
    })
  }
  return { blend, tick, spotIs, NONE: Expression.Count }
}

test('one verb lights the ring as its timeline says', () => {
  const { blend, tick, spotIs } = setup()
  tick(SPIN, 5000, 0)
  tick(SPIN, 5250, 250)
  spotIs([0, 0, 0, 0, 0, 0, 1, 0], '0.75 turns')
  assert.equal(blend.layerCount(), 1)
})

test('a verb that ends keeps turning its spotlight while it dims', () => {
  const { blend, tick, spotIs, NONE } = setup()
  tick(SPIN, 5250, 250)
  tick(NONE, 5250, 0)
  tick(NONE, 5500, 0)
  // 500 ms into the verb: 1.5 turns, LED 4. Blending the position back to
  // the emotion's 0 would have put it somewhere between LEDs 6 and 0.
  spotIs([0, 0, 0, 0, 0.5, 0, 0, 0], 'half way out')
  assert.equal(blend.layerCount(), 2)
  tick(NONE, 5750, 0)
  spotIs([0, 0, 0, 0, 0, 0, 0, 0], 'after the fade')
  assert.equal(blend.layerCount(), 1)
})

test('between two verbs both spotlights show, and a third joins the fade', () => {
  const { blend, tick, spotIs, NONE } = setup()
  tick(SPIN, 9000, 250)
  tick(STILL, 9000, 0)
  tick(STILL, 9250, 250)
  spotIs([0, 0, 0.5, 0, 0.5, 0, 0, 0], 'half way between two verbs')

  tick(NONE, 9250, 0)
  assert.equal(blend.layerCount(), 3)
  tick(NONE, 9375, 0)
  // The spinning one is 625 ms in: 1.875 turns, LED 7.
  spotIs([0, 0, 0.375, 0, 0, 0, 0, 0.375], 'a quarter of the way into the third')
  tick(NONE, 9750, 0)
  assert.equal(blend.layerCount(), 1)
})

test('verbs changing faster than they fade never dim or brighten the ring', () => {
  const { blend, tick, NONE } = setup()
  for (let i = 0; i < 12; ++i) {
    tick([SPIN, STILL, NONE][i % 3], 9000 + i * 40, i * 40)
    for (const light of blend.lights()) assert.ok(Math.abs(light.scale - 0.3) <= 0.002)
  }
  assert.ok(blend.layerCount() <= 4)
})
