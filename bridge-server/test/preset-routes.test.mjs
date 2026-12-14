// Face presets on a hosted bridge: who may keep them, how versions go, what
// a device is told and what it can fetch. Each test starts its own bridge on
// the file-backed accounts (helpers.mjs): alice and bob, each with devices.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, describe, test } from 'node:test'
import { compilePreset } from '../dist/presets/blob.js'
import { call, startBridge, startHosted, stopAll, Subscriber } from './helpers.mjs'

after(stopAll)

const ALICE = 'alice-user-token'
const BOB = 'bob-user-token'
const ROBOT = 'sdk_alice_robot'
const MAC = 'sdk_alice_mac'

const isNudge = (m) => m.type === 'device.preset_changed'

/** A new preset on alice's account, a copy of the built-in. */
async function makePreset(bridge, name = 'Mine', token = ALICE) {
  const res = await call(bridge, 'POST', '/api/presets', { token, body: { name } })
  assert.equal(res.status, 200)
  return res.data.preset
}

const content = async (bridge, id, token = ALICE) => (await call(bridge, 'GET', `/api/presets/${id}`, { token })).data.content

/** The preset's content with something changed, so that a save is a change. */
async function changed(bridge, id, strain = 1234) {
  const doc = await content(bridge, id)
  doc.verbSim.strain_delay_ms = strain
  return doc
}

const give = (bridge, device, preset) =>
  call(bridge, 'PATCH', `/api/devices/${device}`, { token: ALICE, body: { preset } })

const check = (bridge, key, body = {}) =>
  call(bridge, 'POST', '/api/device/preset/check', { token: key, body: { format: 1, ...body } })

async function download(bridge, key, format = 1) {
  const res = await fetch(`${bridge.http}/api/device/preset/blob?format=${format}`, {
    headers: { Authorization: `Bearer ${key}` },
  })
  return { status: res.status, headers: res.headers, bytes: new Uint8Array(await res.arrayBuffer()) }
}

describe('a local bridge', () => {
  test('keeps no presets', async () => {
    const bridge = await startBridge({ env: { BRIDGE_TOKEN: 'local-token' } })
    for (const [method, path] of [
      ['GET', '/api/presets'],
      ['POST', '/api/presets'],
      ['GET', '/api/presets/builtin'],
      ['POST', '/api/device/preset/check'],
      ['GET', '/api/device/preset/blob?format=1'],
    ]) {
      const res = await call(bridge, method, path, { token: 'local-token', body: method === 'POST' ? {} : undefined })
      assert.equal(res.status, 404, `${method} ${path}`)
      assert.equal(res.data.error, 'not_available_in_local_mode')
    }
  })
})

