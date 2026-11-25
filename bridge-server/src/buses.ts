import { EventEmitter } from 'node:events'
import type {
  ChatMessage,
  InboundMessagePayload,
  PendingPermission,
  PermissionVerdictPayload,
} from './types.js'
import type { AgentEventEnvelope, AgentName } from './agent-event.js'

// A bus is one stream of events with its own subscribers and its own memory
// (active sessions, pending permissions). A local bridge has exactly one. A
// hosted bridge has one per (account, bus ID), created the first time
// something publishes or subscribes to it and dropped after it has sat idle.

export interface RawHookMessage {
  type: 'raw_hook'
  agent: AgentName | string
  ts: number
  session_id?: string
  hook_type: string
  /** Left out when the payload was over the size limit. */
  payload?: unknown
  /** Size of the payload that was left out, in bytes of JSON. */
  truncated_bytes?: number
  /** Hosted mode: the device that published it. */
  device_id?: string
}

export interface BusEvents {
  inbound_message: (payload: InboundMessagePayload) => void
  permission_request: (payload: PendingPermission) => void
  permission_verdict: (payload: PermissionVerdictPayload) => void
  permission_resolved: (payload: { request_id: string; behavior: 'allow' | 'deny'; by: 'remote' }) => void
  agent_event: (payload: AgentEventEnvelope) => void
  sessions_changed: (payload: { session_ids: string[] }) => void
  /** A raw hook payload, for the subscribers that asked for them. */
  raw_hook: (payload: RawHookMessage) => void
  /** Arbitrary JSON for every WebSocket client on the bus (robot commands). */
  raw_client_broadcast: (payload: Record<string, unknown>) => void
}

class TypedBus extends EventEmitter {
  emit<E extends keyof BusEvents>(event: E, ...args: Parameters<BusEvents[E]>): boolean {
    return super.emit(event, ...args)
  }
  on<E extends keyof BusEvents>(event: E, listener: BusEvents[E]): this {
    return super.on(event, listener as (...a: unknown[]) => void)
  }
  off<E extends keyof BusEvents>(event: E, listener: BusEvents[E]): this {
    return super.off(event, listener as (...a: unknown[]) => void)
  }
}

// A session is "active" if we've seen a hook event for it within this window.
// Covers cases where SessionEnd is dropped (crash, unclean exit, etc.).
const SESSION_STALE_MS = 10 * 60 * 1000
/** Chat logs are a debugging aid; keep them from growing without bound. */
const MAX_CHAT_MESSAGES = 200
const MAX_CHATS = 50

/** One bus's memory. */
export class BusState {
  private chats = new Map<string, ChatMessage[]>()
  private pendingPermissions = new Map<string, PendingPermission>()
  private sessions = new Map<string, { lastEventAt: number }>()

  appendMessage(chat_id: string, msg: ChatMessage): void {
    const log = this.chats.get(chat_id) ?? []
    log.push(msg)
    if (log.length > MAX_CHAT_MESSAGES) log.splice(0, log.length - MAX_CHAT_MESSAGES)
    this.chats.delete(chat_id)
    this.chats.set(chat_id, log)
    while (this.chats.size > MAX_CHATS) {
      const oldest = this.chats.keys().next().value
      if (oldest === undefined) break
      this.chats.delete(oldest)
    }
  }

  getChat(chat_id: string): ChatMessage[] | undefined {
    return this.chats.get(chat_id)
  }

  listChats(): { chat_id: string; message_count: number; last_ts: number }[] {
    return [...this.chats.entries()].map(([chat_id, msgs]) => ({
      chat_id,
      message_count: msgs.length,
      last_ts: msgs[msgs.length - 1]?.ts ?? 0,
    }))
  }

  addPendingPermission(p: Omit<PendingPermission, 'opened_at'>): PendingPermission {
    const entry: PendingPermission = { ...p, opened_at: Date.now() }
    this.pendingPermissions.set(p.request_id, entry)
    return entry
  }

  resolvePendingPermission(request_id: string): PendingPermission | undefined {
    const entry = this.pendingPermissions.get(request_id)
    this.pendingPermissions.delete(request_id)
    return entry
  }

  getPendingPermission(request_id: string): PendingPermission | undefined {
    return this.pendingPermissions.get(request_id)
  }

  listPendingPermissions(): PendingPermission[] {
    return [...this.pendingPermissions.values()]
  }

  /** Returns true if the active-sessions list changed as a result of this call. */
  trackSession(session_id: string): boolean {
    if (!session_id) return false
    const existed = this.sessions.has(session_id)
    this.sessions.set(session_id, { lastEventAt: Date.now() })
    return !existed
  }

  endSession(session_id: string): boolean {
    if (!session_id) return false
    return this.sessions.delete(session_id)
  }

  listActiveSessions(): string[] {
    const now = Date.now()
    for (const [id, info] of this.sessions) {
      if (now - info.lastEventAt > SESSION_STALE_MS) this.sessions.delete(id)
    }
    return [...this.sessions.keys()]
  }
}

export interface Bus {
  /** `account/id`: unique across the whole server. */
  key: string
  account: string
  id: string
  emitter: TypedBus
  state: BusState
  /** Epoch ms of the last publish or subscribe. */
  lastUsed: number
}

export const LOCAL_ACCOUNT = 'local'
export const LOCAL_BUS_ID = 'local'

const BUS_IDLE_MS = 10 * 60 * 1000

const buses = new Map<string, Bus>()
const createdHooks: ((bus: Bus) => void)[] = []
/** Asked before an idle bus is dropped; a true answer keeps it. */
let inUse: (bus: Bus) => boolean = () => false

/** Called for every bus as it is created, so listeners can attach to it. */
export function onBusCreated(fn: (bus: Bus) => void): void {
  createdHooks.push(fn)
  for (const bus of buses.values()) fn(bus)
}

export function setBusInUseCheck(fn: (bus: Bus) => boolean): void {
  inUse = fn
}

export function busKey(account: string, id: string): string {
  return `${account}/${id}`
}

/** The live bus for (account, id), created if this is its first use. */
export function getBus(account: string, id: string): Bus {
  const key = busKey(account, id)
  let bus = buses.get(key)
  if (!bus) {
    const emitter = new TypedBus()
    emitter.setMaxListeners(50)
    bus = { key, account, id, emitter, state: new BusState(), lastUsed: Date.now() }
    buses.set(key, bus)
    for (const fn of createdHooks) fn(bus)
  }
  bus.lastUsed = Date.now()
  return bus
}

/** The live bus if it exists; does not create one. */
export function peekBus(account: string, id: string): Bus | undefined {
  return buses.get(busKey(account, id))
}

/** Forget a bus's live state (it was deleted, or has gone idle). */
export function dropBus(account: string, id: string): void {
  const bus = buses.get(busKey(account, id))
  if (!bus) return
  bus.emitter.removeAllListeners()
  buses.delete(bus.key)
}

/** The one bus of a local bridge. */
export function localBus(): Bus {
  return getBus(LOCAL_ACCOUNT, LOCAL_BUS_ID)
}

export function liveBusCount(): number {
  return buses.size
}

const sweep = setInterval(() => {
  const cutoff = Date.now() - BUS_IDLE_MS
  for (const bus of buses.values()) {
    if (bus.account === LOCAL_ACCOUNT) continue
    if (bus.lastUsed < cutoff && !inUse(bus)) dropBus(bus.account, bus.id)
  }
}, 60_000)
sweep.unref()
