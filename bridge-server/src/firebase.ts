import { decodeServiceAccount } from './env-json.js'
import {
  applyDevicePatch,
  newBusId,
  newDeviceId,
  newPresetId,
  type PresetVersion,
  type SaveResult,
  type Store,
  type StoredPreset,
  type UserVerifier,
} from './store.js'
import type { BusRecord, DeviceKind, DevicePatch, DeviceRecord, PresetRecord } from './types.js'
import type { Firestore } from 'firebase-admin/firestore'
import type { Auth } from 'firebase-admin/auth'

// The hosted bridge's accounts: people sign in with Firebase Auth, and their
// buses and devices are records in Firestore.
//
//   accounts/{uid}                      created_at
//   accounts/{uid}/buses/{busId}        name, created_at
//   accounts/{uid}/devices/{deviceId}   name, kind, model, created_at,
//                                       last_seen_at, last_bus, key_hash,
//                                       preset, preset_running, preset_error
//   accounts/{uid}/presets/{presetId}   name, version, content_hash,
//                                       created_at, updated_at
//   accounts/{uid}/presets/{presetId}/versions/{n}
//                                       saved_at, content (the preset as
//                                       JSON text: Firestore cannot hold its
//                                       lists of lists as they are)
//   device_keys/{sha256 of the key}     uid, device_id
//
// Only this server reads or writes them, through the admin SDK. The
// database's own rules should deny everything else (firestore.rules).
//
// firebase-admin is loaded here, on demand, so a local bridge (and the Mac
// app's bundle, which leaves it out) never needs it.
//
// Credentials, first that applies:
//   FIREBASE_SERVICE_ACCOUNT        the service account key: its JSON on one
//                                   line, in base64 (see env-json.ts)
//   GOOGLE_APPLICATION_CREDENTIALS  a path to that key file
//   the host's own identity         on Google Cloud
// FIREBASE_PROJECT_ID names the project when the credential doesn't. With
// FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST set, the SDK talks
// to the local emulators and needs no credential at all.

export async function connectFirebase(): Promise<{ store: Store; verifier: UserVerifier }> {
  const { initializeApp, cert, applicationDefault } = await import('firebase-admin/app')
  const { getAuth } = await import('firebase-admin/auth')
  const { getFirestore } = await import('firebase-admin/firestore')

  const projectId = process.env.FIREBASE_PROJECT_ID?.trim() || undefined
  const inline = process.env.FIREBASE_SERVICE_ACCOUNT?.trim()
  const emulated = Boolean(process.env.FIRESTORE_EMULATOR_HOST)
  let app
  if (inline) {
    const parsed = decodeServiceAccount(inline)
    app = initializeApp({ credential: cert(parsed), projectId: projectId ?? parsed.project_id })
  } else if (emulated) {
    app = initializeApp({ projectId: projectId ?? 'demo-sultana' })
  } else {
    app = initializeApp({ credential: applicationDefault(), projectId })
  }

  const db = getFirestore(app)
  db.settings({ ignoreUndefinedProperties: true })
  return { store: new FirestoreStore(db), verifier: new FirebaseVerifier(getAuth(app)) }
}

class FirebaseVerifier implements UserVerifier {
  constructor(private auth: Auth) {}

  async verify(token: string): Promise<string | null> {
    try {
      return (await this.auth.verifyIdToken(token)).uid
    } catch {
      return null
    }
  }
}

function toBus(id: string, data: FirebaseFirestore.DocumentData): BusRecord {
  return { id, name: String(data.name ?? ''), created_at: Number(data.created_at ?? 0) }
}

function toDevice(id: string, data: FirebaseFirestore.DocumentData): DeviceRecord {
  return {
    id,
    name: String(data.name ?? ''),
    kind: (data.kind ?? 'agent') as DeviceKind,
    ...(data.model ? { model: String(data.model) } : {}),
    created_at: Number(data.created_at ?? 0),
    ...(data.last_seen_at ? { last_seen_at: Number(data.last_seen_at) } : {}),
    ...(data.last_bus ? { last_bus: String(data.last_bus) } : {}),
    ...(typeof data.preset === 'string' && data.preset ? { preset: data.preset } : {}),
    ...(data.preset_running ? { preset_running: data.preset_running as DeviceRecord['preset_running'] } : {}),
    ...(data.preset_error ? { preset_error: data.preset_error as DeviceRecord['preset_error'] } : {}),
  }
}