describe('keeping presets', () => {
  test('a new preset is a copy of the built-in, at version 1', async () => {
    const bridge = await startHosted()
    const builtin = await call(bridge, 'GET', '/api/presets/builtin', { token: ALICE })
    assert.equal(builtin.status, 200)
    assert.equal(builtin.data.preset.id, 'builtin')

    const preset = await makePreset(bridge, '  My   face ')
    assert.match(preset.id, /^fp_[a-z0-9]{10}$/)
    assert.equal(preset.name, 'My face')
    assert.equal(preset.version, 1)
    assert.deepEqual(await content(bridge, preset.id), builtin.data.content)

    const listed = await call(bridge, 'GET', '/api/presets', { token: ALICE })
    assert.deepEqual(listed.data.presets.map((p) => p.id), [preset.id])
    assert.deepEqual(listed.data.presets[0].devices, [])
    assert.deepEqual(listed.data.builtin.devices.sort(), ['dev_a_mac', 'dev_a_robot'])
  })

  test('a preset can start as a copy of another, or from given content', async () => {
    const bridge = await startHosted()
    const first = await makePreset(bridge)
    const doc = await changed(bridge, first.id, 777)
    await call(bridge, 'PUT', `/api/presets/${first.id}`, { token: ALICE, body: { base_version: 1, content: doc } })

    const copy = await call(bridge, 'POST', '/api/presets', { token: ALICE, body: { name: 'Copy', copy_of: first.id } })
    assert.equal(copy.status, 200)
    assert.equal((await content(bridge, copy.data.preset.id)).verbSim.strain_delay_ms, 777)

    doc.verbSim.strain_delay_ms = 888
    const given = await call(bridge, 'POST', '/api/presets', { token: ALICE, body: { name: 'Given', content: doc } })
    assert.equal((await content(bridge, given.data.preset.id)).verbSim.strain_delay_ms, 888)

    const missing = await call(bridge, 'POST', '/api/presets', { token: ALICE, body: { copy_of: 'fp_nowhere000' } })
    assert.equal(missing.status, 404)
  })

  test('a save that changes something is the next version; one that changes nothing is not', async () => {
    const bridge = await startHosted()
    const preset = await makePreset(bridge)
    const same = await content(bridge, preset.id)

    const unchanged = await call(bridge, 'PUT', `/api/presets/${preset.id}`, { token: ALICE, body: { base_version: 1, content: same } })
    assert.equal(unchanged.status, 200)
    assert.equal(unchanged.data.changed, false)
    assert.equal(unchanged.data.preset.version, 1)

    const saved = await call(bridge, 'PUT', `/api/presets/${preset.id}`, {
      token: ALICE,
      body: { base_version: 1, content: await changed(bridge, preset.id) },
    })
    assert.equal(saved.status, 200)
    assert.equal(saved.data.changed, true)
    assert.equal(saved.data.preset.version, 2)
    assert.equal((await content(bridge, preset.id)).verbSim.strain_delay_ms, 1234)
  })

  test('a save from a version that is no longer current is refused', async () => {
    const bridge = await startHosted()
    const preset = await makePreset(bridge)
    const mine = await changed(bridge, preset.id, 1111)
    const theirs = await changed(bridge, preset.id, 2222)
    assert.equal((await call(bridge, 'PUT', `/api/presets/${preset.id}`, { token: ALICE, body: { base_version: 1, content: theirs } })).status, 200)

    const late = await call(bridge, 'PUT', `/api/presets/${preset.id}`, { token: ALICE, body: { base_version: 1, content: mine } })
    assert.equal(late.status, 409)
    assert.equal(late.data.error, 'stale')
    assert.equal(late.data.preset.version, 2)
    assert.equal((await content(bridge, preset.id)).verbSim.strain_delay_ms, 2222)
  })

  test('what is not a preset is refused, with the reason', async () => {
    const bridge = await startHosted()
    const preset = await makePreset(bridge)
    const doc = await content(bridge, preset.id)
    doc.restingEmotion = 'nowhere'
    const res = await call(bridge, 'PUT', `/api/presets/${preset.id}`, { token: ALICE, body: { base_version: 1, content: doc } })
    assert.equal(res.status, 400)
    assert.equal(res.data.error, 'invalid_preset')
    assert.match(res.data.reason, /restingEmotion/)
    assert.equal((await call(bridge, 'GET', `/api/presets/${preset.id}`, { token: ALICE })).data.preset.version, 1)

    const made = await call(bridge, 'POST', '/api/presets', { token: ALICE, body: { content: { not: 'a preset' } } })
    assert.equal(made.status, 400)
    assert.equal((await call(bridge, 'PUT', `/api/presets/${preset.id}`, { token: ALICE, body: { content: doc } })).status, 400)
  })

  test('every version is kept, and an old one can be made the newest', async () => {
    const bridge = await startHosted()
    const preset = await makePreset(bridge)
    for (const [base, strain] of [[1, 100], [2, 200], [3, 300]]) {
      const res = await call(bridge, 'PUT', `/api/presets/${preset.id}`, {
        token: ALICE,
        body: { base_version: base, content: await changed(bridge, preset.id, strain) },
      })
      assert.equal(res.data.preset.version, base + 1)
    }
    const versions = await call(bridge, 'GET', `/api/presets/${preset.id}/versions`, { token: ALICE })
    assert.deepEqual(versions.data.versions.map((v) => v.version), [1, 2, 3, 4])

    const second = await call(bridge, 'GET', `/api/presets/${preset.id}/versions/2`, { token: ALICE })
    assert.equal(second.data.content.verbSim.strain_delay_ms, 100)
    assert.equal((await call(bridge, 'GET', `/api/presets/${preset.id}/versions/9`, { token: ALICE })).status, 404)

    // Versions only go up: restoring 2 saves its content as 5.
    const restored = await call(bridge, 'POST', `/api/presets/${preset.id}/restore`, { token: ALICE, body: { version: 2 } })
    assert.equal(restored.status, 200)
    assert.equal(restored.data.preset.version, 5)
    assert.equal((await content(bridge, preset.id)).verbSim.strain_delay_ms, 100)
    // Restoring what is already current changes nothing.
    const again = await call(bridge, 'POST', `/api/presets/${preset.id}/restore`, { token: ALICE, body: { version: 5 } })
    assert.equal(again.data.changed, false)
    assert.equal(again.data.preset.version, 5)
  })

  test('a preset can be renamed and deleted', async () => {
    const bridge = await startHosted()
    const preset = await makePreset(bridge)
    const renamed = await call(bridge, 'PATCH', `/api/presets/${preset.id}`, { token: ALICE, body: { name: 'Other' } })
    assert.equal(renamed.data.preset.name, 'Other')
    assert.equal(renamed.data.preset.version, 1)

    assert.equal((await call(bridge, 'DELETE', `/api/presets/${preset.id}`, { token: ALICE })).status, 200)
    assert.equal((await call(bridge, 'GET', `/api/presets/${preset.id}`, { token: ALICE })).status, 404)
    assert.equal((await call(bridge, 'DELETE', `/api/presets/${preset.id}`, { token: ALICE })).status, 404)
    assert.deepEqual((await call(bridge, 'GET', '/api/presets', { token: ALICE })).data.presets, [])
  })

  test('an account keeps at most twenty', async () => {
    const bridge = await startHosted()
    for (let i = 0; i < 20; i++) await makePreset(bridge, `Preset ${i}`)
    const res = await call(bridge, 'POST', '/api/presets', { token: ALICE, body: { name: 'One too many' } })
    assert.equal(res.status, 409)
    assert.equal(res.data.error, 'too_many_presets')
  })

  test('a preset over the size limit is refused', async () => {
    const bridge = await startHosted()
    const preset = await makePreset(bridge)
    const doc = await content(bridge, preset.id)
    doc.padding = 'x'.repeat(600_000)
    const res = await call(bridge, 'PUT', `/api/presets/${preset.id}`, { token: ALICE, body: { base_version: 1, content: doc } })
    assert.equal(res.status, 413)
  })

  test('presets survive a restart', async () => {
    const bridge = await startHosted()
    const preset = await makePreset(bridge)
    await call(bridge, 'PUT', `/api/presets/${preset.id}`, { token: ALICE, body: { base_version: 1, content: await changed(bridge, preset.id) } })
    await give(bridge, 'dev_a_robot', preset.id)
    await bridge.stop()

    const again = await startBridge({ args: ['--mode', 'hosted', '--auth', 'file', '--accounts-file', bridge.accountsFile] })
    const got = await call(again, 'GET', `/api/presets/${preset.id}`, { token: ALICE })
    assert.equal(got.data.preset.version, 2)
    assert.equal(got.data.content.verbSim.strain_delay_ms, 1234)
    assert.equal((await check(again, ROBOT)).data.preset.id, preset.id)
    // The file holds the content of both versions.
    const file = JSON.parse(readFileSync(bridge.accountsFile, 'utf8'))
    assert.equal(file.accounts.alice.presets[0].versions.length, 2)
  })
})

