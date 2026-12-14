import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { logger } from './logger.js'
import type { BusRecord, DeviceKind, DevicePatch, DeviceRecord, PresetRecord } from './types.js'

// Where a hosted bridge keeps its accounts: who owns which buses and
// devices, and which key belongs to which device. Two implementations: a JSON
// file (this module; development, tests, and small self-hosted servers) and
// Firestore (firebase.ts).

export interface Store {
  /** Which device a key belongs to, by the SHA-256 of the key. */
  findDeviceByKeyHash(hash: string): Promise<{ account: string; device_id: string } | null>

  /** Makes the account if it doesn't exist. True if it was just made. */
  ensureAccount(account: string): Promise<boolean>

  listBuses(account: string): Promise<BusRecord[]>
  getBus(account: string, id: string): Promise<BusRecord | null>
  createBus(account: string, name: string): Promise<BusRecord>
  renameBus(account: string, id: string, name: string): Promise<BusRecord | null>
  deleteBus(account: string, id: string): Promise<boolean>

  listDevices(account: string): Promise<DeviceRecord[]>
  getDevice(account: string, id: string): Promise<DeviceRecord | null>
  createDevice(
    account: string,
    device: { name: string; kind: DeviceKind; model?: string },
    keyHash: string,
  ): Promise<DeviceRecord>
  updateDevice(account: string, id: string, patch: DevicePatch): Promise<DeviceRecord | null>
  deleteDevice(account: string, id: string): Promise<boolean>

  // Face presets. A preset's content is a JSON document the store keeps as
  // it is given (src/presets/); every version saved is kept.

  listPresets(account: string): Promise<PresetRecord[]>
  /** A preset and its content: the current version's, or `version`'s. */
  getPreset(account: string, id: string, version?: number): Promise<StoredPreset | null>
  /** Makes a preset at version 1. */
  createPreset(account: string, name: string, content: unknown, hash: string): Promise<PresetRecord>
  /**
   * Saves `content` as the next version, if `baseVersion` is still the
   * current one and the content differs from it (by `hash`).
   */
  savePreset(account: string, id: string, baseVersion: number, content: unknown, hash: string): Promise<SaveResult>
  renamePreset(account: string, id: string, name: string): Promise<PresetRecord | null>
  /**
   * Deletes a preset and every version of it. Devices that were given it go
   * back to the built-in; their IDs are returned. Null if there is no such
   * preset.
   */
  deletePreset(account: string, id: string): Promise<string[] | null>
  /** Every version saved, oldest first; null if there is no such preset. */
  listPresetVersions(account: string, id: string): Promise<PresetVersion[] | null>
}

export interface StoredPreset {
  preset: PresetRecord
  /** The version `content` is: the current one unless another was asked for. */
  version: number
  content: unknown
}

export interface PresetVersion {
  version: number
  saved_at: number
}

export type SaveResult =
  | { status: 'saved' | 'unchanged' | 'stale'; preset: PresetRecord }
  | { status: 'not_found' }

/** Checks a person's sign-in token and says which account it is. */
export interface UserVerifier {
  verify(token: string): Promise<string | null>
}

// No look-alike characters, so IDs and pairing codes can be read aloud.
const ID_ALPHABET = 'abcdefghjkmnpqrstvwxyz23456789'

function randomId(length: number): string {
  const bytes = randomBytes(length)
  let out = ''
  for (let i = 0; i < length; i++) out += ID_ALPHABET[bytes[i]! % ID_ALPHABET.length]
  return out
}

export function newBusId(): string {
  return `bus_${randomId(10)}`
}

export function newDeviceId(): string {
  return `dev_${randomId(10)}`
}

/** A device keeps this in 23 characters, so it stays short. */
export function newPresetId(): string {
  return `fp_${randomId(10)}`
}

/** A device's record with `patch` applied: `null` removes a field. */
export function applyDevicePatch<T extends DeviceRecord>(device: T, patch: DevicePatch): T {
  const next = { ...device } as unknown as Record<string, unknown>
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    if (value === null) delete next[key]
    else next[key] = value
  }
  return next as unknown as T
}

/** Every device key starts with this, which tells a key from a sign-in token. */
export const DEVICE_KEY_PREFIX = 'sdk_'

export function newDeviceKey(): string {
  return DEVICE_KEY_PREFIX + randomBytes(24).toString('hex')
}

export function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex')
}

export function cleanName(raw: unknown, fallback: string): string {
  const name = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ').slice(0, 60) : ''
  return name || fallback
}

export function isDeviceKind(v: unknown): v is DeviceKind {
  return v === 'robot' || v === 'app' || v === 'agent' || v === 'tool'
}

// ---------------------------------------------------------------------------

interface FileDevice extends DeviceRecord {
  /** A key in the clear, as someone would write it by hand. Hashed on load. */
  key?: string
  key_hash?: string
}

