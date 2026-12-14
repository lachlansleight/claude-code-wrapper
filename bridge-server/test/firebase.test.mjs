// The hosted bridge's Firebase-backed accounts, against the Firebase
// emulators. Skipped unless they are running:
//
//   npm run test:firebase
//
// (which starts the Auth and Firestore emulators around this file; needs the
// `firebase` CLI and a Java runtime). Nothing here touches a real project.

import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { after, describe, test } from 'node:test'
import { call, isEvent, sleep, startBridge, stopAll, Subscriber, turnStarted } from './helpers.mjs'

const emulators = Boolean(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST)
const PROJECT = process.env.GCLOUD_PROJECT ?? 'demo-sultana'

after(stopAll)

/** JSON as the host hands it over: quotation marks escaped. */
const escaped = (value) => JSON.stringify(value).replace(/"/g, '\\"')

function startFirebaseBridge(env = {}) {
  return startBridge({
    args: ['--mode', 'hosted', '--auth', 'firebase'],
    env: {
      FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST,
      FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST,
      FIREBASE_PROJECT_ID: PROJECT,
      FIREBASE_WEB_CONFIG: escaped({ apiKey: 'fake', projectId: PROJECT }),
      ...env,
    },
  })
}

/** A service account key nobody issued, set the way the host holds one. */
function madeUpServiceAccount() {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  })
  const key = {
    type: 'service_account',
    project_id: PROJECT,
    private_key: privateKey,
    client_email: `bridge@${PROJECT}.iam.gserviceaccount.com`,
  }
  // One line, the key's line breaks as \\\\n, quotation marks as they are.
  return Buffer.from(JSON.stringify(key).replaceAll('\\n', '\\\\n')).toString('base64')
}

