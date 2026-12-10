import { WebSocketServer, WebSocket } from 'ws'
import type { Server as HttpServer, IncomingMessage } from 'node:http'
import { randomUUID } from 'node:crypto'
import { resolveBus, touchDevice } from './access.js'
import { clientAddress, extractTokenFromHeaders, extractTokenFromUrl, type Authenticator } from './auth.js'
import { onBusCreated, setBusInUseCheck, type Bus } from './buses.js'
import { allow, RateLimiter } from './limits.js'
import { logger } from './logger.js'
import { addRawInterest, asAgentName, publishEvents, publishRawHook, trimText } from './publish.js'
import { soundVolume } from './raw-routes.js'
import { VERSION, type BridgeConfig, type Principal } from './types.js'
import type { AgentEvent } from './agent-event.js'

const WS_PATH = '/ws'
const HEARTBEAT_MS = 30_000
/** Largest `device.state` a client may report, in bytes of JSON. */
const MAX_DEVICE_STATE_BYTES = 8_000

/** One WebSocket connection. */
interface Client {
  ws: WebSocket
  client_id: string
  principal: Principal
  /** The bus it follows, or null while it has none (hosted mode only). */
  bus: Bus | null
  /** Wants raw hook payloads. */
  raw: boolean
  /** Longest string it wants in an agent event; 0 for no limit. */
  maxText: number
  /** False for a client that only publishes (a relay): send it no bus traffic. */
  listen: boolean
  address: string
  user_agent: string
  connected_at: number
  /** What the device last said about itself (`device.state`). */
  state?: Record<string, unknown>
  limiter: RateLimiter
  alive: boolean
}

export interface ClientInfo {
  client_id: string
  /** Hosted mode: the device behind the connection, if it used a device key. */
  device_id?: string
  /** Remote IP address, IPv4-mapped addresses unwrapped. */
  address: string
  /** The handshake's User-Agent; the robot's is `arduino-WebSocket-Client`. */
  user_agent: string
  /** Epoch ms. */
  connected_at: number
  /** The bus it follows, or null. */
  bus: string | null
  state?: Record<string, unknown>
}

const clients = new Set<Client>()
const members = new Map<string, Set<Client>>()

function info(c: Client): ClientInfo {
  return {
    client_id: c.client_id,
    ...(c.principal.device_id ? { device_id: c.principal.device_id } : {}),
    address: c.address,
    user_agent: c.user_agent,
    connected_at: c.connected_at,
    bus: c.bus?.id ?? null,
    ...(c.state ? { state: c.state } : {}),
  }
}

/** Who's connected to a bus, for GET /api/clients. */
export function listClients(bus: Bus): ClientInfo[] {
  return [...(members.get(bus.key) ?? [])].map(info)
}

/** Every connection of an account, on any bus or none. */
export function listAccountClients(account: string): ClientInfo[] {
  return [...clients].filter((c) => c.principal.account === account).map(info)
}

function send(c: Client, payload: unknown): void {
  if (c.ws.readyState === WebSocket.OPEN) c.ws.send(JSON.stringify(payload))
}

/**
 * Deliver one message to one client of an account, named by its client ID or
 * (hosted mode) its device ID. Returns how many connections took it.
 */
export function sendToClient(account: string, id: string, message: Record<string, unknown>): number {
  let delivered = 0
  for (const c of clients) {
    if (c.principal.account !== account) continue
    if (c.client_id !== id && c.principal.device_id !== id) continue
    if (c.ws.readyState !== WebSocket.OPEN) continue
    send(c, message)
    delivered += 1
  }
  return delivered
}

/** Close every connection a device has open (its key was revoked). */
export function disconnectDevice(account: string, device_id: string): void {
  for (const c of clients) {
    if (c.principal.account === account && c.principal.device_id === device_id) c.ws.close(4001, 'revoked')
  }
}

