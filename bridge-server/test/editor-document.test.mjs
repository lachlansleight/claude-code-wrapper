// The Face Editor's side of a preset: what the site turns a stored document
// into, lets a person change, and hands back to be saved. The editor is
// TypeScript in dashboard/src, so this bundles the parts that hold the rules
// (no pages, no drawing) and runs them here against the bridge's validator,
// its compiler and, where the firmware's host build is there, its loader.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { compilePreset } from '../dist/presets/blob.js'
import { firmwareKeyframes } from '../dist/presets/document.js'
import { validatePreset } from '../dist/presets/validate.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPLAY = join(
  root,
  '../robot/sultana-bot-v4/host/build',
  process.platform === 'win32' ? 'sultana-replay.exe' : 'sultana-replay',
)
const builtin = () => JSON.parse(readFileSync(join(root, 'presets/builtin.json'), 'utf8'))

const dir = mkdtempSync(join(tmpdir(), 'sultana-editor-'))
after(() => rmSync(dir, { recursive: true, force: true }))

/** The editor's own code, bundled. */
let editor

before(async () => {
  const outfile = join(dir, 'editor.mjs')
  await build({
    stdin: {
      contents: `
        export { faceConfigFromSnapshot, faceConfigToSnapshot } from './dashboard/src/preset-document/snapshot.ts'
        export { prepareFaceConfigForSave } from './dashboard/src/preset-document/prepareForSave.ts'
        export { validateFaceConfigState } from './dashboard/src/preset-document/validate.ts'
        export {
          addEmotion, removeEmotion, renameEmotion, addVerb, removeVerb, renameVerb,
        } from './dashboard/src/face-engine/faceConfigMutations.ts'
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
  editor = await import(pathToFileURL(outfile).href)
})

/** A document as the editor would save it, from the state it holds. */
function saved(state) {
  assert.equal(editor.validateFaceConfigState(state), null, 'the editor itself finds nothing wrong')
  return editor.faceConfigToSnapshot(editor.prepareFaceConfigForSave(state))
}

/** A change the editor makes: it gives back the new state, or says why not. */
function changed(result) {
  assert.ok(!('error' in result), result.error)
  return result.config
}

/** The bridge takes the document, compiles it, and the firmware (if built here) would load the blob. */
function accepted(document, what) {
  assert.equal(validatePreset(document), null, `${what}: the bridge takes it`)
  const blob = compilePreset(document, { id: 'fp_editor_test', version: 1 })
  if (existsSync(REPLAY)) {
    const file = join(dir, 'check.blob')
    writeFileSync(file, blob)
    execFileSync(REPLAY, ['--check-preset', file], { stdio: 'pipe' })
  }
}

describe("the Face Editor's documents", () => {
  test('opening the built-in and saving it changes nothing', () => {
    const document = saved(editor.faceConfigFromSnapshot(builtin()))
    assert.deepEqual(document, builtin())
  })

  test('a preset saved before schema 8 opens playing as it did, and is saved at schema 8', () => {
    // A verb with a field keyed at 0 and 600 and another at 0 and 1200: at
    // schema 7 the second stayed put until 600.
    const old = builtin()
    old.schemaVersion = 7
    const timeline = old.verbTimelines.find((t) => t.keyframes.length === 1 && t.keyframes[0].overrides.length >= 2)
    const [a, b] = timeline.keyframes[0].overrides
    const other = (o) => ({ ...o, strength: o.strength === 100 ? 50 : 100 })
    timeline.keyframes.push(
      { time_ms: 600, override_count: 1, overrides: [other(a)] },
      { time_ms: 1200, override_count: 1, overrides: [other(b)] },
    )
    timeline.keyframe_count = 3
    timeline.loop_duration_ms = Math.max(timeline.loop_duration_ms, 1800)
    assert.equal(validatePreset(old), null)

    const document = saved(editor.faceConfigFromSnapshot(old))
    assert.equal(document.schemaVersion, 8)
    accepted(document, 'a schema 7 preset, opened and saved')
    const opened = document.verbTimelines.find((t) => t.verb === timeline.verb)
    assert.deepEqual(opened.keyframes[1].overrides, [other(a), { ...b }], 'the hold is now a key')
    // What the firmware is given has every field where it was at each keyframe.
    const held = (keyframes) => {
      const fields = new Map()
      return keyframes.map((k) => {
        for (const o of k.overrides) fields.set(o.field, o.strength > 0 ? `${o.targetValue}/${o.strength}` : 'off')
        return [k.time_ms, [...fields].sort((x, y) => x[0] - y[0])]
      })
    }
    assert.deepEqual(held(firmwareKeyframes(document, opened)), held(firmwareKeyframes(old, timeline)))
    // Opening it again changes nothing more.
    assert.deepEqual(saved(editor.faceConfigFromSnapshot(document)), document)
  })

  test('renaming an emotion keeps the preset whole', () => {
    const state = editor.faceConfigFromSnapshot(builtin())
    const index = state.emotionNames.indexOf('happy')
    const next = changed(editor.renameEmotion(state, index, 'cheery'))
    assert.equal(next.emotionNames[index], 'cheery')
    assert.ok(next.expressions.includes('Cheery') && !next.expressions.includes('Happy'))
    accepted(saved(next), 'an emotion renamed')
  })

  test('the resting emotion can be renamed, and stays the resting one', () => {
    const state = editor.faceConfigFromSnapshot(builtin())
    const index = state.emotionNames.indexOf(state.restingEmotion)
    const next = changed(editor.renameEmotion(state, index, 'calm'))
    assert.equal(next.restingEmotion, 'calm')
    accepted(saved(next), 'the resting emotion renamed')
    assert.ok('error' in editor.removeEmotion(next, index), 'but it cannot be removed')
  })

  test('renaming a verb takes its triggers with it', () => {
    const state = editor.faceConfigFromSnapshot(builtin())
    const row = state.expressions.indexOf('VerbThinking')
    const next = changed(editor.renameVerb(state, row, 'pondering'))
    assert.equal(next.expressions[row], 'VerbPondering')
    assert.equal(next.triggers.thinking, 'VerbPondering')
    accepted(saved(next), 'a verb renamed')
    assert.ok('error' in editor.renameVerb(state, row, 'reading'), 'not to a name another verb has')
    assert.ok('error' in editor.renameVerb(state, row, 'happy'), 'nor to an emotion\'s')
    assert.ok('error' in editor.renameVerb(state, row, 'Not A Name'), 'nor to something that is not a name')
  })

  test('any verb can be removed, and its trigger then plays nothing', () => {
    let state = editor.faceConfigFromSnapshot(builtin())
    for (const [verb, trigger] of [
      ['VerbCelebrating', 'celebrating'],
      ['VerbThinking', 'thinking'],
      ['VerbSleeping', 'asleep'],
    ]) {
      state = changed(editor.removeVerb(state, state.expressions.indexOf(verb)))
      assert.equal(state.triggers[trigger], null)
      assert.ok(!state.expressions.includes(verb))
      accepted(saved(state), `${verb} removed`)
    }
  })

  test('emotions and verbs can be added and taken away', () => {
    let state = editor.faceConfigFromSnapshot(builtin())
    state = changed(editor.addEmotion(state, 'wistful', -0.2, 0.3))
    state = changed(editor.addVerb(state, 'debugging'))
    assert.ok(state.expressions.includes('Wistful') && state.expressions.includes('VerbDebugging'))
    accepted(saved(state), 'an emotion and a verb added')
    state = changed(editor.removeEmotion(state, state.emotionNames.indexOf('wistful')))
    state = changed(editor.removeVerb(state, state.expressions.indexOf('VerbDebugging')))
    assert.deepEqual(saved(state), builtin(), 'and taking them away again leaves the built-in')
  })

  test('what the other pages change is part of the document', () => {
    const state = editor.faceConfigFromSnapshot(builtin())
    state.colours = { background: [58, 20, 102], foreground: [250, 240, 200] }
    state.triggers = { ...state.triggers, celebrating: null, attention: 'VerbThinking' }
    state.verbSim = { ...state.verbSim, strain_delay_ms: 8000 }
    state.emotionSim = { ...state.emotionSim, baseline_activation: 0.4 }
    state.restingEmotion = 'happy'
    state.emotionBreathes = state.emotionBreathes.map((_, i) => i % 2 === 0)
    const document = saved(state)
    assert.deepEqual(document.colours.background, [58, 20, 102])
    assert.equal(document.triggers.celebrating, null)
    assert.equal(document.restingEmotion, 'happy')
    accepted(document, 'colours, triggers and tuning changed')
  })
})
