import { useEffect, useState } from 'react'
import { api, BUILTIN_PRESET, explain, type Bus, type Device, type Preset, type PresetList } from './api'
import { ColoursPage } from './editor/ColoursPage'
import { FaceSimulator } from './editor/FaceSimulator'
import { GeneralPage } from './editor/GeneralPage'
import { saveSession, saveSessionAsNew, useEditorSession, useUnsaved, type EditorSession } from './editor/session'
import { TriggersPage } from './editor/TriggersPage'
import { setEditorBus } from './face-editor/bridge'
import { navigate, setLeaveGuard } from './hooks'
import {
  ago,
  Btn,
  Confirm,
  Empty,
  Hint,
  Loading,
  Notice,
  Page,
  PageHead,
  Panel,
  Renamable,
  RowItem,
  Rows,
  Select,
  SubHeader,
  Tab,
  TextLink,
  useAction,
} from './ui'

// The Face Editor. A face preset is everything that makes a device's face
// its own: its emotions, verbs, sounds and colours, and which verb each of
// the firmware's triggers plays. An account keeps several, and gives one to
// each device on that device's page.
//
// The header's second row is the editor's: which preset, its pages, and
// Save. One preset is loaded at a time into an editing session
// (editor/session.ts), which every page shares, so an edit made on one page
// is still there on the next. Nothing reaches the bridge until Save, which
// makes the preset's next version and tells the devices wearing it.

/** The editor's pages, by the last part of their address. */
const PAGES = [
  { sub: '', label: 'Preset' },
  { sub: 'general', label: 'General' },
  { sub: 'emotions', label: 'Emotions' },
  { sub: 'verbs', label: 'Verbs' },
  { sub: 'triggers', label: 'Triggers' },
  { sub: 'colours', label: 'Colours' },
] as const

interface Version {
  version: number
  saved_at: number
}

const SELECTED_KEY = 'sultana.preset'