function leave(c: Client): void {
  if (!c.bus) return
  const set = members.get(c.bus.key)
  set?.delete(c)
  if (set && set.size === 0) members.delete(c.bus.key)
  c.bus = null
}

function join(c: Client, bus: Bus): void {
  leave(c)
  c.bus = bus
  let set = members.get(bus.key)
  if (!set) {
    set = new Set()
    members.set(bus.key, set)
  }
  set.add(c)
  bus.lastUsed = Date.now()
}

/** A bus was deleted: its clients stay connected but follow nothing. */
export function detachBus(bus: Bus): void {
  for (const c of [...(members.get(bus.key) ?? [])]) {
    leave(c)
    send(c, { type: 'subscribed', bus: null, raw: c.raw, max_text: c.maxText })
  }
}

type Delivery = 'event' | 'raw' | 'plain'

function broadcast(bus: Bus, payload: unknown, kind: Delivery = 'plain'): void {
  const set = members.get(bus.key)
  if (!set || set.size === 0) return
  const full = JSON.stringify(payload)
  let trimmed: Map<number, string> | undefined
  for (const c of set) {
    if (!c.listen || c.ws.readyState !== WebSocket.OPEN) continue
    if (kind === 'raw' && !c.raw) continue
    if (kind === 'event' && c.maxText > 0) {
      trimmed ??= new Map()
      let data = trimmed.get(c.maxText)
      if (data === undefined) {
        data = JSON.stringify(trimText(payload, c.maxText))
        trimmed.set(c.maxText, data)
      }
      c.ws.send(data)
    } else {
      c.ws.send(full)
    }
  }
}

function parseMaxText(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw !== '' ? Number(raw) : 0
  return Number.isFinite(n) && n > 0 ? Math.max(16, Math.floor(n)) : 0
}

function parseFlag(raw: unknown): boolean {
  return raw === true || raw === '1' || raw === 'true'
}

