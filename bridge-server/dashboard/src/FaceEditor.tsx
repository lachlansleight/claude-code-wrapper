import { useEffect, useState } from 'react'
import { api, BUILTIN_PRESET, explain, type Device, type Preset, type PresetList } from './api'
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
  TextLink,
  useAction,
} from './ui'

// The Face Editor. A face preset is everything that makes a device's face
// its own: its emotions, verbs, sounds and colours, and which verb each of
// the firmware's triggers plays. An account keeps several, and gives one to
// each device on that device's page.
//
// This is the part of the editor that keeps presets: making, copying,
// renaming and deleting them, and going back to an earlier version. The
// pages that edit what is in one are not here yet, so for now every preset
// is a copy of the built-in or of another.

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

function Versions(props: { preset: Preset; onChanged: () => Promise<void> }): JSX.Element {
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
                  onClick={() =>
                    void action.run(async () => {
                      await api('POST', `/api/presets/${encodeURIComponent(preset.id)}/restore`, { version: v.version })
                      await props.onChanged()
                    })
                  }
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

export function FaceEditorPage(props: {
  presets: PresetList | null
  error: unknown
  devices: Device[]
  onChanged: () => Promise<void>
}): JSX.Element {
  const { presets, devices } = props
  const [selected, setSelected] = useState(remembered)
  const action = useAction()

  const choose = (id: string): void => {
    setSelected(id)
    try {
      localStorage.setItem(SELECTED_KEY, id)
    } catch {
      // No storage: the choice lasts as long as the page does.
    }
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

  const preset = presets.presets.find((p) => p.id === selected) ?? null
  const full = presets.presets.length >= presets.max

  /** A new preset: a copy of the one showing, or of the built-in. */
  const create = (copyOf: Preset | null): void => {
    void action.run(async () => {
      const name = copyOf ? `Copy of ${copyOf.name}` : 'New preset'
      const made = await api<{ preset: Preset }>('POST', '/api/presets', {
        name,
        ...(copyOf ? { copy_of: copyOf.id } : {}),
      })
      await props.onChanged()
      choose(made.preset.id)
    })
  }

  // A device given no preset is on the built-in, but only robots and the
  // desktop apps have a face to wear.
  const hasFace = (id: string): boolean => {
    const kind = devices.find((d) => d.id === id)?.kind
    return kind === 'robot' || kind === 'app'
  }
  const wearing = preset ? preset.devices : presets.builtin.devices.filter(hasFace)

  return (
    <>
      <SubHeader>
        <label className="flex items-center gap-2 text-face-muted">
          Preset
          <Select aria-label="Preset" value={preset ? preset.id : BUILTIN_PRESET} onChange={(e) => choose(e.target.value)}>
            <option value={BUILTIN_PRESET}>Built-in</option>
            {presets.presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} (version {p.version})
              </option>
            ))}
          </Select>
        </label>
        <Btn small tone="accent" disabled={action.busy || full} onClick={() => create(null)} title="A copy of the built-in preset">
          New preset
        </Btn>
        {preset && (
          <Btn small disabled={action.busy || full} onClick={() => create(preset)}>
            Duplicate
          </Btn>
        )}
        <span className="ml-auto text-[0.8rem] text-face-muted">
          {plural(presets.presets.length, 'preset', 'presets')} of {presets.max}
        </span>
      </SubHeader>

      <Page>
        {action.error && <Notice>{action.error}</Notice>}
        {preset ? (
          <>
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
                <Confirm
                  label="Delete preset"
                  question={
                    preset.devices.length > 0
                      ? `${deviceNames(preset.devices, devices)} ${preset.devices.length === 1 ? 'wears' : 'wear'} this face and will go back to the built-in one. Every version is deleted.`
                      : 'Every version is deleted. No device is wearing it.'
                  }
                  onConfirm={async () => {
                    await api('DELETE', `/api/presets/${encodeURIComponent(preset.id)}`)
                    choose(BUILTIN_PRESET)
                    await props.onChanged()
                  }}
                />
              }
            />
          </>
        ) : (
          <PageHead
            title="Built-in"
            sub="The face compiled into every robot and every copy of the app. A device runs it until it is given a preset, and a new preset starts as a copy of it. It can't be changed here."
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

        {preset && <Versions preset={preset} onChanged={props.onChanged} />}

        <Panel title="Editing">
          <Hint>
            What is in a preset can't be changed here yet. A new preset starts as a copy of the built-in face, or of
            another preset. The pages for editing its emotions, verbs, triggers and colours come next.
          </Hint>
        </Panel>
      </Page>
    </>
  )
}
