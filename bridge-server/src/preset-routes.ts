// Face presets over HTTP (hosted mode only):
//
//   /api/presets...            a signed-in person keeping their presets
//   /api/device/preset/...     a device asking which it should run, and
//                              fetching it compiled
//
// A device is never pushed a preset. It asks on start-up; when a preset it
// was given is saved, or it is given another, it is sent
// `device.preset_changed` and asks again. docs/FACE_PRESETS.md; the design is
// docs/archive/face-presets/PLAN.md, §4.

import { createHash } from 'node:crypto'
import { HttpError } from './http-error.js'
import { allow } from './limits.js'
import { logger } from './logger.js'
import { BLOB_FORMATS, compilePreset } from './presets/blob.js'
import { BUILTIN_PRESET_ID, BUILTIN_PRESET_NAME, builtinPreset } from './presets/builtin.js'
import { validatePreset } from './presets/validate.js'
import { cleanName, type SaveResult, type Store, type StoredPreset } from './store.js'
import type { DevicePatch, Limits, PresetRecord, Principal } from './types.js'
import { sendToClient } from './ws.js'

export interface PresetRouteContext {
  method: string
  path: string
  url: URL
  who: Principal
  store: Store
  limits: Limits
  body: (maxBytes?: number) => Promise<unknown>
  json: (status: number, payload: unknown) => void
  bytes: (status: number, payload: Uint8Array, headers: Record<string, string>) => void
}

/** Tell devices that are connected to ask again which preset they should run. */
export function nudgeDevices(account: string, deviceIds: readonly string[]): void {
  for (const id of deviceIds) sendToClient(account, id, { type: 'device.preset_changed' })
}

// --- Content ---------------------------------------------------------------

/** JSON with every object's keys in order, so equal documents give equal text. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    const o = value as Record<string, unknown>
    const keys = Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function contentHash(content: unknown): string {
  return createHash('sha256').update(canonical(content)).digest('hex')
}

/** `content` if it is a preset; otherwise a 400 that says why. */
function requirePreset(content: unknown, json: PresetRouteContext['json']): boolean {
  const reason = validatePreset(content)
  if (!reason) return true
  json(400, { error: 'invalid_preset', reason })
  return false
}

// --- Blobs -----------------------------------------------------------------

// A compiled preset is the same every time, so it is made once per version
// and format. A few are kept: a save is followed by each device fetching it.
const blobs = new Map<string, Uint8Array>()
const MAX_CACHED_BLOBS = 64

function blobFor(account: string, stored: StoredPreset, format: number): Uint8Array {
  const key = `${account}/${stored.preset.id}@${stored.version}/${format}`
  let blob = blobs.get(key)
  if (!blob) {
    blob = compilePreset(stored.content, { id: stored.preset.id, version: stored.version, format })
    if (blobs.size >= MAX_CACHED_BLOBS) blobs.delete(blobs.keys().next().value as string)
    blobs.set(key, blob)
  }
  return blob
}

const blobCrc = (blob: Uint8Array) => new DataView(blob.buffer, blob.byteOffset).getUint32(12, true)

// --- What a device should run ------------------------------------------------

const PRESET_NAME = /^[a-z0-9_]{1,23}$/

/** A `{ id, version }` a device sent, or null if it is not one. */
function presetRef(value: unknown): { id: string; version: number } | null {
  if (typeof value !== 'object' || value === null) return null
  const { id, version } = value as { id?: unknown; version?: unknown }
  if (typeof id !== 'string' || !PRESET_NAME.test(id)) return null
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) return null
  return { id, version }
}

/** The preset a device has been given, compiled; null for the built-in. */
async function assigned(
  c: PresetRouteContext,
  deviceId: string,
  format: number,
): Promise<{ stored: StoredPreset; blob: Uint8Array } | null> {
  const device = await c.store.getDevice(c.who.account, deviceId)
  if (!device) throw new HttpError(404, 'device_not_found')
  if (!device.preset) return null
  const stored = await c.store.getPreset(c.who.account, device.preset)
  // Given a preset that has since gone: the built-in, until it is given another.
  if (!stored) return null
  if (!BLOB_FORMATS.includes(format)) throw new HttpError(409, 'format_not_supported')
  try {
    return { stored, blob: blobFor(c.who.account, stored, format) }
  } catch (err) {
    // Stored before a rule it now breaks. The device keeps what it has.
    logger.warn(`preset ${stored.preset.id}@${stored.version} does not compile: ${String(err)}`)
    throw new HttpError(409, 'preset_invalid')
  }
}

