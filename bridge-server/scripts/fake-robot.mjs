#!/usr/bin/env node
// Stands in for a robot, for trying the bridge and dashboard without one. It
// speaks the same protocol as the firmware's cloud client: it pairs from a
// code, connects with its key, follows a bus, reports its settings, and
// obeys the dashboard (display mode, arm, colours, "follow this bus").
//
//   node scripts/fake-robot.mjs --url http://127.0.0.1:8798 --key sdk_dev_robot --bus bus_main
//   node scripts/fake-robot.mjs --url http://127.0.0.1:8798 --pair
//   node scripts/fake-robot.mjs --url http://127.0.0.1:8787 --key "$BRIDGE_TOKEN"     (a local bridge)
//
// With --pair it prints a code to type into the dashboard, waits to be
// claimed, then carries on as above. It keeps nothing between runs.

import { WebSocket } from 'ws'

const args = process.argv.slice(2)
const opt = (name) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : undefined
}
const base = (opt('url') ?? 'http://127.0.0.1:8798').replace(/\/+$/, '')
let key = opt('key')
let bus = opt('bus') ?? null
const name = opt('name') ?? 'fake-robot'

const state = {
  name,
  kind: 'robot',
  model: 'fake-robot',
  fw: '0.0.0',
  bus,
  display_mode: 'face',
  motors_disabled: false,
  sound_volume: 50,
  sound_muted: false,
  colors: { background: '#000000', foreground: '#ffffff' },
}

const log = (...parts) => console.log(new Date().toISOString().slice(11, 19), ...parts)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function pair() {
  const start = await fetch(`${base}/api/pair/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'robot', model: state.model, name }),
  })
  if (!start.ok) throw new Error(`pairing refused: ${start.status} ${await start.text()}`)
  const { pairing_id, user_code, interval } = await start.json()
  log(`pairing code: ${user_code}   enter it at ${base}/pair?code=${user_code}`)
  for (;;) {
    await sleep(interval * 1000)
    const poll = await fetch(`${base}/api/pair/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairing_id }),
    })
    if (poll.status === 202) continue
    if (!poll.ok) throw new Error(`pairing ended: ${poll.status}`)
    const claimed = await poll.json()
    log(`paired as ${claimed.name} (${claimed.device_id}), bus ${claimed.bus ?? '(none)'}`)
    return claimed
  }
}

if (args.includes('--pair')) {
  const claimed = await pair()
  key = claimed.key
  bus = claimed.bus
  state.bus = bus
  state.name = claimed.name
}
if (!key) {
  console.error('usage: fake-robot.mjs --url <bridge> (--key <key> [--bus <id>] | --pair) [--name <name>]')
  process.exit(2)
}

function connect() {
  const url = new URL(base)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.pathname = '/ws'
  if (bus) url.searchParams.set('bus', bus)
  // The firmware's WebSocket library drops the connection over 15 KB.
  url.searchParams.set('max_text', '2000')
  const ws = new WebSocket(url, {
    headers: { Authorization: `Bearer ${key}`, 'User-Agent': 'arduino-WebSocket-Client' },
  })
  const report = () => ws.send(JSON.stringify({ type: 'device.state', ...state }))

  ws.on('open', report)
  ws.on('message', (data) => {
    if (data.length > 15 * 1024) log(`!! a ${data.length}-byte frame: a real robot would have dropped the connection`)
    const m = JSON.parse(data.toString())
    switch (m.type) {
      case 'hello':
        log(`connected: mode=${m.mode} bus=${m.bus ?? '(none)'} device=${m.device_id ?? '-'}`)
        break
      case 'agent_event': {
        const a = m.event.activity
        log(`event ${m.event.kind}${a ? ` ${a.tool}: ${a.summary}` : ''}`)
        break
      }
      case 'device.set_bus':
        log(`told to follow ${m.bus}`)
        bus = m.bus
        state.bus = bus
        ws.send(JSON.stringify({ type: 'subscribe', bus, max_text: 2000 }))
        break
      case 'subscribed':
        log(`following ${m.bus ?? '(none)'}`)
        state.bus = m.bus
        report()
        break
      case 'config_change':
        if (typeof m.display_mode === 'string') state.display_mode = m.display_mode
        if (typeof m.motors_disabled === 'boolean') state.motors_disabled = m.motors_disabled
        if (typeof m.sound_volume === 'number') state.sound_volume = m.sound_volume
        if (typeof m.sound_muted === 'boolean') state.sound_muted = m.sound_muted
        log(
          `settings: display=${state.display_mode} arm=${state.motors_disabled ? 'off' : 'on'} ` +
            `sound=${state.sound_muted ? 'muted' : state.sound_volume + '%'}`,
        )
        report()
        break
      case 'setColor': {
        const hex = '#' + [m.r, m.g, m.b].map((v) => Number(v).toString(16).padStart(2, '0')).join('')
        const which = typeof m.key === 'string' ? m.key : m.color === 1 ? 'foreground' : 'background'
        state.colors[which] = hex
        log(`colour ${which} = ${hex}`)
        report()
        break
      }
      case 'set_servo_position':
        log(`arm to ${m.angle} degrees for ${m.duration_ms} ms`)
        break
      case 'active_sessions':
      case 'error':
        log(m.type, JSON.stringify(m.session_ids ?? m.message))
        break
      default:
        log(`command ${JSON.stringify(m)}`)
    }
  })
  ws.on('unexpected-response', (_req, res) => {
    log(`refused: ${res.statusCode}`)
    res.resume()
  })
  ws.on('error', () => {})
  ws.on('close', (code) => {
    log(`disconnected (${code}); retrying in 2 s`)
    if (code === 4001) {
      log('this device was removed from the account; stopping')
      process.exit(0)
    }
    setTimeout(connect, 2000)
  })
}

connect()
