// Talking to the bridge that served this page: its JSON API, and the live
// feed of one bus over WebSocket.

export interface ServerConfig {
  version: string
  mode: 'local' | 'hosted'
  /** How people prove who they are: the bridge token, a pasted token, or Firebase. */
  auth: 'local' | 'file' | 'firebase'
  firebase?: Record<string, string>
}

export interface Bus {
  id: string
  name: string
  created_at: number
}

export type DeviceKind = 'robot' | 'app' | 'agent' | 'tool'

/** What a device says about itself (`device.state`). All of it is optional. */
export interface DeviceState {
  name?: string
  kind?: DeviceKind
  model?: string
  fw?: string
  bus?: string | null
  display_mode?: 'face' | 'text' | 'debug'
  motors_disabled?: boolean
  /** Speaker volume, 0..100. Only a robot with a speaker reports it. */
  sound_volume?: number
  sound_muted?: boolean
  /** The face preset it is running right now: an ID, or "builtin". */
  preset?: string
  preset_version?: number
}

/** A face preset, without its content. */
export interface Preset {
  id: string
  name: string
  version: number
  created_at: number
  updated_at: number
  /** The devices given it. */
  devices: string[]
}

/** What `GET /api/presets` answers. */
export interface PresetList {
  presets: Preset[]
  /** The preset compiled into every device, which a device given none runs. */
  builtin: { id: 'builtin'; name: string; version: 0; devices: string[] }
  /** How many presets an account may keep. */
  max: number
}

export const BUILTIN_PRESET = 'builtin'


export interface Device {
  id: string
  name: string
  kind: DeviceKind
  model?: string
  created_at: number
  last_seen_at?: number
  last_bus?: string
  online: boolean
  bus: string | null
  client_id?: string
  address?: string
  state?: DeviceState
  /** The face preset it was given; none means the built-in. */
  preset?: string
  /** What it last said it runs, when it last asked. */
  preset_running?: { id: string; version: number; at: number }
  /** A version of its preset that it refused, and why. */
  preset_error?: { id: string; version: number; reason: string; at: number }
}

export interface Client {
  client_id: string
  device_id?: string
  address: string
  user_agent: string
  connected_at: number
  bus: string | null
  state?: DeviceState
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    /** What the bridge said was wrong, when it says (a preset it won't take). */
    readonly reason?: string,
  ) {
    super(code)
  }
}

let getToken: () => Promise<string | null> = async () => null

/** Who to ask for the credential each request carries. */
export function setTokenSource(source: () => Promise<string | null>): void {
  getToken = source
}

export async function fetchConfig(): Promise<ServerConfig> {
  const res = await fetch('/api/config')
  if (!res.ok) throw new ApiError(res.status, 'config_unavailable')
  return (await res.json()) as ServerConfig
}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const token = await getToken()
  const res = await fetch(path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let data: unknown = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    // Not JSON: leave it null.
  }
  if (!res.ok) {
    const { error: code, reason } = (data ?? {}) as { error?: unknown; reason?: unknown }
    throw new ApiError(
      res.status,
      typeof code === 'string' ? code : `http_${res.status}`,
      typeof reason === 'string' ? reason : undefined,
    )
  }
  return data as T
}

/** Add `?bus=` to a bus-scoped path. */
export function onBus(path: string, bus: string): string {
  return `${path}${path.includes('?') ? '&' : '?'}bus=${encodeURIComponent(bus)}`
}

/** Send one message to one device or connection. */
export function sendTo(id: string, message: Record<string, unknown>): Promise<unknown> {
  return api('POST', `/api/clients/${encodeURIComponent(id)}/send`, message)
}

const ERRORS: Record<string, string> = {
  unauthorized: 'That sign-in is no longer valid. Sign in again.',
  sign_in_required: 'Only a signed-in person can do that.',
  bus_not_found: 'That bus no longer exists.',
  device_not_found: 'That device no longer exists.',
  code_not_found: "That code isn't waiting. Check it, or restart pairing on the device for a new one.",
  too_many_buses: 'This account has as many buses as it can have.',
  too_many_devices: 'This account has as many devices as it can have. Remove one first.',
  rate_limited: 'Too many tries. Wait a minute and try again.',
  offline: "It isn't connected right now, so it didn't get that.",
  not_available_in_local_mode: "This bridge runs for one person, so it doesn't have that.",
  preset_not_found: 'That preset no longer exists.',
  version_not_found: 'That version of the preset is not there.',
  too_many_presets: 'This account has as many presets as it can have. Delete one first.',
  stale: 'The preset was saved somewhere else since this page loaded it. Reload and try again.',
  invalid_preset: "The bridge wouldn't take that as a preset.",
}

export function explain(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'invalid_preset' && err.reason) return `The bridge wouldn't take that as a preset: ${err.reason}.`
    if (err.status === 413) return 'That is more than a preset may hold.'
    return ERRORS[err.code] ?? `The bridge said: ${err.code.replace(/_/g, ' ')}.`
  }
  return "Couldn't reach the bridge."
}

export type FeedStatus = 'connecting' | 'live' | 'offline'

/**
 * Follow one bus. Calls `onMessage` with each frame and `onStatus` as the
 * connection comes and goes; reconnects on its own. Returns a function that
 * stops it.
 */
export function openFeed(
  bus: string,
  onMessage: (message: Record<string, unknown>) => void,
  onStatus: (status: FeedStatus) => void,
): () => void {
  let stopped = false
  let socket: WebSocket | null = null
  let pinger: number | undefined
  let retry: number | undefined
  let failures = 0

  const connect = async (): Promise<void> => {
    if (stopped) return
    onStatus('connecting')
    try {
      // A ticket, not the credential itself, goes in the WebSocket's address.
      const { ticket } = await api<{ ticket: string }>('POST', '/api/ws-ticket')
      if (stopped) return
      const url = new URL('/ws', location.href)
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
      url.searchParams.set('ticket', ticket)
      url.searchParams.set('bus', bus)
      url.searchParams.set('max_text', '400')
      const ws = new WebSocket(url)
      socket = ws
      ws.onopen = () => {
        failures = 0
        onStatus('live')
        pinger = window.setInterval(() => ws.readyState === WebSocket.OPEN && ws.send('{"type":"ping"}'), 25_000)
      }
      ws.onmessage = (e) => {
        try {
          onMessage(JSON.parse(String(e.data)) as Record<string, unknown>)
        } catch {
          // Not JSON: nothing to show.
        }
      }
      ws.onclose = () => {
        window.clearInterval(pinger)
        if (socket === ws) socket = null
        again()
      }
    } catch {
      again()
    }
  }

  const again = (): void => {
    if (stopped) return
    onStatus('offline')
    failures += 1
    retry = window.setTimeout(() => void connect(), Math.min(15_000, 1000 * 2 ** Math.min(failures - 1, 4)))
  }

  void connect()
  return () => {
    stopped = true
    window.clearInterval(pinger)
    window.clearTimeout(retry)
    socket?.close()
  }
}