async function handleDeviceRoute(c: PresetRouteContext): Promise<boolean> {
  const { method, path, who } = c
  if (path !== '/api/device/preset/check' && path !== '/api/device/preset/blob') return false
  if (who.kind !== 'device' || !who.device_id) throw new HttpError(403, 'device_key_required')
  if (!allow(`preset:${who.account}/${who.device_id}`, 1, 30)) throw new HttpError(429, 'rate_limited')

  // "What should I be running?", with what it runs now and anything it tried
  // and refused, which are kept on its record for the person to see.
  if (method === 'POST' && path === '/api/device/preset/check') {
    const b = (await c.body()) as { format?: unknown; running?: unknown; failed?: unknown }
    if (typeof b.format !== 'number' || !Number.isInteger(b.format)) throw new HttpError(400, 'format_required')
    const device = await c.store.getDevice(who.account, who.device_id)
    if (!device) throw new HttpError(404, 'device_not_found')

    const now = Date.now()
    const running = presetRef(b.running)
    const failed = presetRef(b.failed)
    const givenId = device.preset ?? BUILTIN_PRESET_ID
    const patch: DevicePatch = {}
    if (running) patch.preset_running = { ...running, at: now }
    if (failed && failed.id === givenId) {
      const reason = (b.failed as { reason?: unknown }).reason
      patch.preset_error = { ...failed, reason: typeof reason === 'string' ? reason.slice(0, 200) : '', at: now }
    } else if (device.preset_error && (failed || running?.id === givenId)) {
      // Running what it was given with nothing refused, or still carrying a
      // refusal of a preset it is no longer given: the trouble is over.
      patch.preset_error = null
    }
    if (Object.keys(patch).length > 0) await c.store.updateDevice(who.account, who.device_id, patch)

    const given = await assigned(c, who.device_id, b.format)
    if (!given) {
      c.json(200, { preset: null })
      return true
    }
    const { stored, blob } = given
    c.json(200, {
      preset: {
        id: stored.preset.id,
        name: stored.preset.name,
        version: stored.version,
        format: b.format,
        size: blob.length,
        crc32: blobCrc(blob),
      },
    })
    return true
  }

  if (method === 'GET' && path === '/api/device/preset/blob') {
    const format = Number(c.url.searchParams.get('format'))
    if (!Number.isInteger(format)) throw new HttpError(400, 'format_required')
    const given = await assigned(c, who.device_id, format)
    // The built-in is in the firmware; there is nothing to download.
    if (!given) throw new HttpError(404, 'no_preset')
    c.bytes(200, given.blob, {
      'X-Preset-Id': given.stored.preset.id,
      'X-Preset-Version': String(given.stored.version),
    })
    return true
  }

  return false
}

// --- Presets, for the person who owns them -----------------------------------

const BUILTIN_RECORD = { id: BUILTIN_PRESET_ID, name: BUILTIN_PRESET_NAME, version: 0, builtin: true }

async function devicesUsing(store: Store, account: string, presetId: string): Promise<string[]> {
  return (await store.listDevices(account)).filter((d) => d.preset === presetId).map((d) => d.id)
}

/** Answer a save, and tell the devices running the preset if it changed. */
async function answerSave(c: PresetRouteContext, id: string, result: SaveResult): Promise<void> {
  if (result.status === 'not_found') throw new HttpError(404, 'preset_not_found')
  if (result.status === 'stale') {
    // Someone saved since this edit began. The caller loads that and tries again.
    c.json(409, { error: 'stale', preset: result.preset })
    return
  }
  if (result.status === 'unchanged') {
    c.json(200, { preset: result.preset, changed: false, devices: [] })
    return
  }
  const devices = await devicesUsing(c.store, c.who.account, id)
  nudgeDevices(c.who.account, devices)
  c.json(200, { preset: result.preset, changed: true, devices })
}

