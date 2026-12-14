import type { ActivityRef } from './agent-event.js'

export type Direction = 'inbound' | 'outbound'

export interface ChatMessage {
  direction: Direction
  content: string
  ts: number
  client_id?: string
}

export interface PendingPermission {
  request_id: string
  activity?: ActivityRef
  description?: string
  opened_at: number
}

export interface InboundMessagePayload {
  content: string
  chat_id: string
  client_id: string
  meta?: Record<string, string>
}

export interface PermissionVerdictPayload {
  request_id: string
  behavior: 'allow' | 'deny'
  client_id: string
}

/**
 * `local`: one person's bridge, as the Mac app runs it. One bus, no accounts,
 * BRIDGE_TOKEN. `hosted`: a shared server with accounts and many buses.
 */
export type BridgeMode = 'local' | 'hosted'

/** Where accounts, buses and device keys come from. */
export type AuthKind = 'local' | 'file' | 'firebase'

export interface Limits {
  /** Buses one account may own. */
  maxBuses: number
  /** Devices one account may register. */
  maxDevices: number
  /** WebSocket connections one account may hold open at once. */
  maxConnections: number
  /** Messages a WebSocket client may send per second, averaged. */
  messagesPerSecond: number
  /** Largest hook POST body, in bytes. */
  maxHookBytes: number
  /** Largest raw hook payload passed on to subscribers, in bytes of JSON. */
  maxRawBytes: number
  /** Face presets one account may keep. */
  maxPresets: number
  /** Largest face preset, in bytes of JSON. */
  maxPresetBytes: number
}

export interface UpstreamConfig {
  /** The hosted bridge, as http(s):// or ws(s)://. */
  url: string
  /** The bus there to publish to. */
  bus: string
  /** This device's key on the hosted bridge. */
  key: string
  /** Forward raw hook payloads as well as agent events. */
  raw: boolean
}

export interface BridgeConfig {
  mode: BridgeMode
  auth: AuthKind
  /** Local mode's shared secret. Empty in hosted mode. */
  token: string
  host: string
  port: number
  logFile?: string
  /** Directory for per-turn hook logs, or undefined to not write them. */
  turnLogDir?: string
  /** Requests arrive through a reverse proxy: take client addresses from X-Forwarded-For. */
  behindProxy: boolean
  /** The `file` auth provider's accounts file. */
  accountsFile?: string
  /** Relay everything published on the local bus to a bus on a hosted bridge. */
  upstream?: UpstreamConfig
  limits: Limits
  /** Running as an app's child process: report status as JSON lines on stdout. */
  managed: boolean
}

/** Who a request or connection is acting as. */
export interface Principal {
  /** Account ID. Always `local` in local mode. */
  account: string
  /**
   * `local`: holder of BRIDGE_TOKEN. `device`: a device key. `user`: a person
   * signed in to the dashboard.
   */
  kind: 'local' | 'device' | 'user'
  device_id?: string
  /** May create, rename and delete buses and devices. */
  manage: boolean
}

export type DeviceKind = 'robot' | 'app' | 'agent' | 'tool'

export interface BusRecord {
  id: string
  name: string
  created_at: number
}

export interface DeviceRecord {
  id: string
  name: string
  kind: DeviceKind
  model?: string
  created_at: number
  last_seen_at?: number
  /** The bus it most recently subscribed or published to. */
  last_bus?: string
  /** The face preset it has been given, by ID. Absent for the built-in. */
  preset?: string
  /** The preset it last said it was running ("builtin", version 0, for the built-in). */
  preset_running?: { id: string; version: number; at: number }
  /** A preset it tried and refused, until it runs what it was given. */
  preset_error?: { id: string; version: number; reason: string; at: number }
}

/** A face preset, without its content. */
export interface PresetRecord {
  id: string
  name: string
  /** 1 when made; one more after each save that changed the content. */
  version: number
  /** SHA-256 of the content, to tell a save that changes nothing. */
  content_hash: string
  created_at: number
  updated_at: number
}

/** What a device's record may be changed to. `null` clears a field. */
export interface DevicePatch {
  name?: string
  model?: string
  last_seen_at?: number
  last_bus?: string
  preset?: string | null
  preset_running?: DeviceRecord['preset_running']
  preset_error?: DeviceRecord['preset_error'] | null
}

export const VERSION = '0.4.0'
