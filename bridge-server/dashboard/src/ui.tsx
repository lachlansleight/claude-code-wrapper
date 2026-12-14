import {
  createContext,
  useContext,
  useState,
  type FormEvent,
  type InputHTMLAttributes,
  type MouseEvent,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react'
import { createPortal } from 'react-dom'
import { explain, type Client, type Device, type DeviceKind } from './api'
import { navigate, useFlash } from './hooks'

// The pieces every page is made of. The look is the face editor's: a dark
// page, panels with a thin border and a small capital heading, outlined
// buttons. The colours are the `face.*` tokens in tailwind.config.cjs.

// --- Links and the two-row header --------------------------------------------

export function Link(props: { to: string; className?: string; title?: string; children: ReactNode }): JSX.Element {
  const go = (e: MouseEvent): void => {
    // Leave modified clicks (new tab, new window) to the browser.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
    e.preventDefault()
    navigate(props.to)
  }
  return (
    <a href={props.to} onClick={go} className={props.className} title={props.title}>
      {props.children}
    </a>
  )
}

/** A link in running text. */
export function TextLink(props: { to: string; children: ReactNode }): JSX.Element {
  return (
    <Link to={props.to} className="text-face-accent hover:underline">
      {props.children}
    </Link>
  )
}

const TAB = 'rounded border px-3 py-1 text-sm'
const TAB_ON = `${TAB} border-face-accent bg-face-panel-2 text-face-accent`
const TAB_OFF = `${TAB} border-transparent text-face-text hover:bg-face-panel-2`

/** One page link in a header row. */
export function Tab(props: { to: string; current: boolean; children: ReactNode }): JSX.Element {
  return (
    <Link to={props.to} className={props.current ? TAB_ON : TAB_OFF}>
      {props.children}
    </Link>
  )
}

/**
 * The header's second row belongs to whichever page is showing. The header
 * owns the element; a page fills it by rendering <SubHeader>, wherever in
 * its own tree that is convenient.
 */
const SubHeaderSlot = createContext<HTMLElement | null>(null)

export function Header(props: { tabs: ReactNode; right: ReactNode; children: ReactNode }): JSX.Element {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  return (
    <SubHeaderSlot.Provider value={slot}>
      <header className="border-b border-face-border text-face-text">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2">
          <Link to="/" className="text-base font-semibold hover:text-face-accent">
            Sultana
          </Link>
          <nav className="flex flex-wrap gap-1">{props.tabs}</nav>
          <div className="ml-auto flex items-center gap-3 text-sm text-face-muted">{props.right}</div>
        </div>
        {/* Empty unless the page puts something in it, and then it shows. */}
        <div ref={setSlot} className="border-face-border [&:not(:empty)]:border-t" />
      </header>
      {props.children}
    </SubHeaderSlot.Provider>
  )
}

export function SubHeader(props: { children: ReactNode }): JSX.Element | null {
  const slot = useContext(SubHeaderSlot)
  if (!slot) return null
  return createPortal(
    <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 text-sm">
      {props.children}
    </div>,
    slot,
  )
}

// --- Page furniture ------------------------------------------------------------

/** The column most pages sit in. */
export function Page(props: { wide?: boolean; children: ReactNode }): JSX.Element {
  return (
    <main className={`mx-auto flex w-full flex-col gap-4 px-4 py-6 ${props.wide ? 'max-w-[1600px]' : 'max-w-[1100px]'}`}>
      {props.children}
    </main>
  )
}

/** A page's title, what it is in a sentence, and anything that acts on the whole page. */
export function PageHead(props: {
  back?: { to: string; label: string }
  title: ReactNode
  sub?: ReactNode
  aside?: ReactNode
}): JSX.Element {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-1">
        {props.back && (
          <Link to={props.back.to} className="text-xs uppercase tracking-wide text-face-muted hover:text-face-accent">
            ‹ {props.back.label}
          </Link>
        )}
        <h1 className="m-0 text-xl font-semibold">{props.title}</h1>
        {props.sub && <div className="max-w-[70ch] text-sm leading-snug text-face-muted">{props.sub}</div>}
      </div>
      {props.aside}
    </header>
  )
}

export const HEADING = 'm-0 text-[0.72rem] font-bold uppercase tracking-wide text-face-muted'

