import { randomBytes } from 'node:crypto'
import type { DeviceKind } from './types.js'

// Pairing gives a device with no keyboard (a robot) its key without anyone
// typing one:
//
//   1. The device asks to pair and gets a pairing ID (its own secret) and a
//      short code to show.
//   2. A signed-in person types the code into the dashboard, which claims it:
//      the server makes the device and its key.
//   3. The device, polling with its pairing ID, collects the key once.
//
// Pairings live in memory for ten minutes. A restart loses the ones under way.

const PAIRING_MS = 10 * 60_000
export const POLL_INTERVAL_S = 3
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'
const CODE_LENGTH = 8
const MAX_PENDING = 5_000

export interface PairingResult {
  device_id: string
  key: string
  bus: string | null
  name: string
}

interface Pairing {
  id: string
  code: string
  kind: DeviceKind
  model?: string
  name?: string
  expires: number
  result?: PairingResult
}

const byId = new Map<string, Pairing>()
const byCode = new Map<string, Pairing>()

function prune(): void {
  const now = Date.now()
  for (const pairing of byId.values()) {
    if (pairing.expires < now) {
      byId.delete(pairing.id)
      byCode.delete(pairing.code)
    }
  }
}

function newCode(): string {
  for (;;) {
    const bytes = randomBytes(CODE_LENGTH)
    let code = ''
    for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length]
    if (!byCode.has(code)) return code
  }
}

/** `ABCD-EFGH`, as shown to a person. */
export function displayCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`
}

/** What a person typed, back to the stored form. */
export function normalizeCode(raw: unknown): string {
  return typeof raw === 'string' ? raw.toUpperCase().replace(/[^A-Z0-9]/g, '') : ''
}

export function startPairing(device: { kind: DeviceKind; model?: string; name?: string }): {
  pairing_id: string
  user_code: string
  expires_in: number
  interval: number
} | null {
  prune()
  if (byId.size >= MAX_PENDING) return null
  const pairing: Pairing = {
    id: `pair_${randomBytes(24).toString('hex')}`,
    code: newCode(),
    kind: device.kind,
    model: device.model,
    name: device.name,
    expires: Date.now() + PAIRING_MS,
  }
  byId.set(pairing.id, pairing)
  byCode.set(pairing.code, pairing)
  return {
    pairing_id: pairing.id,
    user_code: displayCode(pairing.code),
    expires_in: PAIRING_MS / 1000,
    interval: POLL_INTERVAL_S,
  }
}

/** The device waiting behind a code, if the code is good and not yet used. */
export function findPairing(code: string): { kind: DeviceKind; model?: string; name?: string } | null {
  prune()
  const pairing = byCode.get(code)
  if (!pairing || pairing.result) return null
  return { kind: pairing.kind, model: pairing.model, name: pairing.name }
}

/** Attach the new device's key to a pairing, for the device to collect. */
export function completePairing(code: string, result: PairingResult): boolean {
  const pairing = byCode.get(code)
  if (!pairing || pairing.result || pairing.expires < Date.now()) return false
  pairing.result = result
  // Give the device a little longer to come and get it.
  pairing.expires = Math.max(pairing.expires, Date.now() + 2 * 60_000)
  return true
}

/**
 * The device asking whether it has been claimed. The key is handed over
 * exactly once; after that the pairing is gone.
 */
export function pollPairing(pairing_id: unknown): 'unknown' | 'pending' | PairingResult {
  prune()
  const pairing = typeof pairing_id === 'string' ? byId.get(pairing_id) : undefined
  if (!pairing) return 'unknown'
  if (!pairing.result) return 'pending'
  byId.delete(pairing.id)
  byCode.delete(pairing.code)
  return pairing.result
}
