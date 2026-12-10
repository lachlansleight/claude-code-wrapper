// Run with `npm test` (builds first). Each test starts the bridges it needs.

import assert from 'node:assert/strict'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import {
  call,
  isEvent,
  sleep,
  startBridge,
  startHosted,
  stopAll,
  Subscriber,
  tempDir,
  turnStarted,
} from './helpers.mjs'

after(stopAll)

const LOCAL = { env: { BRIDGE_TOKEN: 'local-token' } }

/** A Claude transcript with one assistant line, and a way to add more. */
function transcript() {
  const file = join(tempDir(), 'transcript.jsonl')
  writeFileSync(file, '')
  const say = (text) =>
    appendFileSync(file, JSON.stringify({ message: { role: 'assistant', content: [{ type: 'text', text }] } }) + '\n')
  return { file, say }
}

describe('local mode', () => {
  test('takes hooks from this machine without a token and broadcasts them', async () => {
    const bridge = await startBridge(LOCAL)
    const sub = new Subscriber(bridge, { token: 'local-token' })
    const hello = await sub.ready()
    assert.equal(hello.mode, 'local')
    assert.equal(hello.bus, 'local')

    const res = await call(bridge, 'POST', '/hooks/claude', {
      body: { hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt: 'hi' },
    })
    assert.equal(res.status, 204)
    const event = await sub.waitFor(isEvent('turn.started', 's1'))
    assert.equal(event.agent, 'claude')
    assert.equal(event.device_id, undefined)
    await sub.waitFor((m) => m.type === 'active_sessions' && m.session_ids.includes('s1'))
  })

  test('everything else needs the token', async () => {
    const bridge = await startBridge(LOCAL)
    assert.equal((await call(bridge, 'GET', '/api/sessions')).status, 401)
    assert.equal((await call(bridge, 'GET', '/api/sessions', { token: 'wrong' })).status, 401)
    assert.equal((await call(bridge, 'GET', '/api/sessions', { token: 'local-token' })).status, 200)
    // A hook that looks like it came from a web page is not trusted.
    const forged = await call(bridge, 'POST', '/hooks/claude', {
      body: { hook_event_name: 'Stop', session_id: 's1' },
      headers: { Origin: 'https://example.com' },
    })
    assert.equal(forged.status, 401)
    await assert.rejects(new Subscriber(bridge, { token: 'wrong' }).ready(), { status: 401 })
  })

  test('has one bus, whatever a client asks for', async () => {
    const bridge = await startBridge(LOCAL)
    const sub = new Subscriber(bridge, { token: 'local-token', query: { bus: 'anything' }, headerAuth: false })
    assert.equal((await sub.ready()).bus, 'local')
    const res = await call(bridge, 'POST', '/hooksRaw/simulator?bus=other', {
      token: 'local-token',
      body: turnStarted('s2'),
    })
    assert.equal(res.status, 204)
    await sub.waitFor(isEvent('turn.started', 's2'))
    const buses = await call(bridge, 'GET', '/api/buses', { token: 'local-token' })
    assert.deepEqual(
      buses.data.buses.map((b) => b.id),
      ['local'],
    )
    assert.equal((await call(bridge, 'POST', '/api/buses', { token: 'local-token', body: { name: 'x' } })).status, 400)
  })

  test('sends raw hook payloads only to subscribers that asked', async () => {
    const bridge = await startBridge(LOCAL)
    const plain = new Subscriber(bridge, { token: 'local-token' })
    const raw = new Subscriber(bridge, { token: 'local-token', query: { raw: 1 } })
    await Promise.all([plain.ready(), raw.ready()])
    await call(bridge, 'POST', '/hooks/claude', {
      body: { hook_event_name: 'UserPromptSubmit', session_id: 's3', prompt: 'secret prompt' },
    })
    const hook = await raw.waitFor((m) => m.type === 'raw_hook')
    assert.equal(hook.hook_type, 'UserPromptSubmit')
    assert.equal(hook.payload.prompt, 'secret prompt')
    await plain.waitFor(isEvent('turn.started', 's3'))
    assert.ok(await plain.sawNone((m) => m.type === 'raw_hook'))
  })

  test('trims long text for subscribers that asked', async () => {
    const bridge = await startBridge(LOCAL)
    const robot = new Subscriber(bridge, { token: 'local-token', query: { max_text: 100 } })
    const full = new Subscriber(bridge, { token: 'local-token' })
    await Promise.all([robot.ready(), full.ready()])
    const long = 'x'.repeat(20_000)
    await call(bridge, 'POST', '/hooksRaw/simulator', { token: 'local-token', body: turnStarted('s4', long) })
    assert.equal((await full.waitFor(isEvent('turn.started', 's4'))).event.prompt.length, 20_000)
    const trimmed = await robot.waitFor(isEvent('turn.started', 's4'))
    assert.equal(trimmed.event.prompt.length, 100)
    assert.ok(trimmed.event.prompt.endsWith('…'))
  })

  test('reads mid-turn assistant text from the transcript', async () => {
    const bridge = await startBridge(LOCAL)
    const sub = new Subscriber(bridge, { token: 'local-token' })
    await sub.ready()
    const t = transcript()
    const base = { session_id: 's5', transcript_path: t.file }
    await call(bridge, 'POST', '/hooks/claude', { body: { hook_event_name: 'UserPromptSubmit', ...base, prompt: 'go' } })
    t.say('thinking out loud')
    await call(bridge, 'POST', '/hooks/claude', {
      body: { hook_event_name: 'PostToolUse', ...base, tool_name: 'Read', tool_input: { file_path: '/x' } },
    })
    const thought = await sub.waitFor(isEvent('thinking', 's5'))
    assert.equal(thought.event.text, 'thinking out loud')
  })

  test('delivers a message to one client only', async () => {
    const bridge = await startBridge(LOCAL)
    const a = new Subscriber(bridge, { token: 'local-token' })
    const b = new Subscriber(bridge, { token: 'local-token' })
    const [helloA] = await Promise.all([a.ready(), b.ready()])
    const res = await call(bridge, 'POST', `/api/clients/${helloA.client_id}/send`, {
      token: 'local-token',
      body: { type: 'config_change', display_mode: 'text' },
    })
    assert.equal(res.status, 200)
    await a.waitFor((m) => m.type === 'config_change')
    assert.ok(await b.sawNone((m) => m.type === 'config_change'))
    const gone = await call(bridge, 'POST', '/api/clients/ws_nobody/send', {
      token: 'local-token',
      body: { type: 'config_change', display_mode: 'text' },
    })
    assert.equal(gone.status, 409)
  })

  test('carries the speaker\'s volume and mute to robots', async () => {
    const bridge = await startBridge(LOCAL)
    const robot = new Subscriber(bridge, { token: 'local-token' })
    const app = new Subscriber(bridge, { token: 'local-token' })
    await Promise.all([robot.ready(), app.ready()])

    const set = await call(bridge, 'POST', '/api/raw/config/sound', {
      token: 'local-token',
      body: { sound_volume: 72.4, sound_muted: true },
    })
    assert.equal(set.status, 200)
    const told = await robot.waitFor((m) => m.type === 'config_change')
    assert.equal(told.sound_volume, 72)
    assert.equal(told.sound_muted, true)

    for (const body of [{}, { sound_volume: 101 }, { sound_volume: 'loud' }, { sound_muted: 'yes' }]) {
      const res = await call(bridge, 'POST', '/api/raw/config/sound', { token: 'local-token', body })
      assert.equal(res.status, 400, JSON.stringify(body))
    }

    // And from one client to the rest, over the WebSocket.
    app.send({ type: 'config_change', sound_muted: false })
    const unmuted = await robot.waitFor((m) => m.type === 'config_change' && m.sound_muted === false)
    assert.equal(unmuted.sound_volume, undefined)
    app.send({ type: 'config_change', sound_volume: -5 })
    await app.waitFor((m) => m.type === 'error' && m.message === 'invalid_config_change')
  })

  test('shows what a device says about itself', async () => {
    const bridge = await startBridge(LOCAL)
    const robot = new Subscriber(bridge, { token: 'local-token' })
    await robot.ready()
    robot.send({ type: 'device.state', name: 'robot-1234', display_mode: 'face' })
    await sleep(100)
    const { data } = await call(bridge, 'GET', '/api/clients', { token: 'local-token' })
    assert.equal(data.clients[0].state.name, 'robot-1234')
    assert.equal(data.clients[0].bus, 'local')
  })

  test('bus-wide commands still reach every client', async () => {
    const bridge = await startBridge(LOCAL)
    const a = new Subscriber(bridge, { token: 'local-token' })
    const b = new Subscriber(bridge, { token: 'local-token' })
    await Promise.all([a.ready(), b.ready()])
    const res = await call(bridge, 'POST', '/api/raw/verb/start', { token: 'local-token', body: { verb: 'reading' } })
    assert.equal(res.status, 200)
    await a.waitFor((m) => m.type === 'startVerb' && m.verb === 'reading')
    await b.waitFor((m) => m.type === 'startVerb')
    assert.equal((await call(bridge, 'POST', '/api/raw/verb/start', { token: 'local-token', body: {} })).status, 400)
  })
})