export function Panel(props: { title?: string; aside?: ReactNode; className?: string; children: ReactNode }): JSX.Element {
  return (
    <section className={`flex flex-col gap-3 border border-face-border bg-face-panel px-4 py-3 ${props.className ?? ''}`}>
      {(props.title || props.aside) && (
        <header className="flex flex-wrap items-center justify-between gap-3">
          {props.title && <h2 className={HEADING}>{props.title}</h2>}
          {props.aside}
        </header>
      )}
      {props.children}
    </section>
  )
}

/** A sentence of explanation under a heading. */
export function Hint(props: { children: ReactNode }): JSX.Element {
  return <p className="m-0 max-w-[70ch] text-[0.8rem] leading-snug text-face-muted">{props.children}</p>
}

export function Empty(props: { children: ReactNode }): JSX.Element {
  return <p className="m-0 py-2 text-sm text-face-muted">{props.children}</p>
}

export function Loading(): JSX.Element {
  return <p className="px-4 py-10 text-center text-sm text-face-muted">Loading…</p>
}

export function Notice(props: { tone?: 'error' | 'ok' | 'warn'; children: ReactNode }): JSX.Element {
  const tone = props.tone ?? 'error'
  const colours =
    tone === 'ok'
      ? 'border-face-good/50 bg-face-good/10 text-face-good'
      : tone === 'warn'
        ? 'border-face-warn/50 bg-face-warn/10 text-face-warn'
        : 'border-face-bad/50 bg-face-bad/10 text-face-bad'
  return (
    <p className={`m-0 border px-3 py-2 text-sm leading-snug ${colours}`} role={tone === 'error' ? 'alert' : 'status'}>
      {props.children}
    </p>
  )
}

export function Dot(props: { on: boolean; label: string }): JSX.Element {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-face-muted">
      <span className={`h-2 w-2 shrink-0 rounded-full ${props.on ? 'bg-face-good' : 'bg-face-border'}`} aria-hidden="true" />
      {props.label}
    </span>
  )
}

export function Code(props: { children: ReactNode }): JSX.Element {
  return <code className="rounded bg-face-panel-2 px-1.5 py-0.5 font-mono text-[0.8rem]">{props.children}</code>
}

/** A list with a rule between its rows. */
export function Rows(props: { children: ReactNode }): JSX.Element {
  return <ul className="m-0 list-none divide-y divide-face-border p-0">{props.children}</ul>
}

export function RowItem(props: { children: ReactNode }): JSX.Element {
  return <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">{props.children}</li>
}

/** Buttons and the like, side by side, wrapping when there is no room. */
export function Line(props: { children: ReactNode }): JSX.Element {
  return <div className="flex flex-wrap items-center gap-2">{props.children}</div>
}

// --- Controls -------------------------------------------------------------------

const BTN = 'rounded border bg-face-panel hover:bg-face-panel-2 disabled:pointer-events-none disabled:opacity-40'

const TONES = {
  plain: 'border-face-border text-face-text',
  accent: 'border-face-accent text-face-accent',
  good: 'border-face-good/70 text-face-good',
  bad: 'border-face-bad/70 text-face-bad',
  warn: 'border-face-warn/70 text-face-warn',
  quiet: 'border-transparent bg-transparent text-face-muted hover:text-face-text',
} as const

export type Tone = keyof typeof TONES

export function Btn(props: {
  children: ReactNode
  onClick?: () => void
  type?: 'button' | 'submit'
  tone?: Tone
  small?: boolean
  /** Shown as chosen: one of a set, or something that is on. */
  active?: boolean
  disabled?: boolean
  title?: string
}): JSX.Element {
  const size = props.small ? 'px-2 py-0.5 text-[0.78rem]' : 'px-3 py-1.5 text-sm'
  return (
    <button
      type={props.type ?? 'button'}
      title={props.title}
      disabled={props.disabled}
      aria-pressed={props.active}
      className={`${BTN} ${size} ${TONES[props.tone ?? 'plain']}${props.active ? ' bg-face-panel-2 font-semibold' : ''}`}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  )
}

export const INPUT =
  'rounded border border-face-border bg-face-bg px-2 py-1.5 text-sm text-face-text outline-none placeholder:text-face-muted/60 focus:border-face-accent disabled:opacity-50'

