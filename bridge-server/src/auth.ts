import { randomBytes } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { LOCAL_ACCOUNT } from './buses.js'
import { DEVICE_KEY_PREFIX, hashKey, type Store, type UserVerifier } from './store.js'
import type { BridgeConfig, BridgeMode, Principal } from './types.js'

export function extractTokenFromHeaders(req: IncomingMessage): string | null {
  const auth = req.headers['authorization']
  if (typeof auth === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim())
    if (match) return match[1]!.trim()
  }
  const xToken = req.headers['x-bridge-token']
  if (typeof xToken === 'string') return xToken.trim()
  return null
}

export function extractTokenFromUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null
  try {
    const url = new URL(rawUrl, 'http://localhost')
    return url.searchParams.get('token')
  } catch {
    return null
  }
}

export function isValidToken(provided: string | null, expected: string): boolean {
  if (!provided || !expected) return false
  if (provided.length !== expected.length) return false
  let mismatch = 0
  for (let i = 0; i < expected.length; i++) {
    mismatch |= provided.charCodeAt(i) ^ expected.charCodeAt(i)
  }
  return mismatch === 0
}

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

export function isLoopback(req: IncomingMessage): boolean {
  return LOOPBACK_ADDRESSES.has(req.socket.remoteAddress ?? '')
}

/**
 * Local mode only: hook POSTs from this machine are accepted without a token.
 * Claude Code's HTTP hooks can only put allow-listed environment variables in
 * headers, so requiring a token would mean shell setup for every user (the
 * sultana plugin sends none).
 *
 * Web pages open in a local browser must not be able to forge hooks, so the
 * request must be JSON and carry no Origin header: browsers always send
 * Origin on cross-origin POSTs, and can't send JSON cross-origin without a
 * CORS preflight. Requests from other machines still need the token.
 *
 * A hosted bridge must never use this. It sits behind a reverse proxy on the
 * same machine, so every request from the internet arrives from 127.0.0.1.
 */
export function isTrustedLocalHook(req: IncomingMessage): boolean {
  if (!isLoopback(req)) return false
  if (req.headers.origin !== undefined) return false
  const contentType = String(req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase()
  return contentType === 'application/json'
}

/** The address a request came from, proxy headers honoured only if configured. */
export function clientAddress(req: IncomingMessage, behindProxy: boolean): string {
  if (behindProxy) {
    const forwarded = req.headers['x-forwarded-for']
    const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim()
    if (first) return first.replace(/^::ffff:/, '')
  }
  return (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '')
}

// ---------------------------------------------------------------------------

export const LOCAL_PRINCIPAL: Principal = { account: LOCAL_ACCOUNT, kind: 'local', manage: true }

const KEY_CACHE_MS = 60_000
const TICKET_MS = 30_000

/**
 * Turns a token into a Principal. Local mode knows one token, BRIDGE_TOKEN.
 * Hosted mode knows device keys (looked up in the store by hash) and
 * people's sign-in tokens (checked by the verifier).
 */
export class Authenticator {
  readonly mode: BridgeMode
  private keyCache = new Map<string, { principal: Principal | null; expires: number }>()
  private tickets = new Map<string, { principal: Principal; expires: number }>()

  constructor(
    private config: BridgeConfig,
    /** Hosted mode's account store; undefined in local mode. */
    readonly store: Store | undefined,
    private verifier: UserVerifier | undefined,
  ) {
    this.mode = config.mode
  }

  async authenticate(token: string | null): Promise<Principal | null> {
    if (!token) return null
    if (this.mode === 'local') {
      return isValidToken(token, this.config.token) ? LOCAL_PRINCIPAL : null
    }
    if (token.startsWith(DEVICE_KEY_PREFIX)) return this.authenticateDevice(token)
    const account = await this.verifier?.verify(token).catch(() => null)
    return account ? { account, kind: 'user', manage: true } : null
  }

  private async authenticateDevice(key: string): Promise<Principal | null> {
    const hash = hashKey(key)
    const cached = this.keyCache.get(hash)
    if (cached && cached.expires > Date.now()) return cached.principal
    const found = await this.store!.findDeviceByKeyHash(hash)
    const principal: Principal | null = found
      ? { account: found.account, kind: 'device', device_id: found.device_id, manage: false }
      : null
    this.keyCache.set(hash, { principal, expires: Date.now() + KEY_CACHE_MS })
    if (this.keyCache.size > 10_000) this.keyCache.clear()
    return principal
  }

  /** A revoked device's key must stop working at once, not when the cache expires. */
  forgetDevice(account: string, device_id: string): void {
    for (const [hash, entry] of this.keyCache) {
      if (entry.principal?.account === account && entry.principal.device_id === device_id) {
        this.keyCache.delete(hash)
      }
    }
  }

  /**
   * A single-use ticket for opening a WebSocket. Browsers can't set headers on
   * a WebSocket, and a sign-in token shouldn't go in a URL that gets logged.
   */
  issueTicket(principal: Principal): { ticket: string; expires_in: number } {
    const now = Date.now()
    for (const [t, entry] of this.tickets) if (entry.expires < now) this.tickets.delete(t)
    const ticket = `wst_${randomBytes(18).toString('hex')}`
    this.tickets.set(ticket, { principal, expires: now + TICKET_MS })
    return { ticket, expires_in: TICKET_MS / 1000 }
  }

  redeemTicket(ticket: string | null): Principal | null {
    if (!ticket) return null
    const entry = this.tickets.get(ticket)
    if (!entry) return null
    this.tickets.delete(ticket)
    return entry.expires >= Date.now() ? entry.principal : null
  }
}