function remembered(): string {
  try {
    return localStorage.getItem(SELECTED_KEY) ?? BUILTIN_PRESET
  } catch {
    return BUILTIN_PRESET
  }
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

/** The names of the devices given a preset, as a phrase. */
function deviceNames(ids: string[], devices: Device[]): string {
  const names = ids.map((id) => devices.find((d) => d.id === id)?.name ?? 'a device')
  if (names.length <= 2) return names.join(' and ')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

function Versions(props: { preset: Preset; unsaved: boolean; onChanged: () => Promise<void> }): JSX.Element {
  const { preset } = props
  const [versions, setVersions] = useState<Version[] | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const action = useAction()

  // Asked for again whenever the preset gains a version.
  useEffect(() => {
    let current = true
    setVersions(null)
    setFailed(null)
    api<{ versions: Version[] }>('GET', `/api/presets/${encodeURIComponent(preset.id)}/versions`).then(
      (answer) => current && setVersions([...answer.versions].sort((a, b) => b.version - a.version)),
      (err) => current && setFailed(explain(err)),
    )
    return () => {
      current = false
    }
  }, [preset.id, preset.version])

  return (
    <Panel title="Versions">
      <Hint>
        Every save that changes something is a new version, and all of them are kept. Going back to one saves its
        content again as the newest, which the devices wearing this preset then fetch.
      </Hint>
      {failed && <Notice>{failed}</Notice>}
      {!versions && !failed && <Empty>Loading…</Empty>}
      {versions && (
        <Rows>
          {versions.map((v) => (
            <RowItem key={v.version}>
              <span>
                Version {v.version}
                <span className="text-face-muted"> · saved {ago(v.saved_at)}</span>
              </span>
              {v.version === preset.version ? (
                <span className="text-face-muted">Current</span>
              ) : (
                <Btn
                  small
                  disabled={action.busy}
                  onClick={() => {
                    if (props.unsaved && !window.confirm(`Go back to version ${v.version}? The changes that aren't saved will be lost.`)) return
                    void action.run(async () => {
                      await api('POST', `/api/presets/${encodeURIComponent(preset.id)}/restore`, { version: v.version })
                      await props.onChanged()
                    })
                  }}
                >
                  Go back to this
                </Btn>
              )}
            </RowItem>
          ))}
        </Rows>
      )}
      {action.error && <Notice>{action.error}</Notice>}
    </Panel>
  )
}


/** Download a preset as it is stored: the document the bridge keeps, as a JSON file. */
async function exportPreset(id: string, name: string): Promise<void> {
  const answer = await api<{ preset: Preset | null; content: unknown }>('GET', `/api/presets/${encodeURIComponent(id)}`)
  const file = URL.createObjectURL(new Blob([`${JSON.stringify(answer.content, null, 2)}\n`], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = file
  const version = answer.preset && id !== BUILTIN_PRESET ? `-v${answer.preset.version}` : ''
  link.download = `${name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'preset'}${version}.json`
  link.click()
  URL.revokeObjectURL(file)
}

function ExportButton(props: { id: string; name: string }): JSX.Element {
  const action = useAction()
  return (
    <Btn
      small
      disabled={action.busy}
      title={action.error ?? 'The preset as it was last saved, as a JSON file'}
      onClick={() => void action.run(() => exportPreset(props.id, props.name))}
    >
      Export as JSON
    </Btn>
  )
}

/** Keeping a preset: who wears it, its versions, its name, and getting rid of it. */
function PresetPage(props: {
  preset: Preset | null
  presets: PresetList
  devices: Device[]
  unsaved: boolean
  onChanged: () => Promise<void>
  onChoose: (id: string) => void
  onReload: () => void
}): JSX.Element {
  const { preset, presets, devices } = props
  // A device given no preset is on the built-in, but only robots and the
  // desktop apps have a face to wear.
  const hasFace = (id: string): boolean => {
    const kind = devices.find((d) => d.id === id)?.kind
    return kind === 'robot' || kind === 'app'
  }
  const wearing = preset ? preset.devices : presets.builtin.devices.filter(hasFace)

  return (
    <Page>
      {preset ? (
        <PageHead
          title={
            <Renamable
              name={preset.name}
              onRename={async (name) => {
                await api('PATCH', `/api/presets/${encodeURIComponent(preset.id)}`, { name })
                await props.onChanged()
              }}
            />
          }
          sub={`Version ${preset.version}, saved ${ago(preset.updated_at)}.`}
          aside={
            <span className="flex flex-wrap items-center gap-2">
              <ExportButton id={preset.id} name={preset.name} />
              <Confirm
                label="Delete preset"
                question={
                  preset.devices.length > 0
                    ? `${deviceNames(preset.devices, devices)} ${preset.devices.length === 1 ? 'wears' : 'wear'} this face and will go back to the built-in one. Every version is deleted.`
                    : 'Every version is deleted. No device is wearing it.'
                }
                onConfirm={async () => {
                  await api('DELETE', `/api/presets/${encodeURIComponent(preset.id)}`)
                  props.onChoose(BUILTIN_PRESET)
                  await props.onChanged()
                }}
              />
            </span>
          }
        />
      ) : (
        <PageHead
          title="Built-in"
          sub="The face compiled into every robot and every copy of the app. A device runs it until it is given a preset, and a new preset starts as a copy of it. It can be looked at and tried out on the other pages here, but a change to it can only be kept as a new preset."
          aside={<ExportButton id={BUILTIN_PRESET} name="built-in" />}
        />
      )}

      <Panel title="Worn by">
        {wearing.length === 0 ? (
          <Empty>
            No device. A device is given a preset on its own page, under <TextLink to="/devices">Devices</TextLink>.
          </Empty>
        ) : (
          <Rows>
            {wearing.map((id) => {
              const device = devices.find((d) => d.id === id)
              return (
                <RowItem key={id}>
                  <TextLink to={`/device/${encodeURIComponent(id)}`}>{device?.name ?? id}</TextLink>
                  <span className="text-face-muted">{device?.online ? 'Online' : 'Offline'}</span>
                </RowItem>
              )
            })}
          </Rows>
        )}
      </Panel>

      {preset && (
        <Versions
          preset={preset}
          unsaved={props.unsaved}
          onChanged={async () => {
            await props.onChanged()
            // What is being edited is now an older version: load the new one.
            props.onReload()
          }}
        />
      )}
    </Page>
  )
}

export function FaceEditorPage(props: {
  /** Which of the editor's pages: the part of the address after /face/. */
  sub: string
  presets: PresetList | null
  error: unknown
  devices: Device[]
  buses: Bus[]
  onChanged: () => Promise<void>
}): JSX.Element {
  const { presets, devices } = props
  const [selected, setSelected] = useState(remembered)
  const [reload, setReload] = useState(0)
  const [driving, setDriving] = useState('')
  const [said, setSaid] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const action = useAction()

  // A preset that has gone (deleted here or elsewhere) falls back to the
  // built-in, so nothing is opened until the list says which presets there are.
  const known = selected === BUILTIN_PRESET || !presets || presets.presets.some((p) => p.id === selected)
  const id = known ? selected : BUILTIN_PRESET
  const loaded = useEditorSession(presets ? id : null, reload)
  const session: EditorSession | null = loaded.status === 'ready' ? loaded.session : null
  const unsaved = useUnsaved(session)

  const preset = presets?.presets.find((p) => p.id === id) ?? null
  const name = preset?.name ?? 'the built-in preset'

  // Unsaved edits are lost by leaving the editor, so ask first; moving
  // between its own pages keeps them.
  useEffect(() => {
    if (!unsaved) return
    setLeaveGuard((to) => to === '/face' || to.startsWith('/face/') || window.confirm(`Leave the Face Editor? The changes to ${name} that aren't saved will be lost.`))
    const warn = (e: BeforeUnloadEvent): void => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => {
      setLeaveGuard(null)
      window.removeEventListener('beforeunload', warn)
    }
  }, [unsaved, name])

  useEffect(() => {
    setEditorBus(driving || null)
    return () => setEditorBus(null)
  }, [driving])

  const remember = (next: string): void => {
    setSelected(next)
    setSaid(null)
    try {
      localStorage.setItem(SELECTED_KEY, next)
    } catch {
      // No storage: the choice lasts as long as the page does.
    }
  }
  const choose = (next: string): void => {
    if (next === id) return
    if (unsaved && !window.confirm(`Open another preset? The changes to ${name} that aren't saved will be lost.`)) return
    remember(next)
  }

  if (!presets) {
    return props.error ? (
      <Page>
        <Notice>{explain(props.error)}</Notice>
      </Page>
    ) : (
      <Loading />
    )
  }

  const full = presets.presets.length >= presets.max

  /** A new preset: a copy of the one showing as it was last saved, or of the built-in. */
  const create = (copyOf: Preset | null): void => {
    if (unsaved && !window.confirm(`Make a new preset and open it? The changes to ${name} that aren't saved will be lost.`)) return
    void action.run(async () => {
      const made = await api<{ preset: Preset }>('POST', '/api/presets', {
        name: copyOf ? `Copy of ${copyOf.name}` : 'New preset',
        ...(copyOf ? { copy_of: copyOf.id } : {}),
      })
      await props.onChanged()
      remember(made.preset.id)
    })
  }

  const save = (): void => {
    if (!session) return
    setSaid(null)
    void action.run(async () => {
      if (session.id === BUILTIN_PRESET) {
        // The built-in can't be changed: what was done to it becomes a preset of its own.
        const result = await saveSessionAsNew(session, 'My preset')
        if (!result.ok) return setSaid({ tone: 'error', text: result.error })
        await props.onChanged()
        remember(result.preset.id)
        setSaid({ tone: 'ok', text: `Kept as a new preset, ${result.preset.name}.` })
        return
      }
      const result = await saveSession(session)
      if (!result.ok) return setSaid({ tone: 'error', text: result.error })
      await props.onChanged()
      const told = result.devices.length
      setSaid({
        tone: 'ok',
        text: !result.changed
          ? 'Nothing had changed.'
          : `Saved as version ${result.preset.version}.${told ? ` ${deviceNames(result.devices, devices)} will switch to it.` : ''}`,
      })
    })
  }

  const page = PAGES.find((p) => p.sub === props.sub) ?? PAGES[0]

  return (
    <>
      <SubHeader>
        <label className="flex items-center gap-2 text-face-muted">
          Preset
          <Select aria-label="Preset" value={id} onChange={(e) => choose(e.target.value)}>
            <option value={BUILTIN_PRESET}>Built-in</option>
            {presets.presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} (version {p.version})
              </option>
            ))}
          </Select>
        </label>
        <nav className="flex flex-wrap gap-1">
          {PAGES.map((p) => (
            <Tab key={p.sub} to={p.sub ? `/face/${p.sub}` : '/face'} current={p === page}>
              {p.label}
            </Tab>
          ))}
        </nav>
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {said ? (
            <span className={said.tone === 'ok' ? 'text-face-good' : 'max-w-[36rem] text-face-bad'}>{said.text}</span>
          ) : unsaved ? (
            <span className="text-face-warn">Changes not saved</span>
          ) : null}
          <Btn small disabled={action.busy || full} onClick={() => create(null)} title="A copy of the built-in preset">
            New
          </Btn>
          {preset && (
            <Btn small disabled={action.busy || full} onClick={() => create(preset)} title="A copy of this preset as it was last saved">
              Duplicate
            </Btn>
          )}
          <Btn
            small
            tone="accent"
            disabled={!session || action.busy || !unsaved || (id === BUILTIN_PRESET && full)}
            onClick={save}
            title={id === BUILTIN_PRESET ? 'The built-in can\'t be changed: this keeps your changes as a new preset' : 'Makes the next version, and tells the devices wearing this preset'}
          >
            {action.busy ? 'Saving…' : id === BUILTIN_PRESET ? 'Save as a new preset' : 'Save'}
          </Btn>
        </span>
      </SubHeader>

      {action.error && (
        <div className="mx-auto w-full max-w-[1100px] px-4 pt-4">
          <Notice>{action.error}</Notice>
        </div>
      )}

      {page.sub === '' ? (
        <PresetPage
          preset={preset}
          presets={presets}
          devices={devices}
          unsaved={unsaved}
          onChanged={props.onChanged}
          onChoose={remember}
          onReload={() => setReload((n) => n + 1)}
        />
      ) : loaded.status === 'loading' ? (
        <Loading />
      ) : loaded.status === 'failed' ? (
        <Page>
          <Notice>Couldn't open {name}: {loaded.error}</Notice>
        </Page>
      ) : (
        <>
          {(page.sub === 'emotions' || page.sub === 'verbs') && (
            <>
              <div className="mx-auto flex w-full max-w-[1600px] flex-wrap items-center gap-2 px-4 pt-3 text-[0.8rem] text-face-muted">
                <label className="flex items-center gap-2">
                  The emotion and verb buttons also drive
                  <Select aria-label="Bus the buttons also drive" value={driving} onChange={(e) => setDriving(e.target.value)}>
                    <option value="">nothing but this preview</option>
                    {props.buses.map((b) => (
                      <option key={b.id} value={b.id}>
                        whatever follows {b.name}
                      </option>
                    ))}
                  </Select>
                </label>
                {driving && <span>A device shows these on the face it already has, not on unsaved changes.</span>}
              </div>
              <FaceSimulator key={`${id}:${reload}`} fc={loaded.session.fc} mode={page.sub === 'verbs' ? 'verbTimeline' : 'blend'} />
            </>
          )}
          {page.sub === 'general' && <GeneralPage key={`${id}:${reload}`} fc={loaded.session.fc} />}
          {page.sub === 'triggers' && <TriggersPage key={`${id}:${reload}`} fc={loaded.session.fc} />}
          {page.sub === 'colours' && <ColoursPage key={`${id}:${reload}`} fc={loaded.session.fc} />}
        </>
      )}
    </>
  )
}