export function Input(props: InputHTMLAttributes<HTMLInputElement>): JSX.Element {
  const { className, ...rest } = props
  return <input {...rest} className={`${INPUT} ${className ?? ''}`} />
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>): JSX.Element {
  const { className, ...rest } = props
  return <select {...rest} className={`${INPUT} ${className ?? ''}`} />
}

/** A labelled control in a form: the label above it. */
export function Field(props: { label: string; children: ReactNode }): JSX.Element {
  return (
    <label className="flex flex-col gap-1 text-[0.8rem] text-face-muted">
      {props.label}
      {props.children}
    </label>
  )
}

/** A form's fields, one under another, no wider than is comfortable to read. */
export function Form(props: { onSubmit: (e: FormEvent) => void; children: ReactNode }): JSX.Element {
  return (
    <form className="flex max-w-[28rem] flex-col gap-3" onSubmit={props.onSubmit}>
      {props.children}
    </form>
  )
}

/** One of a few choices, as buttons in a row. */
export function Segmented<T extends string | boolean>(props: {
  label: string
  value: T | undefined
  options: readonly { value: T; label: string }[]
  disabled?: boolean
  onChange: (value: T) => void
}): JSX.Element {
  return (
    <div className="flex gap-1" role="group" aria-label={props.label}>
      {props.options.map((option) => (
        <Btn
          key={String(option.value)}
          small
          tone={props.value === option.value ? 'accent' : 'plain'}
          active={props.value === option.value}
          disabled={props.disabled}
          onClick={() => props.onChange(option.value)}
        >
          {option.label}
        </Btn>
      ))}
    </div>
  )
}

/** A setting: what it is on the left, the control on the right. */
export function Setting(props: { title: string; hint?: ReactNode; children: ReactNode }): JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
      <div className="flex min-w-[14rem] flex-1 flex-col gap-0.5">
        <h3 className="m-0 text-sm font-medium">{props.title}</h3>
        {props.hint && <p className="m-0 text-[0.8rem] leading-snug text-face-muted">{props.hint}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">{props.children}</div>
    </div>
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
    <span className="inline-flex flex-wrap items-center gap-2">
      <code className={`rounded bg-face-panel-2 px-1.5 py-0.5 font-mono text-[0.8rem] ${props.secret ? 'break-all' : ''}`}>
        {props.text}
      </code>
      <Btn small onClick={() => void copy()}>
        {copied ? 'Copied' : `Copy${props.label ? ` ${props.label}` : ''}`}
      </Btn>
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
      <span className="inline-flex flex-wrap items-center gap-2">
        <span>{props.name}</span>
        <Btn
          small
          tone="quiet"
          onClick={() => {
            setDraft(props.name)
            setEditing(true)
          }}
        >
          Rename
        </Btn>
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
    <form className="inline-flex flex-wrap items-center gap-2 text-base font-normal" onSubmit={(e) => void save(e)}>
      <Input autoFocus value={draft} maxLength={60} aria-label="Name" onChange={(e) => setDraft(e.target.value)} />
      <Btn type="submit" small tone="accent" disabled={action.busy}>
        Save
      </Btn>
      <Btn small tone="quiet" onClick={() => setEditing(false)}>
        Cancel
      </Btn>
      {action.error && <Notice>{action.error}</Notice>}
    </form>
  )
}

/** A destructive button that asks once more before it acts. */
export function Confirm(props: { label: string; question: ReactNode; onConfirm: () => Promise<void> }): JSX.Element {
  const [asking, setAsking] = useState(false)
  const action = useAction()
  if (!asking) {
    return (
      <Btn small tone="bad" onClick={() => setAsking(true)}>
        {props.label}
      </Btn>
    )
  }
  return (
    <span className="inline-flex max-w-[34rem] flex-wrap items-center gap-2 text-sm text-face-muted">
      <span>{props.question}</span>
      <Btn
        small
        tone="bad"
        active
        disabled={action.busy}
        onClick={() => void action.run(props.onConfirm).then((ok) => ok && setAsking(false))}
      >
        {props.label}
      </Btn>
      <Btn small tone="quiet" onClick={() => setAsking(false)}>
        Cancel
      </Btn>
      {action.error && <Notice>{action.error}</Notice>}
    </span>
  )
}

// --- Words for things ---------------------------------------------------------

const KIND_LABELS: Record<DeviceKind, string> = {
  robot: 'Robot',
  app: 'Desktop app',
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