/** A new person in the Auth emulator, and the ID token the dashboard would send. */
async function signUp(name) {
  const email = `${name}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`
  const res = await fetch(
    `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'correct horse battery', returnSecureToken: true }),
    },
  )
  const body = await res.json()
  assert.ok(body.idToken, `sign-up failed: ${JSON.stringify(body)}`)
  return body.idToken
}

describe('hosted mode with Firebase', { skip: emulators ? false : 'the Firebase emulators are not running' }, () => {
  test('signs a person in, and keeps their buses, devices and keys in Firestore', async () => {
    const bridge = await startFirebaseBridge()
    const config = await call(bridge, 'GET', '/api/config')
    assert.equal(config.data.auth, 'firebase')
    assert.equal(config.data.firebase.projectId, PROJECT)

    assert.equal((await call(bridge, 'GET', '/api/buses', { token: 'not-a-token' })).status, 401)
    const alice = await signUp('alice')

    // A first visit makes the account, with a bus to start on.
    const first = await call(bridge, 'GET', '/api/buses', { token: alice })
    assert.equal(first.status, 200)
    assert.deepEqual(
      first.data.buses.map((b) => b.name),
      ['Main'],
    )
    const again = await call(bridge, 'GET', '/api/buses', { token: alice })
    assert.equal(again.data.buses.length, 1, 'the starting bus is made once')
    const main = first.data.buses[0].id

    const made = await call(bridge, 'POST', '/api/buses', { token: alice, body: { name: 'Cursor' } })
    const cursor = made.data.bus.id
    const renamed = await call(bridge, 'PATCH', `/api/buses/${cursor}`, { token: alice, body: { name: 'Cursor 2' } })
    assert.equal(renamed.data.bus.name, 'Cursor 2')

    const device = await call(bridge, 'POST', '/api/devices', { token: alice, body: { name: 'Devbox', kind: 'agent' } })
    assert.equal(device.status, 200)
    const key = device.data.key

    // The key works, on any of the account's buses.
    const me = await call(bridge, 'GET', '/api/me', { token: key })
    assert.deepEqual([me.data.kind, me.data.device.name], ['device', 'Devbox'])
    const robot = new Subscriber(bridge, { token: key, query: { bus: main } })
    assert.equal((await robot.ready()).bus, main)
    assert.equal(
      (await call(bridge, 'POST', `/hooksRaw/claude?bus=${main}`, { token: key, body: turnStarted('s1') })).status,
      204,
    )
    const event = await robot.waitFor(isEvent('turn.started', 's1'))
    assert.equal(event.device_id, device.data.device.id)
    assert.equal(
      (await call(bridge, 'POST', `/hooksRaw/claude?bus=${cursor}`, { token: key, body: turnStarted('s2') })).status,
      204,
    )
    assert.ok(await robot.sawNone(isEvent('turn.started', 's2')))

    // The devices list knows it is online, and where.
    const devices = await call(bridge, 'GET', '/api/devices', { token: alice })
    const row = devices.data.devices.find((d) => d.id === device.data.device.id)
    assert.deepEqual([row.online, row.bus, row.kind], [true, main, 'agent'])

    // A second bridge process reads the same records: nothing lives only in memory.
    const second = await startFirebaseBridge()
    const seen = await call(second, 'GET', '/api/buses', { token: key })
    assert.deepEqual(seen.data.buses.map((b) => b.name).sort(), ['Cursor 2', 'Main'])

    // Deleting a bus, and removing the device.
    assert.equal((await call(bridge, 'DELETE', `/api/buses/${cursor}`, { token: alice })).status, 200)
    assert.equal(
      (await call(bridge, 'POST', `/hooksRaw/claude?bus=${cursor}`, { token: key, body: turnStarted('s3') })).status,
      404,
    )
    assert.equal((await call(bridge, 'DELETE', `/api/devices/${device.data.device.id}`, { token: alice })).status, 200)
    for (let i = 0; i < 100 && robot.closed === null; i++) await sleep(10)
    assert.equal(robot.closed, 4001)
    assert.equal((await call(bridge, 'GET', '/api/buses', { token: key })).status, 401)
  })

  test('takes its service account key as base64 of one line of JSON', async () => {
    const bridge = await startFirebaseBridge({ FIREBASE_SERVICE_ACCOUNT: madeUpServiceAccount() })
    const alice = await signUp('alice')
    const buses = await call(bridge, 'GET', '/api/buses', { token: alice })
    assert.equal(buses.status, 200, bridge.log())
    assert.equal(buses.data.buses.length, 1)

    await assert.rejects(
      startFirebaseBridge({ FIREBASE_SERVICE_ACCOUNT: Buffer.from('not a key').toString('base64') }),
      /FIREBASE_SERVICE_ACCOUNT is not base64 of the service account key's JSON/,
    )
  })

  test('keeps two people apart', async () => {
    const bridge = await startFirebaseBridge()
    const alice = await signUp('alice')
    const bob = await signUp('bob')
    const aliceBus = (await call(bridge, 'GET', '/api/buses', { token: alice })).data.buses[0].id
    const bobBus = (await call(bridge, 'GET', '/api/buses', { token: bob })).data.buses[0].id
    assert.notEqual(aliceBus, bobBus)

    const bobKey = (await call(bridge, 'POST', '/api/devices', { token: bob, body: { name: 'Bob', kind: 'agent' } }))
      .data.key
    const aliceDevice = await call(bridge, 'POST', '/api/devices', { token: alice, body: { name: 'A', kind: 'agent' } })

    assert.equal((await call(bridge, 'GET', `/api/sessions?bus=${aliceBus}`, { token: bobKey })).status, 404)
    assert.equal((await call(bridge, 'GET', `/api/sessions?bus=${aliceBus}`, { token: bob })).status, 404)
    assert.equal((await call(bridge, 'DELETE', `/api/buses/${aliceBus}`, { token: bob })).status, 404)
    assert.equal(
      (await call(bridge, 'DELETE', `/api/devices/${aliceDevice.data.device.id}`, { token: bob })).status,
      404,
    )
    const bobsDevices = await call(bridge, 'GET', '/api/devices', { token: bob })
    assert.deepEqual(
      bobsDevices.data.devices.map((d) => d.name),
      ['Bob'],
    )
    const intruder = new Subscriber(bridge, { token: bobKey, query: { bus: aliceBus } })
    assert.equal((await intruder.ready()).bus, null)
  })

  test('keeps face presets in Firestore: versions, who they belong to, and what a device is given', async () => {
    const bridge = await startFirebaseBridge()
    const alice = await signUp('alice')
    const bob = await signUp('bob')
    await call(bridge, 'GET', '/api/buses', { token: alice })
    await call(bridge, 'GET', '/api/buses', { token: bob })

    const made = await call(bridge, 'POST', '/api/presets', { token: alice, body: { name: 'Mine' } })
    assert.equal(made.status, 200)
    const id = made.data.preset.id
    assert.equal(made.data.preset.version, 1)
    const content = async () => (await call(bridge, 'GET', `/api/presets/${id}`, { token: alice })).data.content
    const builtin = (await call(bridge, 'GET', '/api/presets/builtin', { token: alice })).data.content
    // A preset holds lists of lists, which Firestore cannot store as they
    // are: it has to come back exactly as it went in.
    assert.deepEqual(await content(), builtin)

    const changed = async (strain) => {
      const doc = await content()
      doc.verbSim.strain_delay_ms = strain
      return doc
    }
    const save = (base, doc) => call(bridge, 'PUT', `/api/presets/${id}`, { token: alice, body: { base_version: base, content: doc } })
    assert.equal((await save(1, await content())).data.changed, false)
    assert.equal((await save(1, await changed(111))).data.preset.version, 2)
    const stale = await save(1, await changed(222))
    assert.equal(stale.status, 409)
    assert.equal(stale.data.preset.version, 2)
    assert.equal((await save(2, await changed(333))).data.preset.version, 3)

    const versions = await call(bridge, 'GET', `/api/presets/${id}/versions`, { token: alice })
    assert.deepEqual(versions.data.versions.map((v) => v.version), [1, 2, 3])
    assert.equal((await call(bridge, 'GET', `/api/presets/${id}/versions/2`, { token: alice })).data.content.verbSim.strain_delay_ms, 111)
    const restored = await call(bridge, 'POST', `/api/presets/${id}/restore`, { token: alice, body: { version: 2 } })
    assert.equal(restored.data.preset.version, 4)
    assert.equal((await content()).verbSim.strain_delay_ms, 111)
    assert.equal((await call(bridge, 'PATCH', `/api/presets/${id}`, { token: alice, body: { name: 'Renamed' } })).data.preset.name, 'Renamed')

    // Another person can neither see it nor use it.
    assert.deepEqual((await call(bridge, 'GET', '/api/presets', { token: bob })).data.presets, [])
    assert.equal((await call(bridge, 'GET', `/api/presets/${id}`, { token: bob })).status, 404)
    assert.equal((await call(bridge, 'DELETE', `/api/presets/${id}`, { token: bob })).status, 404)

    // A device given it is told, fetches it, and says what it runs.
    const device = await call(bridge, 'POST', '/api/devices', { token: alice, body: { name: 'Robot', kind: 'robot' } })
    const key = device.data.key
    const deviceId = device.data.device.id
    const robot = new Subscriber(bridge, { token: key })
    await robot.ready()
    const check = (body = {}) => call(bridge, 'POST', '/api/device/preset/check', { token: key, body: { format: 1, ...body } })
    assert.equal((await check()).data.preset, null)
    const given = await call(bridge, 'PATCH', `/api/devices/${deviceId}`, { token: alice, body: { preset: id } })
    assert.equal(given.data.device.preset, id)
    assert.equal(given.data.device.name, 'Robot')
    await robot.waitFor((m) => m.type === 'device.preset_changed')
    const want = (await check({ running: { id: 'builtin', version: 0 } })).data.preset
    assert.deepEqual([want.id, want.version], [id, 4])
    const blob = await fetch(`${bridge.http}/api/device/preset/blob?format=1`, { headers: { Authorization: `Bearer ${key}` } })
    assert.equal(blob.status, 200)
    assert.equal((await blob.arrayBuffer()).byteLength, want.size)
    await check({ running: { id, version: 4 }, failed: { id, version: 3, reason: 'a test' } })
    const record = async () =>
      (await call(bridge, 'GET', '/api/devices', { token: alice })).data.devices.find((d) => d.id === deviceId)
    assert.deepEqual([(await record()).preset_running.version, (await record()).preset_error.reason], [4, 'a test'])
    await check({ running: { id, version: 4 } })
    assert.equal((await record()).preset_error, undefined)
    const listed = await call(bridge, 'GET', '/api/presets', { token: alice })
    assert.deepEqual(listed.data.presets[0].devices, [deviceId])

    // Deleting it sends the device back to the built-in, and every version goes.
    const deleted = await call(bridge, 'DELETE', `/api/presets/${id}`, { token: alice })
    assert.deepEqual(deleted.data.devices, [deviceId])
    assert.equal((await check()).data.preset, null)
    assert.equal((await record()).preset, undefined)
    assert.equal((await call(bridge, 'GET', `/api/presets/${id}/versions`, { token: alice })).status, 404)
    assert.equal((await call(bridge, 'GET', `/api/presets/${id}/versions/1`, { token: alice })).status, 404)
    robot.close()
  })

  test('pairs a robot into a signed-in person’s account', async () => {
    const bridge = await startFirebaseBridge()
    const alice = await signUp('alice')
    const bus = (await call(bridge, 'GET', '/api/buses', { token: alice })).data.buses[0].id

    const started = await call(bridge, 'POST', '/api/pair/start', { body: { kind: 'robot', model: 'sultana-bot-v4' } })
    const { pairing_id, user_code } = started.data
    const lookup = await call(bridge, 'GET', `/api/pair/lookup?code=${encodeURIComponent(user_code)}`, { token: alice })
    assert.equal(lookup.data.kind, 'robot')
    const claimed = await call(bridge, 'POST', '/api/pair/claim', {
      token: alice,
      body: { user_code, name: 'Desk robot', bus },
    })
    assert.equal(claimed.status, 200)
    const got = await call(bridge, 'POST', '/api/pair/poll', { body: { pairing_id } })
    assert.deepEqual([got.status, got.data.bus, got.data.name], [200, bus, 'Desk robot'])

    const robot = new Subscriber(bridge, { token: got.data.key, query: { bus } })
    const hello = await robot.ready()
    assert.deepEqual([hello.bus, hello.device_id], [bus, got.data.device_id])
  })
})