function toPreset(id: string, data: FirebaseFirestore.DocumentData): PresetRecord {
  return {
    id,
    name: String(data.name ?? ''),
    version: Number(data.version ?? 0),
    content_hash: String(data.content_hash ?? ''),
    created_at: Number(data.created_at ?? 0),
    updated_at: Number(data.updated_at ?? 0),
  }
}

class FirestoreStore implements Store {
  constructor(private db: Firestore) {}

  private account(uid: string) {
    return this.db.collection('accounts').doc(uid)
  }

  async findDeviceByKeyHash(hash: string): Promise<{ account: string; device_id: string } | null> {
    const doc = await this.db.collection('device_keys').doc(hash).get()
    const data = doc.data()
    if (!data || typeof data.uid !== 'string' || typeof data.device_id !== 'string') return null
    return { account: data.uid, device_id: data.device_id }
  }

  async ensureAccount(account: string): Promise<boolean> {
    const ref = this.account(account)
    return this.db.runTransaction(async (tx) => {
      if ((await tx.get(ref)).exists) return false
      tx.set(ref, { created_at: Date.now() })
      return true
    })
  }

  async listBuses(account: string): Promise<BusRecord[]> {
    const snap = await this.account(account).collection('buses').orderBy('created_at').get()
    return snap.docs.map((d) => toBus(d.id, d.data()))
  }

  async getBus(account: string, id: string): Promise<BusRecord | null> {
    const doc = await this.account(account).collection('buses').doc(id).get()
    const data = doc.data()
    return data ? toBus(doc.id, data) : null
  }

  async createBus(account: string, name: string): Promise<BusRecord> {
    const bus: BusRecord = { id: newBusId(), name, created_at: Date.now() }
    await this.account(account).collection('buses').doc(bus.id).set({ name, created_at: bus.created_at })
    return bus
  }

  async renameBus(account: string, id: string, name: string): Promise<BusRecord | null> {
    const ref = this.account(account).collection('buses').doc(id)
    const doc = await ref.get()
    const data = doc.data()
    if (!data) return null
    await ref.update({ name })
    return toBus(id, { ...data, name })
  }

  async deleteBus(account: string, id: string): Promise<boolean> {
    const ref = this.account(account).collection('buses').doc(id)
    if (!(await ref.get()).exists) return false
    await ref.delete()
    return true
  }

  async listDevices(account: string): Promise<DeviceRecord[]> {
    const snap = await this.account(account).collection('devices').orderBy('created_at').get()
    return snap.docs.map((d) => toDevice(d.id, d.data()))
  }

  async getDevice(account: string, id: string): Promise<DeviceRecord | null> {
    const doc = await this.account(account).collection('devices').doc(id).get()
    const data = doc.data()
    return data ? toDevice(doc.id, data) : null
  }

  async createDevice(
    account: string,
    device: { name: string; kind: DeviceKind; model?: string },
    keyHash: string,
  ): Promise<DeviceRecord> {
    const id = newDeviceId()
    const created_at = Date.now()
    const batch = this.db.batch()
    batch.set(this.account(account).collection('devices').doc(id), {
      name: device.name,
      kind: device.kind,
      model: device.model,
      created_at,
      key_hash: keyHash,
    })
    batch.set(this.db.collection('device_keys').doc(keyHash), { uid: account, device_id: id })
    await batch.commit()
    return { id, name: device.name, kind: device.kind, ...(device.model ? { model: device.model } : {}), created_at }
  }

  async updateDevice(account: string, id: string, patch: DevicePatch): Promise<DeviceRecord | null> {
    const ref = this.account(account).collection('devices').doc(id)
    const doc = await ref.get()
    const data = doc.data()
    if (!data) return null
    // A field set to null is stored as null, which reads back as absent.
    await ref.update({ ...patch })
    return applyDevicePatch(toDevice(id, data), patch)
  }