describe('hosted mode', () => {
  test('keeps buses apart, within an account and between accounts', async () => {
    const bridge = await startHosted()
    const a1 = new Subscriber(bridge, { token: 'sdk_alice_robot', query: { bus: 'bus_a1' } })
    const a2 = new Subscriber(bridge, { token: 'sdk_alice_robot', query: { bus: 'bus_a2' } })
    const b1 = new Subscriber(bridge, { token: 'sdk_bob', query: { bus: 'bus_b1' } })
    const hellos = await Promise.all([a1.ready(), a2.ready(), b1.ready()])
    assert.deepEqual(
      hellos.map((h) => h.bus),
      ['bus_a1', 'bus_a2', 'bus_b1'],
    )
    assert.equal(hellos[0].device_id, 'dev_a_robot')

    const res = await call(bridge, 'POST', '/hooksRaw/claude?bus=bus_a1', {
      token: 'sdk_alice_mac',
      body: turnStarted('s1'),
    })
    assert.equal(res.status, 204)
    const event = await a1.waitFor(isEvent('turn.started', 's1'))
    assert.equal(event.device_id, 'dev_a_mac')
    assert.ok(await a2.sawNone((m) => m.type === 'agent_event'))
    assert.ok(await b1.sawNone((m) => m.type === 'agent_event', 0))

    // Sessions are per bus too.
    const s1 = await call(bridge, 'GET', '/api/sessions?bus=bus_a1', { token: 'sdk_alice_mac' })
    const s2 = await call(bridge, 'GET', '/api/sessions?bus=bus_a2', { token: 'sdk_alice_mac' })
    assert.deepEqual(s1.data.session_ids, ['s1'])
    assert.deepEqual(s2.data.session_ids, [])
  })

  test("one account's key can't reach another account's bus", async () => {
    const bridge = await startHosted()
    const publish = await call(bridge, 'POST', '/hooksRaw/claude?bus=bus_a1', { token: 'sdk_bob', body: turnStarted('x') })
    assert.equal(publish.status, 404)
    assert.equal((await call(bridge, 'GET', '/api/sessions?bus=bus_a1', { token: 'sdk_bob' })).status, 404)
    assert.equal(
      (await call(bridge, 'POST', '/api/raw/verb/start?bus=bus_a1', { token: 'sdk_bob', body: { verb: 'reading' } })).status,
      404,
    )
    // Over WebSocket it connects, but follows nothing.
    const intruder = new Subscriber(bridge, { token: 'sdk_bob', query: { bus: 'bus_a1' } })
    assert.equal((await intruder.ready()).bus, null)
    intruder.send({ type: 'subscribe', bus: 'bus_a1' })
    await intruder.waitFor((m) => m.type === 'error' && m.message === 'bus_not_found')
    await call(bridge, 'POST', '/hooksRaw/claude?bus=bus_a1', { token: 'sdk_alice_mac', body: turnStarted('s1') })
    assert.ok(await intruder.sawNone((m) => m.type === 'agent_event'))
    // Nor can it message another account's devices.
    const victim = new Subscriber(bridge, { token: 'sdk_alice_robot', query: { bus: 'bus_a1' } })
    await victim.ready()
    const poke = await call(bridge, 'POST', '/api/clients/dev_a_robot/send', {
      token: 'sdk_bob',
      body: { type: 'config_change', display_mode: 'text' },
    })
    assert.equal(poke.status, 409)
  })

  test('never trusts a request for coming from this machine', async () => {
    const bridge = await startHosted()
    const res = await call(bridge, 'POST', '/hooks/claude?bus=bus_a1', {
      body: { hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt: 'hi' },
    })
    assert.equal(res.status, 401)
    await assert.rejects(new Subscriber(bridge, { query: { bus: 'bus_a1' } }).ready(), { status: 401 })
    await assert.rejects(new Subscriber(bridge, { token: 'sdk_nobody', query: { bus: 'bus_a1' } }).ready(), {
      status: 401,
    })
  })

  test('needs a bus to be named', async () => {
    const bridge = await startHosted()
    const res = await call(bridge, 'POST', '/hooksRaw/claude', { token: 'sdk_alice_mac', body: turnStarted('s1') })
    assert.equal(res.status, 400)
    assert.equal(res.data.error, 'bus_required')
  })

  test('does not open a transcript path named in a request', async () => {
    const bridge = await startHosted()
    const sub = new Subscriber(bridge, { token: 'sdk_alice_robot', query: { bus: 'bus_a1' } })
    await sub.ready()
    const t = transcript()
    const base = { session_id: 's1', transcript_path: t.file }
    const post = (body) => call(bridge, 'POST', '/hooks/claude?bus=bus_a1', { token: 'sdk_alice_mac', body })
    await post({ hook_event_name: 'UserPromptSubmit', ...base, prompt: 'go' })
    t.say('text on the server disk')
    await post({ hook_event_name: 'PostToolUse', ...base, tool_name: 'Read', tool_input: { file_path: '/x' } })
    await sub.waitFor(isEvent('activity.finished', 's1'))
    assert.ok(await sub.sawNone(isEvent('thinking')))
  })

  test('passes a raw payload on only when the sender asks, and caps its size', async () => {
    const bridge = await startHosted()
    const raw = new Subscriber(bridge, { token: 'sdk_alice_robot', query: { bus: 'bus_a1', raw: 1 } })
    await raw.ready()
    const hook = { hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt: 'p' }
    await call(bridge, 'POST', '/hooks/claude?bus=bus_a1', { token: 'sdk_alice_mac', body: hook })
    await raw.waitFor(isEvent('turn.started', 's1'))
    assert.ok(await raw.sawNone((m) => m.type === 'raw_hook'))

    await call(bridge, 'POST', '/hooks/claude?bus=bus_a1&raw=1', { token: 'sdk_alice_mac', body: hook })
    assert.equal((await raw.waitFor((m) => m.type === 'raw_hook')).payload.prompt, 'p')

    raw.messages.length = 0
    const big = { ...hook, prompt: 'y'.repeat(1_200_000) }
    await call(bridge, 'POST', '/hooks/claude?bus=bus_a1&raw=1', { token: 'sdk_alice_mac', body: big })
    const capped = await raw.waitFor((m) => m.type === 'raw_hook')
    assert.equal(capped.payload, undefined)
    assert.ok(capped.truncated_bytes > 1_200_000)
  })

  test('lets a signed-in person manage buses and devices, and a device only use them', async () => {
    const bridge = await startHosted()
    const user = 'alice-user-token'
    // A device key can list buses but not change them.
    const list = await call(bridge, 'GET', '/api/buses', { token: 'sdk_alice_robot' })
    assert.deepEqual(
      list.data.buses.map((b) => b.id),
      ['bus_a1', 'bus_a2'],
    )
    assert.equal((await call(bridge, 'POST', '/api/buses', { token: 'sdk_alice_robot', body: { name: 'x' } })).status, 403)
    assert.equal((await call(bridge, 'GET', '/api/devices', { token: 'sdk_alice_robot' })).status, 403)

    const created = await call(bridge, 'POST', '/api/buses', { token: user, body: { name: '  Cursor  bus ' } })
    assert.equal(created.status, 200)
    assert.equal(created.data.bus.name, 'Cursor bus')
    const busId = created.data.bus.id
    const renamed = await call(bridge, 'PATCH', `/api/buses/${busId}`, { token: user, body: { name: 'Renamed' } })
    assert.equal(renamed.data.bus.name, 'Renamed')

    const device = await call(bridge, 'POST', '/api/devices', { token: user, body: { name: 'Devbox', kind: 'agent' } })
    assert.equal(device.status, 200)
    const key = device.data.key
    assert.match(key, /^sdk_[0-9a-f]{48}$/)
    assert.equal(device.data.device.key, undefined)

    // The new key works on the new bus.
    const sub = new Subscriber(bridge, { token: key, query: { bus: busId } })
    assert.equal((await sub.ready()).bus, busId)
    const devices = await call(bridge, 'GET', '/api/devices', { token: user })
    const row = devices.data.devices.find((d) => d.id === device.data.device.id)
    assert.equal(row.online, true)
    assert.equal(row.bus, busId)

    // The accounts file holds the key's hash, never the key.
    const saved = readFileSync(bridge.accountsFile, 'utf8')
    assert.ok(!saved.includes(key))
    assert.ok(!saved.includes('sdk_alice_robot'))

    // Deleting the bus leaves the client connected but following nothing.
    assert.equal((await call(bridge, 'DELETE', `/api/buses/${busId}`, { token: user })).status, 200)
    await sub.waitFor((m) => m.type === 'subscribed' && m.bus === null)

    // Revoking the device closes its connection and kills its key at once.
    assert.equal((await call(bridge, 'DELETE', `/api/devices/${device.data.device.id}`, { token: user })).status, 200)
    for (let i = 0; i < 100 && sub.closed === null; i++) await sleep(10)
    assert.equal(sub.closed, 4001)
    assert.equal((await call(bridge, 'GET', '/api/buses', { token: key })).status, 401)

    // Another account's person can't touch any of it.
    assert.equal((await call(bridge, 'DELETE', '/api/buses/bus_a1', { token: 'bob-user-token' })).status, 404)
    assert.equal((await call(bridge, 'DELETE', '/api/devices/dev_a_robot', { token: 'bob-user-token' })).status, 404)
  })

  test('leaves an account that already exists as it is', async () => {
    const bridge = await startHosted({
      accounts: { accounts: { carol: { user_tokens: ['carol-user-token'] } } },
    })
    const first = await call(bridge, 'GET', '/api/buses', { token: 'carol-user-token' })
    assert.equal(first.data.buses.length, 0)
    const made = await call(bridge, 'POST', '/api/buses', { token: 'carol-user-token', body: { name: 'One' } })
    assert.equal(made.status, 200)
  })

  test('pairs a device from the code it shows', async () => {
    const bridge = await startHosted()
    const started = await call(bridge, 'POST', '/api/pair/start', { body: { kind: 'robot', model: 'sultana-bot-v4' } })
    assert.equal(started.status, 200)
    assert.match(started.data.user_code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
    const { pairing_id, user_code } = started.data

    assert.equal((await call(bridge, 'POST', '/api/pair/poll', { body: { pairing_id } })).status, 202)
    // Claiming needs a signed-in person, and the right code.
    const claim = (token, code) =>
      call(bridge, 'POST', '/api/pair/claim', { token, body: { user_code: code, name: 'Desk robot', bus: 'bus_a2' } })
    assert.equal((await claim('sdk_alice_mac', user_code)).status, 403)
    assert.equal((await claim('alice-user-token', 'AAAA-AAAA')).status, 404)
    // Typed in lower case without the dash, it still matches.
    const claimed = await claim('alice-user-token', user_code.toLowerCase().replace('-', ' '))
    assert.equal(claimed.status, 200)
    assert.equal(claimed.data.device.kind, 'robot')

    const got = await call(bridge, 'POST', '/api/pair/poll', { body: { pairing_id } })
    assert.equal(got.status, 200)
    assert.equal(got.data.bus, 'bus_a2')
    assert.equal(got.data.device_id, claimed.data.device.id)
    // The key is handed over once.
    assert.equal((await call(bridge, 'POST', '/api/pair/poll', { body: { pairing_id } })).status, 410)
    assert.equal((await claim('bob-user-token', user_code)).status, 404)

    const robot = new Subscriber(bridge, { token: got.data.key, query: { bus: got.data.bus } })
    const hello = await robot.ready()
    assert.equal(hello.bus, 'bus_a2')
    assert.equal(hello.device_id, got.data.device_id)
  })

  test('moves a device to another bus without it reconnecting', async () => {
    const bridge = await startHosted()
    const robot = new Subscriber(bridge, { token: 'sdk_alice_robot', query: { bus: 'bus_a1' } })
    const other = new Subscriber(bridge, { token: 'sdk_alice_mac', query: { bus: 'bus_a1' } })
    await Promise.all([robot.ready(), other.ready()])

    // The dashboard tells that one device which bus to follow...
    const told = await call(bridge, 'POST', '/api/clients/dev_a_robot/send', {
      token: 'alice-user-token',
      body: { type: 'device.set_bus', bus: 'bus_a2' },
    })
    assert.equal(told.status, 200)
    const order = await robot.waitFor((m) => m.type === 'device.set_bus')
    assert.ok(await other.sawNone((m) => m.type === 'device.set_bus'))
    // ...and the device, having stored it, switches.
    robot.send({ type: 'subscribe', bus: order.bus, max_text: 2000 })
    const subscribed = await robot.waitFor((m) => m.type === 'subscribed')
    assert.deepEqual([subscribed.bus, subscribed.max_text], ['bus_a2', 2000])

    await call(bridge, 'POST', '/hooksRaw/claude?bus=bus_a2', { token: 'sdk_alice_mac', body: turnStarted('s9') })
    await robot.waitFor(isEvent('turn.started', 's9'))
    await call(bridge, 'POST', '/hooksRaw/claude?bus=bus_a1', { token: 'sdk_alice_mac', body: turnStarted('s8') })
    await other.waitFor(isEvent('turn.started', 's8'))
    assert.ok(await robot.sawNone(isEvent('turn.started', 's8')))
  })

  test('opens a WebSocket for a signed-in person with a single-use ticket', async () => {
    const bridge = await startHosted()
    const { data } = await call(bridge, 'POST', '/api/ws-ticket', { token: 'alice-user-token' })
    assert.match(data.ticket, /^wst_/)
    const sub = new Subscriber(bridge, { query: { ticket: data.ticket, bus: 'bus_a1' } })
    assert.equal((await sub.ready()).bus, 'bus_a1')
    await assert.rejects(new Subscriber(bridge, { query: { ticket: data.ticket, bus: 'bus_a1' } }).ready(), {
      status: 401,
    })
  })

  test('serves no pairing and no local-only routes it should not', async () => {
    const local = await startBridge(LOCAL)
    assert.equal((await call(local, 'POST', '/api/pair/start', { body: {} })).status, 404)
    const hosted = await startHosted()
    const health = await call(hosted, 'GET', '/api/health')
    assert.equal(health.data.mode, 'hosted')
    const config = await call(hosted, 'GET', '/api/config')
    assert.deepEqual([config.data.mode, config.data.auth], ['hosted', 'file'])
  })
})

describe('relay', () => {
  async function relayed({ raw }) {
    const hosted = await startHosted()
    const local = await startBridge({
      args: ['--upstream', hosted.http, '--upstream-bus', 'bus_a1', ...(raw ? ['--upstream-raw'] : [])],
      env: { BRIDGE_TOKEN: 'local-token', BRIDGE_UPSTREAM_KEY: 'sdk_alice_mac' },
    })
    for (let i = 0; i < 300 && !local.events.some((e) => e.event === 'relay' && e.state === 'connected'); i++) {
      await sleep(10)
    }
    return { hosted, local }
  }

  test('carries a local bridge’s events up to a hosted bus', async () => {
    const { hosted, local } = await relayed({ raw: false })
    const status = await call(local, 'GET', '/api/relay', { token: 'local-token' })
    assert.equal(status.data.state, 'connected')
    assert.equal(JSON.stringify(status.data).includes('sdk_alice_mac'), false)

    const robot = new Subscriber(hosted, { token: 'sdk_alice_robot', query: { bus: 'bus_a1', raw: 1 } })
    const elsewhere = new Subscriber(hosted, { token: 'sdk_alice_robot', query: { bus: 'bus_a2' } })
    await Promise.all([robot.ready(), elsewhere.ready()])

    await call(local, 'POST', '/hooks/claude', {
      body: { hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt: 'from my mac' },
    })
    const event = await robot.waitFor(isEvent('turn.started', 's1'))
    assert.equal(event.event.prompt, 'from my mac')
    assert.equal(event.agent, 'claude')
    assert.equal(event.device_id, 'dev_a_mac')
    assert.ok(await elsewhere.sawNone((m) => m.type === 'agent_event'))
    // Raw payloads stay on the local machine unless the relay is told to send them.
    assert.ok(await robot.sawNone((m) => m.type === 'raw_hook', 0))
    // The hosted bus keeps its own session list from what was relayed.
    const sessions = await call(hosted, 'GET', '/api/sessions?bus=bus_a1', { token: 'sdk_alice_robot' })
    assert.deepEqual(sessions.data.session_ids, ['s1'])
  })

  test('sends raw payloads too when asked', async () => {
    const { hosted, local } = await relayed({ raw: true })
    const raw = new Subscriber(hosted, { token: 'sdk_alice_robot', query: { bus: 'bus_a1', raw: 1 } })
    await raw.ready()
    await call(local, 'POST', '/hooks/claude', {
      body: { hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt: 'raw please' },
    })
    const hook = await raw.waitFor((m) => m.type === 'raw_hook')
    assert.equal(hook.payload.prompt, 'raw please')
    assert.equal(hook.device_id, 'dev_a_mac')
  })

  test('says so when its key or bus is wrong', async () => {
    const hosted = await startHosted()
    const start = (bus, key) =>
      startBridge({
        args: ['--upstream', hosted.http, '--upstream-bus', bus],
        env: { BRIDGE_TOKEN: 'local-token', BRIDGE_UPSTREAM_KEY: key },
      })
    const waitState = async (bridge, state) => {
      for (let i = 0; i < 300; i++) {
        if (bridge.events.some((e) => e.event === 'relay' && e.state === state)) return true
        await sleep(10)
      }
      return false
    }
    assert.ok(await waitState(await start('bus_a1', 'sdk_wrong'), 'unauthorized'))
    assert.ok(await waitState(await start('bus_b1', 'sdk_alice_mac'), 'bus_not_found'))
  })
})
