import type { Bus, RawHookMessage } from './buses.js'
import type { ParsedEvent } from './adapters/index.js'
import type { AgentEvent, AgentEventEnvelope, AgentName } from './agent-event.js'

// The one way an event gets onto a bus, whichever door it came in by: a hook
// POST, pre-parsed events over HTTP, or a WebSocket client (the simulator,
// or another bridge relaying its own events).

const AGENT_NAMES = new Set<string>(['claude', 'cursor', 'codex', 'opencode', 'simulator'])

export function asAgentName(raw: unknown): AgentName {
  return typeof raw === 'string' && AGENT_NAMES.has(raw) ? (raw as AgentName) : 'simulator'
}

function isEvent(value: unknown): value is AgentEvent {
  return typeof value === 'object' && value !== null && typeof (value as { kind?: unknown }).kind === 'string'
}

export interface PublishOptions {
  /** For events that don't name their own session. */
  session_id?: string
  /** Shown on events with no session at all, without counting as a session. */
  placeholder_session_id?: string
  /** Epoch ms the events happened; now if left out or implausible. */
  ts?: number
  /** Hosted mode: the device publishing. */
  device_id?: string
}

/** A timestamp from a client is kept only if it is close to now. */
function saneTimestamp(ts: number | undefined): number {
  const now = Date.now()
  return typeof ts === 'number' && Number.isFinite(ts) && Math.abs(now - ts) < 5 * 60_000 ? ts : now
}

/**
 * Put events on a bus: keep its session list and pending permissions in
 * step, then tell its subscribers.
 */
export function publishEvents(bus: Bus, agent: AgentName, items: ParsedEvent[], opts: PublishOptions = {}): void {
  bus.lastUsed = Date.now()
  const ts = saneTimestamp(opts.ts)
  let sessionsChanged = false

  for (const item of items) {
    if (!isEvent(item.event)) continue
    const tracked = item.session_id ?? opts.session_id
    if (tracked) {
      const changed =
        item.event.kind === 'session.ended' ? bus.state.endSession(tracked) : bus.state.trackSession(tracked)
      sessionsChanged ||= changed
    }
    const session_id = tracked ?? opts.placeholder_session_id

    if (item.event.kind === 'permission.requested') {
      const entry = bus.state.addPendingPermission({
        request_id: item.event.request_id,
        activity: item.event.activity,
        description: item.event.description,
      })
      bus.emitter.emit('permission_request', entry)
    } else if (item.event.kind === 'permission.resolved') {
      bus.state.resolvePendingPermission(item.event.request_id)
      bus.emitter.emit('permission_resolved', {
        request_id: item.event.request_id,
        behavior: item.event.decision,
        by: 'remote',
      })
    }

    const envelope: AgentEventEnvelope = {
      type: 'agent_event',
      agent,
      ts,
      session_id,
      turn_id: item.turn_id,
      event: item.event,
      ...(opts.device_id ? { device_id: opts.device_id } : {}),
    }
    bus.emitter.emit('agent_event', envelope)
  }

  if (sessionsChanged) announceSessions(bus)
}

export function announceSessions(bus: Bus): void {
  bus.emitter.emit('sessions_changed', { session_ids: bus.state.listActiveSessions() })
}

const rawInterest: ((bus: Bus) => boolean)[] = []

/** Register something that may want raw hook payloads from a bus. */
export function addRawInterest(fn: (bus: Bus) => boolean): void {
  rawInterest.push(fn)
}

/** Whether anything is listening for raw hook payloads on this bus. */
export function wantsRaw(bus: Bus): boolean {
  return rawInterest.some((fn) => fn(bus))
}

/**
 * Put a raw hook payload on a bus, for the subscribers that asked for them.
 * A payload over `maxBytes` is announced without its contents.
 */
export function publishRawHook(
  bus: Bus,
  hook: {
    agent: string
    hook_type: string
    session_id?: string
    ts?: number
    payload?: unknown
    /** Set by a relay that already left an oversized payload out. */
    truncated_bytes?: number
    device_id?: string
  },
  maxBytes: number,
): void {
  // Payloads can be megabytes: don't even measure one nobody wants.
  if (!wantsRaw(bus)) return
  bus.lastUsed = Date.now()
  const message: RawHookMessage = {
    type: 'raw_hook',
    agent: hook.agent,
    ts: saneTimestamp(hook.ts),
    ...(hook.session_id ? { session_id: hook.session_id } : {}),
    hook_type: hook.hook_type,
    ...(hook.device_id ? { device_id: hook.device_id } : {}),
  }
  if (typeof hook.truncated_bytes === 'number' && hook.payload === undefined) {
    message.truncated_bytes = hook.truncated_bytes
  } else {
    const bytes = Buffer.byteLength(JSON.stringify(hook.payload ?? null))
    if (bytes > maxBytes) message.truncated_bytes = bytes
    else message.payload = hook.payload ?? null
  }
  bus.emitter.emit('raw_hook', message)
}

/** The session a native hook payload belongs to, whatever the agent calls it. */
export function sessionIdOf(payload: unknown): string | undefined {
  const p = (payload ?? {}) as Record<string, unknown>
  for (const key of ['session_id', 'sessionId', 'sessionID', 'conversation_id']) {
    if (typeof p[key] === 'string' && p[key]) return p[key] as string
  }
  return undefined
}

/**
 * Shorten every long string inside a value, for clients that can't take big
 * frames (the robot's WebSocket library drops the connection above 15 KB).
 */
export function trimText<T>(value: T, max: number): T {
  if (typeof value === 'string') {
    return (value.length > max ? value.slice(0, Math.max(0, max - 1)) + '…' : value) as T
  }
  if (Array.isArray(value)) return value.map((v) => trimText(v, max)) as T
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) out[k] = trimText(v, max)
    return out as T
  }
  return value
}