  async deleteDevice(account: string, id: string): Promise<boolean> {
    const ref = this.account(account).collection('devices').doc(id)
    const doc = await ref.get()
    const data = doc.data()
    if (!data) return false
    const batch = this.db.batch()
    batch.delete(ref)
    if (typeof data.key_hash === 'string') batch.delete(this.db.collection('device_keys').doc(data.key_hash))
    await batch.commit()
    return true
  }

  private presets(account: string) {
    return this.account(account).collection('presets')
  }

  async listPresets(account: string): Promise<PresetRecord[]> {
    const snap = await this.presets(account).orderBy('created_at').get()
    return snap.docs.map((d) => toPreset(d.id, d.data()))
  }

  async getPreset(account: string, id: string, version?: number): Promise<StoredPreset | null> {
    const ref = this.presets(account).doc(id)
    const data = (await ref.get()).data()
    if (!data) return null
    const preset = toPreset(id, data)
    const wanted = version ?? preset.version
    const stored = (await ref.collection('versions').doc(String(wanted)).get()).data()
    if (!stored || typeof stored.content !== 'string') return null
    return { preset, version: wanted, content: JSON.parse(stored.content) as unknown }
  }

  async createPreset(account: string, name: string, content: unknown, hash: string): Promise<PresetRecord> {
    const id = newPresetId()
    const now = Date.now()
    const preset: PresetRecord = { id, name, version: 1, content_hash: hash, created_at: now, updated_at: now }
    const ref = this.presets(account).doc(id)
    const batch = this.db.batch()
    const { id: _id, ...fields } = preset
    batch.set(ref, fields)
    batch.set(ref.collection('versions').doc('1'), { saved_at: now, content: JSON.stringify(content) })
    await batch.commit()
    return preset
  }

  async savePreset(account: string, id: string, baseVersion: number, content: unknown, hash: string): Promise<SaveResult> {
    const ref = this.presets(account).doc(id)
    // In a transaction, so two saves from the same version cannot both win.
    return this.db.runTransaction(async (tx): Promise<SaveResult> => {
      const data = (await tx.get(ref)).data()
      if (!data) return { status: 'not_found' }
      const preset = toPreset(id, data)
      if (preset.version !== baseVersion) return { status: 'stale', preset }
      if (preset.content_hash === hash) return { status: 'unchanged', preset }
      const now = Date.now()
      const next: PresetRecord = { ...preset, version: preset.version + 1, content_hash: hash, updated_at: now }
      tx.update(ref, { version: next.version, content_hash: hash, updated_at: now })
      tx.set(ref.collection('versions').doc(String(next.version)), { saved_at: now, content: JSON.stringify(content) })
      return { status: 'saved', preset: next }
    })
  }

  async renamePreset(account: string, id: string, name: string): Promise<PresetRecord | null> {
    const ref = this.presets(account).doc(id)
    const data = (await ref.get()).data()
    if (!data) return null
    await ref.update({ name })
    return toPreset(id, { ...data, name })
  }

  async deletePreset(account: string, id: string): Promise<string[] | null> {
    const ref = this.presets(account).doc(id)
    if (!(await ref.get()).exists) return null
    const using = await this.account(account).collection('devices').where('preset', '==', id).get()
    const batch = this.db.batch()
    for (const device of using.docs) batch.update(device.ref, { preset: null })
    await batch.commit()
    // The preset and every version under it.
    await this.db.recursiveDelete(ref)
    return using.docs.map((d) => d.id)
  }

  async listPresetVersions(account: string, id: string): Promise<PresetVersion[] | null> {
    const ref = this.presets(account).doc(id)
    if (!(await ref.get()).exists) return null
    // Only when each was saved: the contents are large and not wanted here.
    const snap = await ref.collection('versions').select('saved_at').get()
    return snap.docs
      .map((d) => ({ version: Number(d.id), saved_at: Number(d.data().saved_at ?? 0) }))
      .sort((a, b) => a.version - b.version)
  }
}