export function attachWebSocketServer(config: BridgeConfig, auth: Authenticator): (httpServer: HttpServer) => void {
  const hosted = config.mode === 'hosted'
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: hosted ? config.limits.maxRawBytes + 512_000 : 32_000_000,
  })

  onBusCreated((bus) => {
    const e = bus.emitter
    e.on('inbound_message', (p) => broadcast(bus, { type: 'inbound_message', ...p }))
    e.on('permission_request', (p) => broadcast(bus, { type: 'permission_request', ...p }))
    e.on('permission_resolved', (p) => broadcast(bus, { type: 'permission_resolved', ...p }))
    e.on('agent_event', (p) => broadcast(bus, p, 'event'))
    e.on('sessions_changed', (p) => broadcast(bus, { type: 'active_sessions', ...p }))
    e.on('raw_hook', (p) => broadcast(bus, p, 'raw'))
    e.on('raw_client_broadcast', (p) => broadcast(bus, p))
  })
  setBusInUseCheck((bus) => (members.get(bus.key)?.size ?? 0) > 0)
  addRawInterest((bus) => {
    for (const c of members.get(bus.key) ?? []) if (c.raw && c.listen) return true
    return false
  })

  const heartbeat = setInterval(() => {
    for (const c of clients) {
      if (!c.alive) {
        c.ws.terminate()
        continue
      }
      c.alive = false
      c.ws.ping()
    }
  }, HEARTBEAT_MS)
  heartbeat.unref()

  function hello(c: Client): void {
    send(c, {
      type: 'hello',
      client_id: c.client_id,
      server_version: VERSION,
      mode: config.mode,
      bus: c.bus?.id ?? null,
      ...(c.principal.device_id ? { device_id: c.principal.device_id } : {}),
      ...(hosted ? { limits: { max_raw_bytes: config.limits.maxRawBytes } } : {}),
    })
    if (c.bus && c.listen) send(c, { type: 'active_sessions', session_ids: c.bus.state.listActiveSessions() })
  }

  function connect(ws: WebSocket, req: IncomingMessage, principal: Principal, bus: Bus | null, url: URL): void {
    const c: Client = {
      ws,
      client_id: `ws_${randomUUID()}`,
      principal,
      bus: null,
      raw: parseFlag(url.searchParams.get('raw')),
      maxText: parseMaxText(url.searchParams.get('max_text')),
      listen: url.searchParams.get('listen') !== '0',
      address: clientAddress(req, config.behindProxy),
      user_agent: String(req.headers['user-agent'] ?? ''),
      connected_at: Date.now(),
      limiter: new RateLimiter(config.limits.messagesPerSecond, config.limits.messagesPerSecond * 4),
      alive: true,
    }
    clients.add(c)
    if (bus) join(c, bus)
    touchDevice(auth, principal, bus?.id ?? null)
    logger.info(
      `ws connected client_id=${c.client_id} account=${principal.account} bus=${bus?.id ?? '(none)'} ` +
        `address=${c.address} total=${clients.size}`,
    )
    hello(c)

    ws.on('pong', () => {
      c.alive = true
    })

    ws.on('message', (raw) => {
      c.alive = true
      if (!c.limiter.take()) {
        send(c, { type: 'error', message: 'rate_limited' })
        return
      }
      let msg: unknown
      try {
        msg = JSON.parse(raw.toString())
      } catch {
        send(c, { type: 'error', message: 'invalid_json' })
        return
      }
      handleClientMessage(c, msg).catch((err) => {
        logger.warn(`ws message failed client_id=${c.client_id} ${String(err)}`)
        send(c, { type: 'error', message: 'internal_error' })
      })
    })

    ws.on('close', () => {
      leave(c)
      clients.delete(c)
      logger.info(`ws disconnected client_id=${c.client_id} total=${clients.size}`)
    })

    ws.on('error', (err) => {
      logger.warn(`ws error client_id=${c.client_id} ${String(err)}`)
    })
  }

  async function handleClientMessage(c: Client, msg: unknown): Promise<void> {
    if (typeof msg !== 'object' || msg === null || typeof (msg as { type?: unknown }).type !== 'string') {
      send(c, { type: 'error', message: 'missing_type' })
      return
    }
    const m = msg as { type: string; [k: string]: unknown }

    if (m.type === 'ping') {
      send(c, { type: 'pong' })
      return
    }

    // Follow another bus, or change what this connection is sent, without
    // reconnecting.
    if (m.type === 'subscribe') {
      if (m.raw !== undefined) c.raw = parseFlag(m.raw)
      if (m.max_text !== undefined) c.maxText = parseMaxText(m.max_text)
      if (typeof m.bus === 'string' && m.bus !== c.bus?.id) {
        const bus = await resolveBus(auth, c.principal, m.bus)
        if (!bus) {
          send(c, { type: 'error', message: 'bus_not_found' })
          return
        }
        join(c, bus)
        touchDevice(auth, c.principal, bus.id)
        logger.info(`ws subscribed client_id=${c.client_id} bus=${bus.id}`)
      }
      send(c, { type: 'subscribed', bus: c.bus?.id ?? null, raw: c.raw, max_text: c.maxText })
      if (c.bus && c.listen) send(c, { type: 'active_sessions', session_ids: c.bus.state.listActiveSessions() })
      return
    }

    // A device describing itself, for the dashboard. Kept on the connection.
    if (m.type === 'device.state') {
      const { type: _type, ...state } = m
      if (Buffer.byteLength(JSON.stringify(state)) > MAX_DEVICE_STATE_BYTES) {
        send(c, { type: 'error', message: 'device_state_too_large' })
        return
      }
      c.state = state
      return
    }

    const bus = c.bus
    if (!bus) {
      send(c, { type: 'error', message: 'no_bus' })
      return
    }

    if (m.type === 'request_sessions') {
      send(c, { type: 'active_sessions', session_ids: bus.state.listActiveSessions() })
      return
    }

    if (m.type === 'send_message') {
      if (typeof m.content !== 'string' || m.content.length === 0) {
        send(c, { type: 'error', message: 'content_required' })
        return
      }
      const chat_id = typeof m.chat_id === 'string' && m.chat_id ? m.chat_id : `chat_${randomUUID()}`
      const meta = isPlainStringRecord(m.meta) ? sanitizeMetaKeys(m.meta) : undefined
      bus.state.appendMessage(chat_id, {
        direction: 'inbound',
        content: m.content,
        ts: Date.now(),
        client_id: c.client_id,
      })
      bus.emitter.emit('inbound_message', { content: m.content, chat_id, client_id: c.client_id, meta })
      return
    }

    if (m.type === 'permission_verdict') {
      if (typeof m.request_id !== 'string' || (m.behavior !== 'allow' && m.behavior !== 'deny')) {
        send(c, { type: 'error', message: 'invalid_verdict' })
        return
      }
      bus.emitter.emit('permission_verdict', {
        request_id: m.request_id,
        behavior: m.behavior,
        client_id: c.client_id,
      })
      return
    }

    if (m.type === 'set_servo_position') {
      // `angle` (degrees from centre, fractional) is what the robot reads;
      // `position` is accepted from older clients.
      const raw = typeof m.angle === 'number' ? m.angle : m.position
      const angle = typeof raw === 'number' ? raw : Number.NaN
      if (!Number.isFinite(angle) || angle < -90 || angle > 90) {
        send(c, { type: 'error', message: 'invalid_servo_position' })
        return
      }
      const duration =
        typeof m.duration_ms === 'number' && Number.isFinite(m.duration_ms) && m.duration_ms > 0
          ? Math.min(60000, Math.floor(m.duration_ms))
          : 5000
      broadcast(bus, {
        type: 'set_servo_position',
        angle,
        duration_ms: duration,
        by: c.client_id,
        ts: Date.now(),
      })
      return
    }

    if (m.type === 'config_change') {
      const hasDisplayMode = typeof m.display_mode === 'string'
      const hasMotorsDisabled = typeof m.motors_disabled === 'boolean'
      const hasSoundVolume = m.sound_volume !== undefined
      const hasSoundMuted = typeof m.sound_muted === 'boolean'
      if (!hasDisplayMode && !hasMotorsDisabled && !hasSoundVolume && !hasSoundMuted) {
        send(c, { type: 'error', message: 'invalid_config_change' })
        return
      }
      if (
        hasDisplayMode &&
        m.display_mode !== 'face' &&
        m.display_mode !== 'text' &&
        m.display_mode !== 'debug'
      ) {
        send(c, { type: 'error', message: 'invalid_config_change' })
        return
      }
      const volume = hasSoundVolume ? soundVolume(m.sound_volume) : null
      if (hasSoundVolume && volume === null) {
        send(c, { type: 'error', message: 'invalid_config_change' })
        return
      }
      broadcast(bus, {
        type: 'config_change',
        ...(hasDisplayMode ? { display_mode: m.display_mode } : {}),
        ...(hasMotorsDisabled ? { motors_disabled: m.motors_disabled } : {}),
        ...(volume !== null ? { sound_volume: volume } : {}),
        ...(hasSoundMuted ? { sound_muted: m.sound_muted } : {}),
        by: c.client_id,
        ts: Date.now(),
      })
      return
    }

    if (m.type === 'setColor') {
      const key = typeof m.key === 'string' ? m.key : typeof m.name === 'string' ? m.name : ''
      const clampByte = (v: unknown): number => {
        const n = typeof v === 'number' ? v : Number.NaN
        if (!Number.isFinite(n)) return Number.NaN
        return Math.max(0, Math.min(255, Math.round(n)))
      }
      const colorObj = typeof m.color === 'object' && m.color !== null ? (m.color as Record<string, unknown>) : null
      const r = clampByte(colorObj?.r ?? m.r)
      const g = clampByte(colorObj?.g ?? m.g)
      const b = clampByte(colorObj?.b ?? m.b)
      if (!key || !Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
        send(c, { type: 'error', message: 'invalid_set_color' })
        return
      }
      broadcast(bus, { type: 'setColor', key, r, g, b, by: c.client_id, ts: Date.now() })
      return
    }

    if (m.type === 'emit_agent_event') {
      if (typeof m.event !== 'object' || m.event === null || typeof (m.event as { kind?: unknown }).kind !== 'string') {
        send(c, { type: 'error', message: 'invalid_emit_agent_event' })
        return
      }
      touchDevice(auth, c.principal, bus.id)
      publishEvents(
        bus,
        asAgentName(m.agent),
        [
          {
            event: m.event as AgentEvent,
            session_id: typeof m.session_id === 'string' && m.session_id.length > 0 ? m.session_id : undefined,
            turn_id: typeof m.turn_id === 'string' && m.turn_id.length > 0 ? m.turn_id : undefined,
          },
        ],
        { ts: typeof m.ts === 'number' ? m.ts : undefined, device_id: c.principal.device_id },
      )
      return
    }

    // A raw hook payload from another bridge relaying what it received.
    if (m.type === 'emit_raw_hook') {
      if (typeof m.hook_type !== 'string' || m.hook_type.length === 0) {
        send(c, { type: 'error', message: 'invalid_emit_raw_hook' })
        return
      }
      publishRawHook(
        bus,
        {
          agent: typeof m.agent === 'string' ? m.agent : 'simulator',
          hook_type: m.hook_type,
          session_id: typeof m.session_id === 'string' && m.session_id ? m.session_id : undefined,
          ts: typeof m.ts === 'number' ? m.ts : undefined,
          payload: m.payload,
          truncated_bytes: typeof m.truncated_bytes === 'number' ? m.truncated_bytes : undefined,
          device_id: c.principal.device_id,
        },
        config.limits.maxRawBytes,
      )
      return
    }

    send(c, { type: 'error', message: `unknown_type:${m.type}` })
  }

  function reject(socket: import('node:stream').Duplex, status: number, reason: string): void {
    socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
    socket.destroy()
  }

  return (httpServer: HttpServer) => {
    httpServer.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
      if (url.pathname !== WS_PATH) {
        socket.destroy()
        return
      }
      void (async () => {
        const address = clientAddress(req, config.behindProxy)
        const principal =
          auth.redeemTicket(url.searchParams.get('ticket')) ??
          (await auth.authenticate(extractTokenFromHeaders(req) ?? extractTokenFromUrl(req.url)))
        if (!principal) {
          // Slow down anyone guessing keys.
          if (hosted && !allow(`authfail:${address}`, 0.5, 20)) return reject(socket, 429, 'Too Many Requests')
          logger.warn(`ws upgrade rejected: bad token address=${address}`)
          return reject(socket, 401, 'Unauthorized')
        }
        if (hosted) {
          let open = 0
          for (const c of clients) if (c.principal.account === principal.account) open += 1
          if (open >= config.limits.maxConnections) {
            logger.warn(`ws upgrade rejected: too many connections account=${principal.account}`)
            return reject(socket, 429, 'Too Many Requests')
          }
        }
        // An unknown or missing bus still connects, following nothing: the
        // device can then be told which bus to follow.
        const bus = await resolveBus(auth, principal, url.searchParams.get('bus'))
        wss.handleUpgrade(req, socket, head, (ws) => connect(ws, req, principal, bus, url))
      })().catch((err) => {
        logger.error(`ws upgrade failed: ${String(err)}`)
        socket.destroy()
      })
    })
  }
}

export function isPlainStringRecord(value: unknown): value is Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  for (const v of Object.values(value)) {
    if (typeof v !== 'string') return false
  }
  return true
}

export function sanitizeMetaKeys(meta: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(meta)) {
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) out[k] = v
  }
  return out
}