describe('whose presets they are', () => {
  test("one account cannot see, change or use another's", async () => {
    const bridge = await startHosted()
    const preset = await makePreset(bridge)
    const doc = await changed(bridge, preset.id)

    assert.deepEqual((await call(bridge, 'GET', '/api/presets', { token: BOB })).data.presets, [])
    for (const [method, path, body] of [
      ['GET', `/api/presets/${preset.id}`],
      ['GET', `/api/presets/${preset.id}/versions`],
      ['GET', `/api/presets/${preset.id}/versions/1`],
      ['PUT', `/api/presets/${preset.id}`, { base_version: 1, content: doc }],
      ['PATCH', `/api/presets/${preset.id}`, { name: 'Taken' }],
      ['POST', `/api/presets/${preset.id}/restore`, { version: 1 }],
      ['DELETE', `/api/presets/${preset.id}`],
      ['POST', '/api/presets', { copy_of: preset.id }],
    ]) {
      const res = await call(bridge, method, path, { token: BOB, body })
      assert.equal(res.status, 404, `${method} ${path}`)
    }
    // Nor give it to a device of their own.
    const given = await call(bridge, 'PATCH', '/api/devices/dev_b', { token: BOB, body: { preset: preset.id } })
    assert.equal(given.status, 404)
    assert.equal(given.data.error, 'preset_not_found')

    const still = await call(bridge, 'GET', `/api/presets/${preset.id}`, { token: ALICE })
    assert.equal(still.data.preset.name, 'Mine')
    assert.equal(still.data.preset.version, 1)
  })

  test('a device key cannot keep presets, and a person is not a device', async () => {
    const bridge = await startHosted()
    const preset = await makePreset(bridge)
    for (const [method, path, body] of [
      ['GET', '/api/presets'],
      ['GET', '/api/presets/builtin'],
      ['POST', '/api/presets', { name: 'From a device' }],
      ['GET', `/api/presets/${preset.id}`],
      ['PUT', `/api/presets/${preset.id}`, { base_version: 1, content: await changed(bridge, preset.id) }],
      ['DELETE', `/api/presets/${preset.id}`],
    ]) {
      const res = await call(bridge, method, path, { token: ROBOT, body })
      assert.equal(res.status, 403, `${method} ${path}`)
    }
    assert.equal((await check(bridge, ALICE)).status, 403)
    assert.equal((await download(bridge, ALICE)).status, 403)
    assert.equal((await call(bridge, 'GET', '/api/presets')).status, 401)
    assert.equal((await call(bridge, 'POST', '/api/device/preset/check', { body: { format: 1 } })).status, 401)
  })
})