interface FilePreset extends PresetRecord {
  versions: { version: number; saved_at: number; content: unknown }[]
}

interface FileAccount {
  /** Stand-ins for a sign-in: whoever sends one of these manages the account. */
  user_tokens?: string[]
  buses?: BusRecord[]
  devices?: FileDevice[]
  presets?: FilePreset[]
}

interface FileShape {
  accounts: Record<string, FileAccount>
}

/**
 * Accounts in one JSON file:
 *
 *   { "accounts": { "<account id>": {
 *       "user_tokens": ["..."],
 *       "buses":   [{ "id": "bus_main", "name": "Main" }],
 *       "devices": [{ "id": "dev_robot", "name": "Robot", "kind": "robot", "key": "sdk_..." }]
 *   } } }
 *
 * Face presets made through the API are kept in the same file, under each
 * account's "presets", every version with its content.
 *
 * The file is read once at start. Changes made through the API are written
 * back, with every device key replaced by its hash. `user_tokens` take the
 * place of a real sign-in, so this is for development and for a server only
 * you use, not for strangers.
 */
export class JsonFileStore implements Store, UserVerifier {
  private data: FileShape = { accounts: {} }
  private keyIndex = new Map<string, { account: string; device_id: string }>()
  private userTokens = new Map<string, string>()

  constructor(private path: string | undefined) {
    if (path && existsSync(path)) {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<FileShape>
      if (!parsed || typeof parsed !== 'object' || typeof parsed.accounts !== 'object' || parsed.accounts === null) {
        throw new Error(`${path}: expected { "accounts": { ... } }`)
      }
      this.data = { accounts: parsed.accounts }
    }
    for (const [id, account] of Object.entries(this.data.accounts)) {
      account.buses ??= []
      account.devices ??= []
      account.presets ??= []
      for (const bus of account.buses) bus.created_at ??= Date.now()
      for (const device of account.devices) {
        device.created_at ??= Date.now()
        if (device.key) {
          device.key_hash = hashKey(device.key)
          delete device.key
        }
        if (device.key_hash) this.keyIndex.set(device.key_hash, { account: id, device_id: device.id })
      }
      for (const token of account.user_tokens ?? []) this.userTokens.set(hashKey(token), id)
    }
  }

  private account(id: string): FileAccount {
    let account = this.data.accounts[id]
    if (!account) {
      account = { buses: [], devices: [] }
      this.data.accounts[id] = account
    }
    account.buses ??= []
    account.devices ??= []
    account.presets ??= []
    return account
  }

  private save(): void {
    if (!this.path) return
    try {
      const tmp = `${this.path}.tmp`
      writeFileSync(tmp, JSON.stringify(this.data, null, 2) + '\n', { mode: 0o600 })
      renameSync(tmp, this.path)
    } catch (err) {
      logger.warn(`accounts file not saved: ${String(err)}`)
    }
  }

  async verify(token: string): Promise<string | null> {
    return this.userTokens.get(hashKey(token)) ?? null
  }

  async findDeviceByKeyHash(hash: string): Promise<{ account: string; device_id: string } | null> {
    return this.keyIndex.get(hash) ?? null
  }

  async ensureAccount(account: string): Promise<boolean> {
    if (this.data.accounts[account]) return false
    this.account(account)
    this.save()
    return true
  }

  async listBuses(account: string): Promise<BusRecord[]> {
    return [...(this.data.accounts[account]?.buses ?? [])]
  }

  async getBus(account: string, id: string): Promise<BusRecord | null> {
    return this.data.accounts[account]?.buses?.find((b) => b.id === id) ?? null
  }

  async createBus(account: string, name: string): Promise<BusRecord> {
    const bus: BusRecord = { id: newBusId(), name, created_at: Date.now() }
    this.account(account).buses!.push(bus)
    this.save()
    return bus
  }

  async renameBus(account: string, id: string, name: string): Promise<BusRecord | null> {
    const bus = this.data.accounts[account]?.buses?.find((b) => b.id === id)
    if (!bus) return null
    bus.name = name
    this.save()
    return bus
  }

  async deleteBus(account: string, id: string): Promise<boolean> {
    const buses = this.data.accounts[account]?.buses
    const index = buses?.findIndex((b) => b.id === id) ?? -1
    if (!buses || index < 0) return false
    buses.splice(index, 1)
    this.save()
    return true
  }

  private publicDevice(device: FileDevice): DeviceRecord {
    const { key: _key, key_hash: _hash, ...rest } = device
    return rest
  }

  async listDevices(account: string): Promise<DeviceRecord[]> {
    return (this.data.accounts[account]?.devices ?? []).map((d) => this.publicDevice(d))
  }

