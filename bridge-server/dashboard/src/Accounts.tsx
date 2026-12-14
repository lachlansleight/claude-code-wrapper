import { useEffect, useState, type FormEvent } from 'react'
import { api, type Bus, type Device, type DeviceKind, type PresetList } from './api'
import { navigate } from './hooks'
import {
  Btn,
  Code,
  Copyable,
  deviceLine,
  Dot,
  Empty,
  Field,
  Form,
  HEADING,
  Hint,
  Input,
  kindLabel,
  Line,
  Link,
  Notice,
  PageHead,
  Panel,
  RowItem,
  Rows,
  Select,
  TextLink,
  useAction,
} from './ui'

// The pages only a hosted bridge has: an account's buses and devices, and
// adding to them.

export function BusesPage(props: { buses: Bus[]; devices: Device[]; onChanged: () => Promise<void> }): JSX.Element {
  const [name, setName] = useState('')
  const action = useAction()

  const create = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    await action.run(async () => {
      const { bus } = await api<{ bus: Bus }>('POST', '/api/buses', { name })
      setName('')
      await props.onChanged()
      navigate(`/bus/${encodeURIComponent(bus.id)}`)
    })
  }

  return (
    <>
      <PageHead
        title="Buses"
        sub="A bus carries one stream of agent events. Whatever follows a bus shows what is published to it."
      />
      <Panel>
        {props.buses.length === 0 ? (
          <Empty>No buses yet. Make one below, then point an agent and a robot at it.</Empty>
        ) : (
          <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-2 p-0">
            {props.buses.map((bus) => {
              const following = props.devices.filter((d) => d.online && d.bus === bus.id)
              return (
                <li key={bus.id}>
                  <Link
                    to={`/bus/${encodeURIComponent(bus.id)}`}
                    className="flex h-full flex-col gap-1 border border-face-border bg-face-bg px-3 py-2 hover:border-face-accent"
                  >
                    <strong className="font-medium">{bus.name}</strong>
                    <span className="text-[0.8rem] text-face-muted">
                      {following.length === 0 ? 'Nothing connected' : following.map((d) => d.name).join(', ')}
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
        <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => void create(e)}>
          <Input
            value={name}
            maxLength={60}
            placeholder="Name, such as Cursor"
            aria-label="New bus name"
            onChange={(e) => setName(e.target.value)}
          />
          <Btn type="submit" tone="accent" disabled={action.busy || !name.trim()}>
            New bus
          </Btn>
        </form>
        {action.error && <Notice>{action.error}</Notice>}
      </Panel>
    </>
  )
}

/** Typing the code a device is showing, to add it to the account. */
export function PairForm(props: { buses: Bus[]; initialCode?: string; onPaired: (device: Device) => Promise<void> }): JSX.Element {
  const [code, setCode] = useState(props.initialCode ?? '')
  const [name, setName] = useState('')
  const [bus, setBus] = useState(props.buses[0]?.id ?? '')
  const [waiting, setWaiting] = useState<{ kind: DeviceKind; model?: string; name?: string } | null>(null)
  const lookup = useAction()
  const claim = useAction()

  useEffect(() => {
    if (!bus && props.buses[0]) setBus(props.buses[0].id)
  }, [props.buses, bus])

  // A code that arrived in the address is looked up straight away.
  useEffect(() => {
    if (props.initialCode) void find(props.initialCode)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.initialCode])

  const find = async (value: string): Promise<void> => {
    setWaiting(null)
    await lookup.run(async () => {
      const found = await api<{ kind: DeviceKind; model?: string; name?: string }>(
        'GET',
        `/api/pair/lookup?code=${encodeURIComponent(value)}`,
      )
      setWaiting(found)
      if (!name) setName(found.name ?? (found.kind === 'robot' ? 'My robot' : found.kind === 'app' ? 'My computer' : ''))
    })
  }

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    if (!waiting) return void find(code)
    await claim.run(async () => {
      const { device } = await api<{ device: Device }>('POST', '/api/pair/claim', { user_code: code, name, bus })
      await props.onPaired(device)
    })
  }

  return (
    <Form onSubmit={(e) => void submit(e)}>
      <Field label="Code shown on the device">
        <Input
          value={code}
          autoFocus={!props.initialCode}
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          placeholder="ABCD-EFGH"
          className="font-mono text-lg uppercase tracking-[0.2em]"
          onChange={(e) => {
            setCode(e.target.value)
            setWaiting(null)
          }}
        />
      </Field>
      {waiting && (
        <>
          <p className="m-0 text-sm text-face-good">
            Found a {kindLabel(waiting.kind).toLowerCase()}
            {waiting.model ? ` (${waiting.model})` : ''} waiting to be added.
          </p>
          <Field label="Name">
            <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Bus to follow">
            <Select value={bus} onChange={(e) => setBus(e.target.value)}>
              {props.buses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
        </>
      )}
      <div>
        <Btn
          type="submit"
          tone="accent"
          disabled={lookup.busy || claim.busy || code.trim().length < 8 || (waiting !== null && !name.trim())}
        >
          {waiting ? 'Add to my account' : 'Find device'}
        </Btn>
      </div>
      {(lookup.error ?? claim.error) && <Notice>{lookup.error ?? claim.error}</Notice>}
    </Form>
  )
}

const PRE = 'm-0 overflow-x-auto border border-face-border bg-face-bg px-3 py-2 font-mono text-[0.78rem] leading-relaxed'

/** The key for a machine or tool, shown once, with how to use it. */
function NewKey(props: { device: Device; secret: string; buses: Bus[]; onDone: () => void }): JSX.Element {
  const [bus, setBus] = useState(props.buses[0]?.id ?? '')
  const origin = location.origin
  const forwarder = `export BRIDGE_URL=${origin}\nexport BRIDGE_TOKEN=${props.secret}\nexport BRIDGE_BUS=${bus}`
  const relay =
    `BRIDGE_TOKEN="$(openssl rand -hex 24)" BRIDGE_UPSTREAM_KEY=${props.secret} \\\n` +
    `  node bridge-server/dist/index.js --upstream ${origin} --upstream-bus ${bus}`
  return (
    <div className="flex flex-col gap-3 text-sm">
      <Notice tone="ok">
        {props.device.name} is added. This is its key. Copy it now: it is not shown again, and anyone who has it
        can read and publish on every bus in this account.
      </Notice>
      <p className="m-0">
        <Copyable text={props.secret} label="key" secret />
      </p>
      <label className="flex flex-wrap items-center gap-2 text-[0.8rem] text-face-muted">
        Show setup for bus
        <Select value={bus} onChange={(e) => setBus(e.target.value)}>
          {props.buses.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
      </label>
      <h3 className={HEADING}>A machine with no Sultana app</h3>
      <Hint>
        Run a bridge there that relays to this one. The agents on that machine are set up exactly as for a local
        bridge, and the robot gets everything, including the agent's text between tool calls.
      </Hint>
      <pre className={PRE}>{relay}</pre>
      <h3 className={HEADING}>Hooks sent straight here</h3>
      <Hint>
        Set these where the agent's hook forwarder runs (see the forwarders' README). Simpler, with nothing to keep
        running. Claude Code needs its forwarder for this, in place of the plugin.
      </Hint>
      <pre className={PRE}>{forwarder}</pre>
      <h3 className={HEADING}>Another tool</h3>
      <Hint>
        Give it this address (<Code>{origin}</Code>), the key, and the bus ID <Code>{bus}</Code>.
      </Hint>
      <div>
        <Btn tone="accent" onClick={props.onDone}>
          Done
        </Btn>
      </div>
    </div>
  )
}

function AddMachine(props: { buses: Bus[]; onChanged: () => Promise<void>; onClose: () => void }): JSX.Element {
  const [name, setName] = useState('')
  const [kind, setKind] = useState<DeviceKind>('agent')
  const [made, setMade] = useState<{ device: Device; key: string } | null>(null)
  const action = useAction()

  if (made) return <NewKey device={made.device} secret={made.key} buses={props.buses} onDone={props.onClose} />

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    await action.run(async () => {
      setMade(await api<{ device: Device; key: string }>('POST', '/api/devices', { name, kind }))
      await props.onChanged()
    })
  }
  return (
    <Form onSubmit={(e) => void submit(e)}>
      <Field label="Name">
        <Input autoFocus value={name} maxLength={60} placeholder="Devbox" onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="What it is">
        <Select value={kind} onChange={(e) => setKind(e.target.value as DeviceKind)}>
          <option value="agent">A machine that runs an agent</option>
          <option value="tool">A tool</option>
        </Select>
      </Field>
      <div>
        <Btn type="submit" tone="accent" disabled={action.busy || !name.trim()}>
          Make a key
        </Btn>
      </div>
      {action.error && <Notice>{action.error}</Notice>}
    </Form>
  )
}

export function DevicesPage(props: {
  buses: Bus[]
  devices: Device[]
  presets: PresetList | null
  onChanged: () => Promise<void>
}): JSX.Element {
  const [adding, setAdding] = useState<'robot' | 'machine' | null>(null)
  const busName = (id: string): string => props.buses.find((b) => b.id === id)?.name ?? 'a deleted bus'
  /** The face a device wears, for the ones that have a face. */
  const face = (d: Device): string | null => {
    if (d.kind !== 'robot' && d.kind !== 'app') return null
    if (!d.preset) return 'Built-in face'
    return props.presets?.presets.find((p) => p.id === d.preset)?.name ?? null
  }

  return (
    <>
      <PageHead
        title="Devices"
        sub="Everything that connects to your buses: robots, computers running the Sultana app, and other machines and tools. Each has its own key, which you can take away here."
      />
      <Panel>
        {props.devices.length === 0 ? (
          <Empty>No devices yet.</Empty>
        ) : (
          <Rows>
            {props.devices.map((d) => (
              <RowItem key={d.id}>
                <span>
                  <TextLink to={`/device/${encodeURIComponent(d.id)}`}>{d.name}</TextLink>
                  <span className="text-face-muted">
                    {' '}
                    · {kindLabel(d.kind)}
                    {face(d) ? ` · ${face(d)}` : ''}
                  </span>
                </span>
                <Dot on={d.online} label={deviceLine(d, busName)} />
              </RowItem>
            ))}
          </Rows>
        )}
      </Panel>

      {adding === null && (
        <Line>
          <Btn tone="accent" onClick={() => setAdding('robot')}>
            Add a robot or a computer
          </Btn>
          <Btn onClick={() => setAdding('machine')}>Add a machine or tool</Btn>
        </Line>
      )}
      {adding === 'robot' && (
        <Panel
          title="Add a robot or a computer"
          aside={
            <Btn small tone="quiet" onClick={() => setAdding(null)}>
              Cancel
            </Btn>
          }
        >
          <Hint>
            A robot set up for Sultana cloud shows a code on its screen. The Sultana app shows one when you choose
            Sign In in its settings.
          </Hint>
          <PairForm
            buses={props.buses}
            onPaired={async (device) => {
              await props.onChanged()
              setAdding(null)
              navigate(`/device/${encodeURIComponent(device.id)}`)
            }}
          />
        </Panel>
      )}
      {adding === 'machine' && (
        <Panel
          title="Add a machine or tool"
          aside={
            <Btn small tone="quiet" onClick={() => setAdding(null)}>
              Close
            </Btn>
          }
        >
          <AddMachine buses={props.buses} onChanged={props.onChanged} onClose={() => setAdding(null)} />
        </Panel>
      )}
    </>
  )
}

/** Where a device's pairing link lands: the code is already filled in. */
export function PairPage(props: { code: string; buses: Bus[]; onChanged: () => Promise<void> }): JSX.Element {
  const [paired, setPaired] = useState<Device | null>(null)
  return (
    <>
      <PageHead
        title="Add a device"
        sub="This adds the device showing the code to your account and gives it its key."
      />
      <Panel>
        {paired ? (
          <>
            <Notice tone="ok">
              {paired.name} is added. It collects its key on its own within a few seconds; you can close this page.
            </Notice>
            <p className="m-0 text-sm">
              <TextLink to={`/device/${encodeURIComponent(paired.id)}`}>Open {paired.name}</TextLink>
            </p>
          </>
        ) : (
          <PairForm
            buses={props.buses}
            initialCode={props.code}
            onPaired={async (device) => {
              await props.onChanged()
              setPaired(device)
            }}
          />
        )}
      </Panel>
    </>
  )
}