describe('what a device runs', () => {
  test('a device runs the built-in until it is given a preset', async () => {
    const bridge = await startHosted()
    const first = await check(bridge, ROBOT)
    assert.equal(first.status, 200)
    assert.equal(first.data.preset, null)
    const none = await download(bridge, ROBOT)
    assert.equal(none.status, 404)

    const preset = await makePreset(bridge)
    const given = await give(bridge, 'dev_a_robot', preset.id)
    assert.equal(given.status, 200)
    assert.equal(given.data.device.preset, preset.id)
    assert.equal(given.data.device.name, 'Robot', 'giving a preset does not rename the device')

    const want = (await check(bridge, ROBOT)).data.preset
    assert.equal(want.id, preset.id)
    assert.equal(want.name, 'Mine')
    assert.equal(want.version, 1)
    assert.equal(want.format, 1)

    // Its other device was given nothing.
    assert.equal((await check(bridge, MAC)).data.preset, null)
    const listed = await call(bridge, 'GET', '/api/presets', { token: ALICE })
    assert.deepEqual(listed.data.presets[0].devices, ['dev_a_robot'])
    assert.deepEqual(listed.data.builtin.devices, ['dev_a_mac'])
  })

  test('what it downloads is the preset, compiled, as the check described it', async () => {
    const bridge = await startHosted()
    const preset = await makePreset(bridge)
    await call(bridge, 'PUT', `/api/presets/${preset.id}`, { token: ALICE, body: { base_version: 1, content: await changed(bridge, preset.id) } })
    await give(bridge, 'dev_a_robot', preset.id)

    const want = (await check(bridge, ROBOT)).data.preset
    const got = await download(bridge, ROBOT)
    assert.equal(got.status, 200)
    assert.equal(got.headers.get('x-preset-id'), preset.id)
    assert.equal(got.headers.get('x-preset-version'), '2')
    assert.equal(got.bytes.length, want.size)
    assert.equal(new DataView(got.bytes.buffer).getUint32(12, true), want.crc32)
    const expected = compilePreset(await content(bridge, preset.id), { id: preset.id, version: 2 })
    assert.equal(Buffer.compare(Buffer.from(got.bytes), Buffer.from(expected)), 0)
  })

  test('a format this bridge does not write is refused, but only for a preset', async () => {
    const bridge = await startHosted()
    // On the built-in there is nothing to compile, so any format will do.
    assert.equal((await check(bridge, ROBOT, { format: 99 })).data.preset, null)
    const preset = await makePreset(bridge)
    await give(bridge, 'dev_a_robot', preset.id)
    const res = await check(bridge, ROBOT, { format: 99 })
    assert.equal(res.status, 409)
    assert.equal(res.data.error, 'format_not_supported')
    assert.equal((await download(bridge, ROBOT, 99)).status, 409)
    assert.equal((await call(bridge, 'POST', '/api/device/preset/check', { token: ROBOT, body: {} })).status, 400)
  })

  test('it can be given the built-in again, and a preset that does not exist is refused', async () => {
    const bridge = await startHosted()
    const preset = await makePreset(bridge)
    await give(bridge, 'dev_a_robot', preset.id)
    assert.equal((await give(bridge, 'dev_a_robot', 'fp_nowhere000')).status, 404)
    assert.equal((await check(bridge, ROBOT)).data.preset.id, preset.id)

    const back = await give(bridge, 'dev_a_robot', 'builtin')
    assert.equal(back.status, 200)
    assert.equal(back.data.device.preset, undefined)
    assert.equal((await check(bridge, ROBOT)).data.preset, null)

    await give(bridge, 'dev_a_robot', preset.id)
    assert.equal((await give(bridge, 'dev_a_robot', null)).data.device.preset, undefined)
  })

  test('deleting a preset sends its devices back to the built-in', async () => {
    const bridge = await startHosted()
    const preset = await makePreset(bridge)
    await give(bridge, 'dev_a_robot', preset.id)
    const deleted = await call(bridge, 'DELETE', `/api/presets/${preset.id}`, { token: ALICE })
    assert.deepEqual(deleted.data.devices, ['dev_a_robot'])
    assert.equal((await check(bridge, ROBOT)).data.preset, null)
    const devices = (await call(bridge, 'GET', '/api/devices', { token: ALICE })).data.devices
    assert.equal(devices.find((d) => d.id === 'dev_a_robot').preset, undefined)
  })

  test("what a device says it runs, and what it refused, are kept on its record", async () => {
    const bridge = await startHosted()
    const preset = await makePreset(bridge)
    await give(bridge, 'dev_a_robot', preset.id)
    const robot = async () =>
      (await call(bridge, 'GET', '/api/devices', { token: ALICE })).data.devices.find((d) => d.id === 'dev_a_robot')

    await check(bridge, ROBOT, { running: { id: 'builtin', version: 0 } })
    assert.deepEqual({ ...(await robot()).preset_running, at: 0 }, { id: 'builtin', version: 0, at: 0 })

    // It tried the preset and went back to what it had.
    await check(bridge, ROBOT, {
      running: { id: 'builtin', version: 0 },
      failed: { id: preset.id, version: 1, reason: 'the blob fails its checksum' },
    })
    let record = await robot()
    assert.equal(record.preset_error.id, preset.id)
    assert.equal(record.preset_error.reason, 'the blob fails its checksum')
    assert.equal(record.preset_running.id, 'builtin')

    // Running what it was given, with nothing refused, clears it.
    await check(bridge, ROBOT, { running: { id: preset.id, version: 1 } })
    record = await robot()
    assert.equal(record.preset_error, undefined)
    assert.deepEqual({ ...record.preset_running, at: 0 }, { id: preset.id, version: 1, at: 0 })

    // A refusal is about the preset the device is given. One it reports
    // after being given another, or the built-in, is old news.
    await check(bridge, ROBOT, { running: { id: 'builtin', version: 0 }, failed: { id: preset.id, version: 1, reason: 'set aside' } })
    assert.equal((await robot()).preset_error.reason, 'set aside')
    assert.equal((await give(bridge, 'dev_a_robot', null)).data.device.preset_error, undefined, 'a new choice starts clean')
    await check(bridge, ROBOT, { running: { id: 'builtin', version: 0 }, failed: { id: preset.id, version: 1, reason: 'set aside' } })
    assert.equal((await robot()).preset_error, undefined, 'a refusal of a preset it no longer has is not kept')
    await give(bridge, 'dev_a_robot', preset.id)
    await check(bridge, ROBOT, { running: { id: preset.id, version: 1 } })

    // What is not a preset reference is ignored, not stored.
    await check(bridge, ROBOT, { running: { id: 'Not An ID', version: 'x' } })
    assert.equal((await robot()).preset_running.id, preset.id)
  })
})

