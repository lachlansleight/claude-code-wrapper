import type { Authenticator } from './auth.js'
import { getBus, localBus, peekBus, type Bus } from './buses.js'
import type { Principal } from './types.js'

/**
 * The bus a principal is asking for. A local bridge has one bus, whatever
 * was asked for. On a hosted bridge the bus must belong to the principal's
 * account; null if it wasn't named or doesn't exist.
 */
export async function resolveBus(
  auth: Authenticator,
  principal: Principal,
  busId: string | null | undefined,
): Promise<Bus | null> {
  if (auth.mode === 'local') return localBus()
  if (!busId) return null
  // A live bus was checked against the store when it was created, and is
  // dropped the moment its record is deleted.
  const live = peekBus(principal.account, busId)
  if (live) {
    live.lastUsed = Date.now()
    return live
  }
  const record = await auth.store!.getBus(principal.account, busId)
  return record ? getBus(principal.account, busId) : null
}

const lastTouch = new Map<string, number>()

/** Record that a device was just here, at most once a minute per device. */
export function touchDevice(auth: Authenticator, principal: Principal, busId: string | null): void {
  if (principal.kind !== 'device' || !principal.device_id || !auth.store) return
  const key = `${principal.account}/${principal.device_id}/${busId ?? ''}`
  const now = Date.now()
  if (now - (lastTouch.get(key) ?? 0) < 60_000) return
  lastTouch.set(key, now)
  if (lastTouch.size > 20_000) lastTouch.clear()
  void auth.store
    .updateDevice(principal.account, principal.device_id, {
      last_seen_at: now,
      ...(busId ? { last_bus: busId } : {}),
    })
    .catch(() => undefined)
}
