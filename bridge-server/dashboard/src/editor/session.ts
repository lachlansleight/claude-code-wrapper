import { useEffect, useRef, useState } from 'react'
import { api, ApiError, BUILTIN_PRESET, explain, type Preset } from '../api'
import { prepareFaceConfigForSave } from '../face-config-codegen/prepareForSave'
import { faceConfigFromSnapshot, faceConfigToSnapshot, type FaceConfigSnapshot } from '../face-config-codegen/snapshot'
import { validateFaceConfigState } from '../face-config-codegen/validate'
import { createFrameController, type FrameController } from '../face-engine/frameController'
import { cloneFaceConfigState } from '../face-engine/mutableFaceConfig'

// An editing session: one preset, loaded from the bridge into a face engine
// that every page of the Face Editor shares. The pages change the preset
// inside the engine; nothing reaches the bridge, or any device, until Save.

export interface EditorSession {
  /** The preset being edited: an ID, or "builtin". */
  id: string
  /** The version the edit began from, which a save must still be the newest. 0 for the built-in. */
  baseVersion: number
  /** The engine holding the preset, and drawing it. */
  fc: FrameController
  /** The document as it was loaded or last saved, for telling whether anything has changed. */
  savedText: string
}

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

/**
 * The preset in the engine as the document the bridge stores, or the reason
 * it can't be one yet. Works on a copy: the engine's own state is untouched.
 */
export function documentOf(fc: FrameController): { document: FaceConfigSnapshot } | { problem: string } {
  try {
    const state = cloneFaceConfigState(fc.faceConfig())
    const problem = validateFaceConfigState(state)
    if (problem) return { problem }
    return { document: faceConfigToSnapshot(prepareFaceConfigForSave(state)) }
  } catch (err) {
    return { problem: err instanceof Error ? err.message : String(err) }
  }
}

function textOf(fc: FrameController): string | null {
  const made = documentOf(fc)
  return 'document' in made ? canonical(made.document) : null
}

export type Loaded =
  | { status: 'loading' }
  | { status: 'failed'; error: string }
  | { status: 'ready'; session: EditorSession }

/**
 * Load a preset into a fresh engine. Asked for again whenever `id` or
 * `reload` changes; with no `id` yet (which preset isn't known), it waits.
 */
export function useEditorSession(id: string | null, reload: number): Loaded {
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  useEffect(() => {
    let current = true
    setLoaded({ status: 'loading' })
    if (id === null) return
    api<{ preset: Preset; content: FaceConfigSnapshot }>('GET', `/api/presets/${encodeURIComponent(id)}`).then(
      (answer) => {
        if (!current) return
        try {
          const fc = createFrameController({ faceConfig: faceConfigFromSnapshot(answer.content) })
          const session: EditorSession = {
            id,
            baseVersion: id === BUILTIN_PRESET ? 0 : answer.preset.version,
            fc,
            savedText: textOf(fc) ?? '',
          }
          setLoaded({ status: 'ready', session })
        } catch (err) {
          setLoaded({ status: 'failed', error: err instanceof Error ? err.message : String(err) })
        }
      },
      (err) => current && setLoaded({ status: 'failed', error: explain(err) }),
    )
    return () => {
      current = false
    }
  }, [id, reload])
  return loaded
}

/** Whether the engine's preset differs from what was loaded or last saved. Looked at once a second. */
export function useUnsaved(session: EditorSession | null): boolean {
  const [unsaved, setUnsaved] = useState(false)
  const latest = useRef(session)
  latest.current = session
  useEffect(() => {
    setUnsaved(false)
    if (!session) return
    const look = (): void => {
      const now = latest.current
      if (!now) return
      const text = textOf(now.fc)
      // A preset that can't be saved as it stands has certainly been changed.
      setUnsaved(text === null || text !== now.savedText)
    }
    const timer = window.setInterval(look, 1000)
    return () => window.clearInterval(timer)
  }, [session])
  return unsaved
}

export type Saved =
  | { ok: true; preset: Preset; changed: boolean; devices: string[] }
  | { ok: false; error: string }

/** Save the engine's preset as the next version. The session is brought up to date on success. */
export async function saveSession(session: EditorSession): Promise<Saved> {
  const made = documentOf(session.fc)
  if ('problem' in made) return { ok: false, error: made.problem }
  try {
    const answer = await api<{ preset: Preset; changed: boolean; devices: string[] }>(
      'PUT',
      `/api/presets/${encodeURIComponent(session.id)}`,
      { base_version: session.baseVersion, content: made.document },
    )
    session.baseVersion = answer.preset.version
    session.savedText = canonical(made.document)
    return { ok: true, ...answer }
  } catch (err) {
    if (err instanceof ApiError && err.code === 'stale') return { ok: false, error: await overtaken(session) }
    return { ok: false, error: explain(err) }
  }
}

/**
 * The preset was saved somewhere else while it was being edited here. What
 * is here is kept, and a second Save puts it on top as the next version:
 * nothing is lost by that, since the other save stays among the versions.
 */
async function overtaken(session: EditorSession): Promise<string> {
  try {
    const now = await api<{ preset: Preset }>('GET', `/api/presets/${encodeURIComponent(session.id)}`)
    session.baseVersion = now.preset.version
    return `Not saved: this preset was saved somewhere else while you were editing it, and is now at version ${now.preset.version}. Save again to put your changes on top of that as the next version (it stays in the list of versions), or reload the page to see it and drop yours.`
  } catch (err) {
    return explain(err)
  }
}

/** Save the engine's preset as a new preset of its own (the way to keep edits made to the built-in). */
export async function saveSessionAsNew(session: EditorSession, name: string): Promise<Saved> {
  const made = documentOf(session.fc)
  if ('problem' in made) return { ok: false, error: made.problem }
  try {
    const answer = await api<{ preset: Preset }>('POST', '/api/presets', { name, content: made.document })
    return { ok: true, preset: answer.preset, changed: true, devices: [] }
  } catch (err) {
    return { ok: false, error: explain(err) }
  }
}
