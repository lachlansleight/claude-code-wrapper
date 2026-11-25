import { WebSocket } from 'ws'
import { localBus, type RawHookMessage } from './buses.js'
import { logger } from './logger.js'
import { addRawInterest } from './publish.js'
import type { AgentEventEnvelope } from './agent-event.js'
import type { BridgeConfig, UpstreamConfig } from './types.js'

// The relay: a local bridge passing what it receives up to one bus on a
// hosted bridge, so robots anywhere can follow this machine's agents. It
// sends agent events, and raw hook payloads if asked to. Nothing comes back
// down, and nothing is queued: events that happen while the connection is
// down are dropped.

export type RelayState = 'off' | 'connecting' | 'connected' | 'unauthorized' | 'bus_not_found' | 'waiting'

interface Status {
  state: RelayState
  /** The hosted bridge's address, without the key. */
  url?: string
  bus?: string
  raw?: boolean
  /** Why the last attempt failed, if it did. */
  error?: string
  /** Events sent since this bridge started. */
  sent: number
}

const status: Status = { state: 'off', sent: 0 }

export function relayStatus(): Status {
  return { ...status }
}

const PING_MS = 20_000
const MAX_BACKOFF_MS = 30_000
/** Raw payloads over this are announced without their contents. */
const DEFAULT_MAX_RAW_BYTES = 1_000_000

function upstreamWsUrl(upstream: UpstreamConfig): string {
  const url = new URL(upstream.url)
  if (url.protocol === 'https:') url.protocol = 'wss:'
  else if (url.protocol === 'http:') url.protocol = 'ws:'
  url.pathname = '/ws'
  url.search = ''
  url.searchParams.set('bus', upstream.bus)
  // This connection only publishes: ask not to be sent the bus's traffic.
  url.searchParams.set('listen', '0')
  return url.toString()
}

export function startRelay(config: BridgeConfig): void {
  const upstream = config.upstream
  if (!upstream) return

  const target = upstreamWsUrl(upstream)
  const shown = new URL(target)
  shown.search = ''
  status.url = shown.toString()
  status.bus = upstream.bus
  status.raw = upstream.raw

  let ws: WebSocket | null = null
  let open = false
  let failures = 0
  let maxRawBytes = DEFAULT_MAX_RAW_BYTES
  let pinger: NodeJS.Timeout | undefined
  let awaitingPong = false

  function setState(state: RelayState, error?: string): void {
    if (status.state === state && status.error === error) return
    status.state = state
    status.error = error
    logger.info(`relay ${state}${error ? `: ${error}` : ''} upstream=${status.url} bus=${upstream!.bus}`)
    // The app that runs this bridge watches stdout for these.
    if (config.managed) {
      process.stdout.write(JSON.stringify({ event: 'relay', state, ...(error ? { error } : {}) }) + '\n')
    }
  }

  function retry(): void {
    failures += 1
    const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(failures - 1, 5))
    setTimeout(connect, delay).unref()
  }

  function connect(): void {
    if (status.state !== 'unauthorized' && status.state !== 'bus_not_found') setState('connecting')
    const socket = new WebSocket(target, {
      headers: { Authorization: `Bearer ${upstream!.key}`, 'User-Agent': 'sultana-bridge-relay' },
      handshakeTimeout: 10_000,
    })
    ws = socket
    let rejected: RelayState | undefined

    socket.on('unexpected-response', (_req, res) => {
      rejected = res.statusCode === 401 ? 'unauthorized' : 'waiting'
      setState(rejected, `the hosted bridge answered ${res.statusCode}`)
      socket.terminate()
    })

    socket.on('open', () => {
      awaitingPong = false
      pinger = setInterval(() => {
        if (awaitingPong) return socket.terminate()
        awaitingPong = true
        socket.ping()
      }, PING_MS)
    })

    socket.on('pong', () => {
      awaitingPong = false
    })

    socket.on('message', (data) => {
      let msg: { type?: unknown; bus?: unknown; limits?: { max_raw_bytes?: unknown } }
      try {
        msg = JSON.parse(data.toString())
      } catch {
        return
      }
      if (msg.type !== 'hello') return
      if (typeof msg.limits?.max_raw_bytes === 'number') maxRawBytes = msg.limits.max_raw_bytes
      if (msg.bus === upstream!.bus) {
        open = true
        failures = 0
        setState('connected')
      } else {
        // Connected, but the bus isn't there: nothing we sent would arrive.
        rejected = 'bus_not_found'
        setState('bus_not_found', `no bus ${upstream!.bus} on this account`)
        socket.close()
      }
    })

    socket.on('error', (err) => {
      if (!rejected) setState('waiting', err.message)
    })

    socket.on('close', () => {
      if (pinger) clearInterval(pinger)
      if (ws === socket) ws = null
      open = false
      if (!rejected && status.state !== 'waiting') setState('waiting', 'connection closed')
      retry()
    })
  }

  function sendUp(message: Record<string, unknown>): void {
    if (!open || !ws || ws.readyState !== WebSocket.OPEN) return
    // Don't let a stalled connection pile up megabytes of old events.
    if (ws.bufferedAmount > 8_000_000) return
    ws.send(JSON.stringify(message))
    status.sent += 1
  }

  const bus = localBus()
  bus.emitter.on('agent_event', (envelope: AgentEventEnvelope) => {
    sendUp({
      type: 'emit_agent_event',
      agent: envelope.agent,
      session_id: envelope.session_id,
      turn_id: envelope.turn_id,
      ts: envelope.ts,
      event: envelope.event,
    })
  })

  if (upstream.raw) {
    addRawInterest((b) => b === bus && open)
    bus.emitter.on('raw_hook', (hook: RawHookMessage) => {
      const { type: _type, payload, device_id: _device, ...rest } = hook
      const bytes = payload === undefined ? 0 : Buffer.byteLength(JSON.stringify(payload))
      sendUp({
        type: 'emit_raw_hook',
        ...rest,
        ...(payload !== undefined && bytes <= maxRawBytes ? { payload } : { truncated_bytes: rest.truncated_bytes ?? bytes }),
      })
    })
  }

  connect()
}