async function handlePersonRoute(c: PresetRouteContext): Promise<boolean> {
  const { method, path, who, store } = c
  if (path !== '/api/presets' && !path.startsWith('/api/presets/')) return false
  if (!who.manage) throw new HttpError(403, 'sign_in_required')
  const account = who.account
  const maxBody = c.limits.maxPresetBytes + 4096

  if (path === '/api/presets') {
    if (method === 'GET') {
      const devices = await store.listDevices(account)
      const presets = (await store.listPresets(account)).map((preset: PresetRecord) => ({
        ...preset,
        devices: devices.filter((d) => d.preset === preset.id).map((d) => d.id),
      }))
      c.json(200, {
        presets,
        builtin: { ...BUILTIN_RECORD, devices: devices.filter((d) => !d.preset).map((d) => d.id) },
        max: c.limits.maxPresets,
      })
      return true
    }
    // A new preset: the given content, a copy of another, or the built-in.
    if (method === 'POST') {
      if (!allow(`presetsave:${account}`, 1, 30)) throw new HttpError(429, 'rate_limited')
      const b = (await c.body(maxBody)) as { name?: unknown; copy_of?: unknown; content?: unknown }
      await store.ensureAccount(account)
      if ((await store.listPresets(account)).length >= c.limits.maxPresets) throw new HttpError(409, 'too_many_presets')
      let content: unknown
      if (b.content !== undefined) {
        content = b.content
      } else if (typeof b.copy_of === 'string' && b.copy_of !== BUILTIN_PRESET_ID) {
        const source = await store.getPreset(account, b.copy_of)
        if (!source) throw new HttpError(404, 'preset_not_found')
        content = source.content
      } else {
        content = builtinPreset()
      }
      if (!requirePreset(content, c.json)) return true
      const preset = await store.createPreset(account, cleanName(b.name, 'Untitled preset'), content, contentHash(content))
      c.json(200, { preset })
      return true
    }
    return false
  }

  if (method === 'GET' && path === `/api/presets/${BUILTIN_PRESET_ID}`) {
    c.json(200, { preset: BUILTIN_RECORD, content: builtinPreset() })
    return true
  }

  const match = /^\/api\/presets\/([^/]+)(?:\/(versions|restore)(?:\/(\d+))?)?$/.exec(path)
  if (!match) return false
  const id = decodeURIComponent(match[1]!)
  const [, , sub, number] = match

  if (!sub) {
    if (method === 'GET') {
      const stored = await store.getPreset(account, id)
      if (!stored) throw new HttpError(404, 'preset_not_found')
      c.json(200, { preset: stored.preset, content: stored.content })
      return true
    }
    // Save: the next version, if the edit began from the current one.
    if (method === 'PUT') {
      if (!allow(`presetsave:${account}`, 1, 30)) throw new HttpError(429, 'rate_limited')
      const b = (await c.body(maxBody)) as { base_version?: unknown; content?: unknown }
      if (typeof b.base_version !== 'number' || !Number.isInteger(b.base_version)) {
        throw new HttpError(400, 'base_version_required')
      }
      if (!requirePreset(b.content, c.json)) return true
      await answerSave(c, id, await store.savePreset(account, id, b.base_version, b.content, contentHash(b.content)))
      return true
    }
    if (method === 'PATCH') {
      const b = (await c.body()) as { name?: unknown }
      const preset = await store.renamePreset(account, id, cleanName(b.name, 'Untitled preset'))
      if (!preset) throw new HttpError(404, 'preset_not_found')
      c.json(200, { preset })
      return true
    }
    // Devices that were given it go back to the built-in, and are told.
    if (method === 'DELETE') {
      const freed = await store.deletePreset(account, id)
      if (!freed) throw new HttpError(404, 'preset_not_found')
      for (const key of [...blobs.keys()]) {
        if (key.startsWith(`${account}/${id}@`)) blobs.delete(key)
      }
      nudgeDevices(account, freed)
      c.json(200, { ok: true, devices: freed })
      return true
    }
    return false
  }

  if (sub === 'versions' && method === 'GET') {
    if (number === undefined) {
      const versions = await store.listPresetVersions(account, id)
      if (!versions) throw new HttpError(404, 'preset_not_found')
      c.json(200, { versions })
      return true
    }
    const stored = await store.getPreset(account, id, Number(number))
    if (!stored) throw new HttpError(404, 'version_not_found')
    c.json(200, { preset: stored.preset, version: stored.version, content: stored.content })
    return true
  }

  // An earlier version's content, saved again as the newest: versions only go up.
  if (sub === 'restore' && method === 'POST' && number === undefined) {
    if (!allow(`presetsave:${account}`, 1, 30)) throw new HttpError(429, 'rate_limited')
    const b = (await c.body()) as { version?: unknown }
    if (typeof b.version !== 'number' || !Number.isInteger(b.version)) throw new HttpError(400, 'version_required')
    const current = await store.getPreset(account, id)
    if (!current) throw new HttpError(404, 'preset_not_found')
    const old = await store.getPreset(account, id, b.version)
    if (!old) throw new HttpError(404, 'version_not_found')
    await answerSave(c, id, await store.savePreset(account, id, current.preset.version, old.content, contentHash(old.content)))
    return true
  }

  return false
}

/** True if the request was one of these routes and has been answered. */
export async function handlePresetRoute(c: PresetRouteContext): Promise<boolean> {
  return (await handleDeviceRoute(c)) || (await handlePersonRoute(c))
}