  async getDevice(account: string, id: string): Promise<DeviceRecord | null> {
    const device = this.data.accounts[account]?.devices?.find((d) => d.id === id)
    return device ? this.publicDevice(device) : null
  }

  async createDevice(
    account: string,
    device: { name: string; kind: DeviceKind; model?: string },
    keyHash: string,
  ): Promise<DeviceRecord> {
    const record: FileDevice = {
      id: newDeviceId(),
      name: device.name,
      kind: device.kind,
      ...(device.model ? { model: device.model } : {}),
      created_at: Date.now(),
      key_hash: keyHash,
    }
    this.account(account).devices!.push(record)
    this.keyIndex.set(keyHash, { account, device_id: record.id })
    this.save()
    return this.publicDevice(record)
  }

  async updateDevice(account: string, id: string, patch: DevicePatch): Promise<DeviceRecord | null> {
    const devices = this.data.accounts[account]?.devices
    const index = devices?.findIndex((d) => d.id === id) ?? -1
    if (!devices || index < 0) return null
    const before = devices[index]!
    const device = applyDevicePatch(before, patch)
    devices[index] = device
    // "Last seen" changes on every connection; a write is for what a person
    // set, or what the device runs when that is news.
    const running = (d: FileDevice) => `${d.preset_running?.id}@${d.preset_running?.version}`
    if (
      patch.name !== undefined ||
      patch.model !== undefined ||
      patch.preset !== undefined ||
      patch.preset_error !== undefined ||
      running(before) !== running(device)
    ) {
      this.save()
    }
    return this.publicDevice(device)
  }

  async deleteDevice(account: string, id: string): Promise<boolean> {
    const devices = this.data.accounts[account]?.devices
    const index = devices?.findIndex((d) => d.id === id) ?? -1
    if (!devices || index < 0) return false
    const [removed] = devices.splice(index, 1)
    if (removed?.key_hash) this.keyIndex.delete(removed.key_hash)
    this.save()
    return true
  }

  private publicPreset(preset: FilePreset): PresetRecord {
    const { versions: _versions, ...rest } = preset
    return rest
  }

  private findPreset(account: string, id: string): FilePreset | undefined {
    return this.data.accounts[account]?.presets?.find((p) => p.id === id)
  }

  async listPresets(account: string): Promise<PresetRecord[]> {
    return (this.data.accounts[account]?.presets ?? []).map((p) => this.publicPreset(p))
  }

  async getPreset(account: string, id: string, version?: number): Promise<StoredPreset | null> {
    const preset = this.findPreset(account, id)
    const wanted = version ?? preset?.version
    const found = preset?.versions.find((v) => v.version === wanted)
    if (!preset || !found) return null
    return { preset: this.publicPreset(preset), version: found.version, content: found.content }
  }

  async createPreset(account: string, name: string, content: unknown, hash: string): Promise<PresetRecord> {
    const now = Date.now()
    const preset: FilePreset = {
      id: newPresetId(),
      name,
      version: 1,
      content_hash: hash,
      created_at: now,
      updated_at: now,
      versions: [{ version: 1, saved_at: now, content }],
    }
    const owner = this.account(account)
    owner.presets ??= []
    owner.presets.push(preset)
    this.save()
    return this.publicPreset(preset)
  }

  async savePreset(account: string, id: string, baseVersion: number, content: unknown, hash: string): Promise<SaveResult> {
    const preset = this.findPreset(account, id)
    if (!preset) return { status: 'not_found' }
    if (preset.version !== baseVersion) return { status: 'stale', preset: this.publicPreset(preset) }
    if (preset.content_hash === hash) return { status: 'unchanged', preset: this.publicPreset(preset) }
    const now = Date.now()
    preset.version += 1
    preset.content_hash = hash
    preset.updated_at = now
    preset.versions.push({ version: preset.version, saved_at: now, content })
    this.save()
    return { status: 'saved', preset: this.publicPreset(preset) }
  }

  async renamePreset(account: string, id: string, name: string): Promise<PresetRecord | null> {
    const preset = this.findPreset(account, id)
    if (!preset) return null
    preset.name = name
    this.save()
    return this.publicPreset(preset)
  }

  async deletePreset(account: string, id: string): Promise<string[] | null> {
    const owner = this.data.accounts[account]
    const index = owner?.presets?.findIndex((p) => p.id === id) ?? -1
    if (!owner?.presets || index < 0) return null
    owner.presets.splice(index, 1)
    const freed: string[] = []
    for (const device of owner.devices ?? []) {
      if (device.preset !== id) continue
      delete device.preset
      freed.push(device.id)
    }
    this.save()
    return freed
  }

  async listPresetVersions(account: string, id: string): Promise<PresetVersion[] | null> {
    const preset = this.findPreset(account, id)
    if (!preset) return null
    return preset.versions.map(({ version, saved_at }) => ({ version, saved_at }))
  }
}