describe('telling devices', () => {
  test('a device is told when it is given a preset, when that preset is saved, and when it is deleted', async () => {
    const bridge = await startHosted()
    const robot = new Subscriber(bridge, { token: ROBOT, query: { bus: 'bus_a1' } })
    const mac = new Subscriber(bridge, { token: MAC, query: { bus: 'bus_a1' } })
    const stranger = new Subscriber(bridge, { token: 'sdk_bob', query: { bus: 'bus_b1' } })
    await Promise.all([robot.ready(), mac.ready(), stranger.ready()])
    const preset = await makePreset(bridge)
    const nudges = () => robot.messages.filter(isNudge).length

    await give(bridge, 'dev_a_robot', preset.id)
    await robot.waitFor(isNudge)
    assert.equal(nudges(), 1)

    // A save that changes nothing tells no one.
    await call(bridge, 'PUT', `/api/presets/${preset.id}`, { token: ALICE, body: { base_version: 1, content: await content(bridge, preset.id) } })
    assert.ok(await robot.sawNone((m) => isNudge(m) && nudges() > 1))

    const saved = await call(bridge, 'PUT', `/api/presets/${preset.id}`, {
      token: ALICE,
      body: { base_version: 1, content: await changed(bridge, preset.id) },
    })
    assert.deepEqual(saved.data.devices, ['dev_a_robot'])
    for (let tries = 0; nudges() < 2 && tries < 100; tries++) await new Promise((r) => setTimeout(r, 10))
    assert.equal(nudges(), 2)

    await call(bridge, 'POST', `/api/presets/${preset.id}/restore`, { token: ALICE, body: { version: 1 } })
    for (let tries = 0; nudges() < 3 && tries < 100; tries++) await new Promise((r) => setTimeout(r, 10))
    assert.equal(nudges(), 3)

    await call(bridge, 'DELETE', `/api/presets/${preset.id}`, { token: ALICE })
    for (let tries = 0; nudges() < 4 && tries < 100; tries++) await new Promise((r) => setTimeout(r, 10))
    assert.equal(nudges(), 4)

    // Devices that were not given it heard nothing, in this account or another.
    assert.ok(await mac.sawNone(isNudge))
    assert.ok(await stranger.sawNone(isNudge))
    robot.close()
    mac.close()
    stranger.close()
  })

  test('renaming a device does not disturb its preset, and tells it nothing', async () => {
    const bridge = await startHosted()
    const robot = new Subscriber(bridge, { token: ROBOT, query: { bus: 'bus_a1' } })
    await robot.ready()
    const preset = await makePreset(bridge)
    await give(bridge, 'dev_a_robot', preset.id)
    await robot.waitFor(isNudge)
    const before = robot.messages.filter(isNudge).length

    const renamed = await call(bridge, 'PATCH', '/api/devices/dev_a_robot', { token: ALICE, body: { name: 'Desk robot' } })
    assert.equal(renamed.data.device.name, 'Desk robot')
    assert.equal(renamed.data.device.preset, preset.id)
    assert.ok(await robot.sawNone((m) => isNudge(m) && robot.messages.filter(isNudge).length > before))
    robot.close()
  })
})
