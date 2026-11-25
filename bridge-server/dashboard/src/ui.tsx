import { useState, type FormEvent, type MouseEvent, type ReactNode } from 'react'
import { explain, type Client, type Device, type DeviceKind } from './api'
import { navigate, useFlash } from './hooks'

export function Link(props: { to: string; className?: string; children: ReactNode }): JSX.Element {
  const go = (e: MouseEvent): void => {
    // Leave modified clicks (new tab, new window) to the browser.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
    e.preventDefault()
    navigate(props.to)
  }
  return (
    <a href={props.to} onClick={go} className={props.className}>
      {props.children}
    </a>
  )
}

export function Panel(props: { title?: string; aside?: ReactNode; children: ReactNode }): JSX.Element {
  return (
    <section className="panel">
      {(props.title || props.aside) && (
        <header className="panel-head">
          {props.title && <h2>{props.title}</h2>}
          {props.aside}
        </header>
      )}
      {props.children}
    </section>
  )
}

export function Empty(props: { children: ReactNode }): JSX.Element {
  return <p className="empty">{props.children}</p>
}

export function Notice(props: { tone?: 'error' | 'ok'; children: ReactNode }): JSX.Element {
  return (
    <p className={`notice ${props.tone ?? 'error'}`} role={props.tone === 'ok' ? 'status' : 'alert'}>
      {props.children}
    </p>
  )
}

export function Dot(props: { on: boolean; label: string }): JSX.Element {
  return (
    <span className="status">
      <span className={`dot ${props.on ? 'on' : ''}`} aria-hidden="true" />
      {props.label}
    </span>
  )
}

export function Copyable(props: { text: string; label?: string; secret?: boolean }): JSX.Element {
  const [copied, flash] = useFlash()
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(props.text)
      flash()
    } catch {
      // No clipboard access: the text is there to select by hand.
    }
  }
  return (
    <span className="copyable">
      <code className={props.secret ? 'secret' : ''}>{props.text}</code>
      <button type="button" className="small" onClick={() => void copy()}>
        {copied ? 'Copied' : `Copy${props.label ? ` ${props.label}` : ''}`}
      </button>
    </span>
  )
}

/**
 * Runs something that talks to the bridge, and remembers how it went:
 * whether it is still going, and what went wrong if it did.
 */
export function useAction(): {
  busy: boolean
  error: string | null
  run: (work: () => Promise<void>) => Promise<boolean>
  clear: () => void
} {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (work: () => Promise<void>): Promise<boolean> => {
    setBusy(true)
    setError(null)
    try {
      await work()
      return true
    } catch (err) {
      setError(explain(err))
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run, clear: () => setError(null) }
}

/** A name that turns into a text box when you ask to rename it. */
export function Renamable(props: { name: string; onRename: (name: string) => Promise<void> }): JSX.Element {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(props.name)
  const action = useAction()

  if (!editing) {
    return (
      <span className="renamable">
        <span>{props.name}</span>
        <button
          type="button"
          className="small quiet"
          onClick={() => {
            setDraft(props.name)
            setEditing(true)
          }}
        >
          Rename
        </button>
      </span>
    )
  }
  const save = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    const name = draft.trim()
    if (!name || name === props.name) return setEditing(false)
    if (await action.run(() => props.onRename(name))) setEditing(false)
  }
  return (
    <form className="inline" onSubmit={(e) => void save(e)}>
      <input autoFocus value={draft} maxLength={60} aria-label="Name" onChange={(e) => setDraft(e.target.value)} />
      <button type="submit" className="small" disabled={action.busy}>
        Save
      </button>
      <button type="button" className="small quiet" onClick={() => setEditing(false)}>
        Cancel
      </button>
      {action.error && <Notice>{action.error}</Notice>}
    </form>
  )
}

/** A destructive button that asks once more before it acts. */
export function Confirm(props: { label: string; question: string; onConfirm: () => Promise<void> }): JSX.Element {
  const [asking, setAsking] = useState(false)
  const action = useAction()
  if (!asking) {
    return (
      <button type="button" className="small danger" onClick={() => setAsking(true)}>
        {props.label}
      </button>
    )
  }
  return (
    <span className="confirm">
      <span>{props.question}</span>
      <button
        type="button"
        className="small danger solid"
        disabled={action.busy}
        onClick={() => void action.run(props.onConfirm).then((ok) => ok && setAsking(false))}
      >
        {props.label}
      </button>
      <button type="button" className="small quiet" onClick={() => setAsking(false)}>
        Cancel
      </button>
      {action.error && <Notice>{action.error}</Notice>}
    </span>
  )
}

const KIND_LABELS: Record<DeviceKind, string> = {
  robot: 'Robot',
  app: 'Mac app',
  agent: 'Agent machine',
  tool: 'Tool',
}

export function kindLabel(kind: DeviceKind | undefined): string {
  return kind ? KIND_LABELS[kind] : 'Device'
}

/** The robot's WebSocket library names itself; older firmware says nothing else. */
export function looksLikeRobot(client: Client): boolean {
  return client.state?.kind === 'robot' || client.user_agent.includes('arduino-WebSocket')
}

/** What to call a connection that has no device record (a local bridge). */
export function clientName(client: Client): string {
  if (client.state?.name) return client.state.name
  if (looksLikeRobot(client)) return `Robot at ${client.address}`
  if (client.user_agent.includes('sultana-bridge-relay')) return 'A relaying bridge'
  if (/Mozilla/.test(client.user_agent)) return 'A browser'
  return client.user_agent || `Client at ${client.address}`
}

export function deviceLine(device: Device, busName: (id: string) => string): string {
  if (device.online) return device.bus ? `Online, following ${busName(device.bus)}` : 'Online, following no bus'
  return device.last_seen_at ? `Last seen ${ago(device.last_seen_at)}` : 'Never connected'
}

export function ago(ts: number): string {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000))
  if (s < 45) return 'just now'
  if (s < 90) return 'a minute ago'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} minutes ago`
  const h = Math.round(m / 60)
  if (h < 24) return h === 1 ? 'an hour ago' : `${h} hours ago`
  const d = Math.round(h / 24)
  return d === 1 ? 'yesterday' : `${d} days ago`
}

export function clock(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}
