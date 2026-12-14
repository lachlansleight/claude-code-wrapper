import type { Limits } from './types.js'

/** Local mode: one trusted person, so only the body size is bounded. */
export const LOCAL_LIMITS: Limits = {
  maxBuses: 1,
  maxDevices: Number.POSITIVE_INFINITY,
  maxConnections: Number.POSITIVE_INFINITY,
  messagesPerSecond: Number.POSITIVE_INFINITY,
  // Claude's PostToolUse payloads include the tool's input and output, which
  // can be large (a big file write); the sultana plugin sends them unfiltered.
  maxHookBytes: 16_000_000,
  maxRawBytes: 16_000_000,
  // A local bridge keeps no presets; these only bound a request body.
  maxPresets: 0,
  maxPresetBytes: 512_000,
}

export const HOSTED_LIMITS: Limits = {
  maxBuses: 10,
  maxDevices: 20,
  maxConnections: 20,
  messagesPerSecond: 50,
  maxHookBytes: 4_000_000,
  maxRawBytes: 1_048_576,
  maxPresets: 20,
  // Under Firestore's 1 MiB document, which holds one version of a preset.
  maxPresetBytes: 512_000,
}

/** A token bucket: `rate` per second on average, bursts up to `burst`. */
export class RateLimiter {
  private tokens: number
  private last = Date.now()

  constructor(
    private rate: number,
    private burst: number,
  ) {
    this.tokens = burst
  }

  /** True if this one is allowed. */
  take(): boolean {
    if (!Number.isFinite(this.rate)) return true
    const now = Date.now()
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.last) / 1000) * this.rate)
    this.last = now
    if (this.tokens < 1) return false
    this.tokens -= 1
    return true
  }
}

const keyed = new Map<string, { limiter: RateLimiter; used: number }>()

/** A rate limit shared by everything that passes the same key. */
export function allow(key: string, rate: number, burst: number): boolean {
  let entry = keyed.get(key)
  if (!entry) {
    entry = { limiter: new RateLimiter(rate, burst), used: Date.now() }
    keyed.set(key, entry)
  }
  entry.used = Date.now()
  return entry.limiter.take()
}

const sweep = setInterval(() => {
  const cutoff = Date.now() - 10 * 60_000
  for (const [key, entry] of keyed) if (entry.used < cutoff) keyed.delete(key)
}, 60_000)
sweep.unref()
