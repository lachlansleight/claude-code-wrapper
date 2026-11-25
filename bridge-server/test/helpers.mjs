// Helpers for the bridge's tests: each test runs real bridge processes on
// free ports with a clean environment, and talks to them over HTTP and
// WebSocket like any client would.

import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocket } from 'ws'

const ENTRY = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'index.js')

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

export function tempDir() {
  return mkdtempSync(join(tmpdir(), 'bridge-test-'))
}

/** Two accounts, so tests can check one can't reach the other's buses. */
export const ACCOUNTS = {
  accounts: {
    alice: {
      user_tokens: ['alice-user-token'],
      buses: [
        { id: 'bus_a1', name: 'A1' },
        { id: 'bus_a2', name: 'A2' },
      ],
      devices: [
        { id: 'dev_a_robot', name: 'Robot', kind: 'robot', key: 'sdk_alice_robot' },
        { id: 'dev_a_mac', name: 'Mac', kind: 'app', key: 'sdk_alice_mac' },
      ],
    },
    bob: {
      user_tokens: ['bob-user-token'],
      buses: [{ id: 'bus_b1', name: 'B1' }],
      devices: [{ id: 'dev_b', name: 'Bob', kind: 'agent', key: 'sdk_bob' }],
    },
  },
}

const running = new Set()

/**
 * Start a bridge. Nothing from this process's environment reaches it apart
 * from PATH, so a developer's own BRIDGE_* settings can't change a test.
 */
export async function startBridge({ args = [], env = {} } = {}) {
  const port = await freePort()
  const child = spawn(process.execPath, [ENTRY, '--managed', '--port', String(port), ...args], {
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let log = ''
  const events = []
  child.stderr.on('data', (d) => (log += d))
  let buffered = ''
  child.stdout.on('data', (d) => {
    buffered += d
    let newline
    while ((newline = buffered.indexOf('\n')) >= 0) {
      const line = buffered.slice(0, newline)
      buffered = buffered.slice(newline + 1)
      try {
        events.push(JSON.parse(line))
      } catch {
        // Not a status line.
      }
    }
  })
  const bridge = {
    port,
    http: `http://127.0.0.1:${port}`,
    ws: `ws://127.0.0.1:${port}/ws`,
    child,
    events,
    log: () => log,
    stop: () =>
      new Promise((resolve) => {
        running.delete(bridge)
        if (child.exitCode !== null) return resolve()
        child.once('exit', resolve)
        child.kill('SIGTERM')
      }),
  }
  running.add(bridge)
  const deadline = Date.now() + 8000
  for (;;) {
    if (child.exitCode !== null) throw new Error(`bridge exited ${child.exitCode}:\n${log}`)
    if (events.some((e) => e.event === 'listening')) break
    if (Date.now() > deadline) throw new Error(`bridge did not start:\n${log}`)
    await sleep(20)
  }
  return bridge
}

export async function startHosted({ accounts = ACCOUNTS, args = [], env = {} } = {}) {
  const file = join(tempDir(), 'accounts.json')
  writeFileSync(file, JSON.stringify(accounts))
  const bridge = await startBridge({
    args: ['--mode', 'hosted', '--auth', 'file', '--accounts-file', file, ...args],
    env,
  })
  bridge.accountsFile = file
  return bridge
}

export async function stopAll() {
  await Promise.all([...running].map((b) => b.stop()))
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** A request to a bridge. `token` goes in the Authorization header. */
export async function call(bridge, method, path, { token, body, headers = {} } = {}) {
  const res = await fetch(bridge.http + path, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = text
  }
  return { status: res.status, data }
}

/** A WebSocket client that remembers everything it was sent. */
export class Subscriber {
  constructor(bridge, { token, query = {}, headerAuth = true } = {}) {
    const url = new URL(bridge.ws)
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v))
    if (token && !headerAuth) url.searchParams.set('token', token)
    this.messages = []
    this.closed = null
    this.rejected = null
    this.ws = new WebSocket(url, { headers: token && headerAuth ? { Authorization: `Bearer ${token}` } : {} })
    this.ws.on('message', (d) => this.messages.push(JSON.parse(d.toString())))
    this.ws.on('close', (code) => (this.closed = code))
    this.ws.on('unexpected-response', (_req, res) => {
      this.rejected = res.statusCode
      res.resume()
    })
    this.ws.on('error', () => {})
  }

  /** Resolves with `hello` once connected, or rejects with the HTTP status. */
  async ready() {
    const deadline = Date.now() + 4000
    for (;;) {
      const hello = this.messages.find((m) => m.type === 'hello')
      if (hello) return hello
      if (this.rejected) throw Object.assign(new Error(`rejected ${this.rejected}`), { status: this.rejected })
      if (Date.now() > deadline) throw new Error('no hello')
      await sleep(10)
    }
  }

  send(message) {
    this.ws.send(JSON.stringify(message))
  }

  /** The first message matching `match`, waiting up to `timeout` ms for it. */
  async waitFor(match, timeout = 3000) {
    const deadline = Date.now() + timeout
    for (;;) {
      const found = this.messages.find(match)
      if (found) return found
      if (Date.now() > deadline) {
        throw new Error(`timed out; got: ${JSON.stringify(this.messages.map((m) => m.type))}`)
      }
      await sleep(10)
    }
  }

  /** True if nothing matching `match` has arrived after waiting `ms`. */
  async sawNone(match, ms = 250) {
    await sleep(ms)
    return !this.messages.some(match)
  }

  close() {
    this.ws.close()
  }
}

/** A pre-parsed agent event, for POST /hooksRaw/:agent. */
export function turnStarted(session_id, prompt = 'hello') {
  return { events: [{ session_id, event: { kind: 'turn.started', prompt } }] }
}

export const isEvent = (kind, session_id) => (m) =>
  m.type === 'agent_event' && m.event?.kind === kind && (session_id === undefined || m.session_id === session_id)
