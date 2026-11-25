import { newBusId, newDeviceId, type Store, type UserVerifier } from './store.js'
import type { BusRecord, DeviceKind, DeviceRecord } from './types.js'
import type { Firestore } from 'firebase-admin/firestore'
import type { Auth } from 'firebase-admin/auth'

// The hosted bridge's accounts: people sign in with Firebase Auth, and their
// buses and devices are records in Firestore.
//
//   accounts/{uid}                      created_at
//   accounts/{uid}/buses/{busId}        name, created_at
//   accounts/{uid}/devices/{deviceId}   name, kind, model, created_at,
//                                       last_seen_at, last_bus, key_hash
//   device_keys/{sha256 of the key}     uid, device_id
//
// Only this server reads or writes them, through the admin SDK. The
// database's own rules should deny everything else (firestore.rules).
//
// firebase-admin is loaded here, on demand, so a local bridge (and the Mac
// app's bundle, which leaves it out) never needs it.
//
// Credentials, first that applies:
//   FIREBASE_SERVICE_ACCOUNT        the service account key, as JSON text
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
    let parsed: Record<string, string>
    try {
      parsed = JSON.parse(inline) as Record<string, string>
    } catch {
      throw new Error('FIREBASE_SERVICE_ACCOUNT is not valid JSON')
    }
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

  async updateDevice(
    account: string,
    id: string,
    patch: Partial<Pick<DeviceRecord, 'name' | 'model' | 'last_seen_at' | 'last_bus'>>,
  ): Promise<DeviceRecord | null> {
    const ref = this.account(account).collection('devices').doc(id)
    const doc = await ref.get()
    const data = doc.data()
    if (!data) return null
    await ref.update(patch)
    return toDevice(id, { ...data, ...patch })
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
}
