import { useEffect, useState, type FormEvent } from 'react'
import { api, type Bus, type Device, type DeviceKind } from './api'
import { navigate } from './hooks'
import { Copyable, deviceLine, Dot, Empty, kindLabel, Link, Notice, Panel, useAction } from './ui'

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
      <header className="page-head">
        <div>
          <h1>Buses</h1>
          <p className="sub">
            A bus carries one stream of agent events. Whatever follows a bus shows what is published to it.
          </p>
        </div>
      </header>

      <Panel>
        {props.buses.length === 0 ? (
          <Empty>No buses yet. Make one below, then point an agent and a robot at it.</Empty>
        ) : (
          <ul className="cards">
            {props.buses.map((bus) => {
              const following = props.devices.filter((d) => d.online && d.bus === bus.id)
              return (
                <li key={bus.id}>
                  <Link to={`/bus/${encodeURIComponent(bus.id)}`} className="card">
                    <strong>{bus.name}</strong>
                    <span className="muted">
                      {following.length === 0
                        ? 'Nothing connected'
                        : following.map((d) => d.name).join(', ')}
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
        <form className="inline spaced" onSubmit={(e) => void create(e)}>
          <input
            value={name}
            maxLength={60}
            placeholder="Name, such as Cursor"
            aria-label="New bus name"
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" disabled={action.busy || !name.trim()}>
            New bus
          </button>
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
      if (!name) setName(found.name ?? (found.kind === 'robot' ? 'My robot' : found.kind === 'app' ? 'My Mac' : ''))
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
    <form className="form" onSubmit={(e) => void submit(e)}>
      <label>
        Code shown on the device
        <input
          value={code}
          autoFocus={!props.initialCode}
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          placeholder="ABCD-EFGH"
          className="code-input"
          onChange={(e) => {
            setCode(e.target.value)
            setWaiting(null)
          }}
        />
      </label>
      {waiting && (
        <>
          <p className="found">
            Found a {kindLabel(waiting.kind).toLowerCase()}
            {waiting.model ? ` (${waiting.model})` : ''} waiting to be added.
          </p>
          <label>
            Name
            <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Bus to follow
            <select value={bus} onChange={(e) => setBus(e.target.value)}>
              {props.buses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      <div>
        <button type="submit" disabled={lookup.busy || claim.busy || code.trim().length < 8 || (waiting !== null && !name.trim())}>
          {waiting ? 'Add to my account' : 'Find device'}
        </button>
      </div>
      {(lookup.error ?? claim.error) && <Notice>{lookup.error ?? claim.error}</Notice>}
    </form>
  )
}

/** The key for a machine or tool, shown once, with how to use it. */
function NewKey(props: { device: Device; secret: string; buses: Bus[]; onDone: () => void }): JSX.Element {
  const [bus, setBus] = useState(props.buses[0]?.id ?? '')
  const origin = location.origin
  const forwarder = `export BRIDGE_URL=${origin}\nexport BRIDGE_TOKEN=${props.secret}\nexport BRIDGE_BUS=${bus}`
  const relay =
    `BRIDGE_TOKEN="$(openssl rand -hex 24)" BRIDGE_UPSTREAM_KEY=${props.secret} \\\n` +
    `  node bridge-server/dist/index.js --upstream ${origin} --upstream-bus ${bus}`
  return (
    <div className="new-key">
      <Notice tone="ok">
        {props.device.name} is added. This is its key. Copy it now: it is not shown again, and anyone who has it
        can read and publish on every bus in this account.
      </Notice>
      <p>
        <Copyable text={props.secret} label="key" secret />
      </p>
      <label className="row-label">
        Show setup for bus
        <select value={bus} onChange={(e) => setBus(e.target.value)}>
          {props.buses.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      <h3>A machine with no Sultana app</h3>
      <p>
        Run a bridge there that relays to this one. The agents on that machine are set up exactly as for a local
        bridge, and the robot gets everything, including the agent's text between tool calls.
      </p>
      <pre>{relay}</pre>
      <h3>Hooks sent straight here</h3>
      <p>
        Set these where the agent's hook forwarder runs (see the forwarders' README). Simpler, with nothing to keep
        running. Claude Code needs its forwarder for this, in place of the plugin.
      </p>
      <pre>{forwarder}</pre>
      <h3>The face editor, or another tool</h3>
      <p>
        Give it this address (<code>{origin}</code>), the key, and the bus ID <code>{bus}</code>.
      </p>
      <button type="button" onClick={props.onDone}>
        Done
      </button>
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
    <form className="form" onSubmit={(e) => void submit(e)}>
      <label>
        Name
        <input autoFocus value={name} maxLength={60} placeholder="Devbox" onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        What it is
        <select value={kind} onChange={(e) => setKind(e.target.value as DeviceKind)}>
          <option value="agent">A machine that runs an agent</option>
          <option value="tool">A tool, such as the face editor</option>
        </select>
      </label>
      <div>
        <button type="submit" disabled={action.busy || !name.trim()}>
          Make a key
        </button>
      </div>
      {action.error && <Notice>{action.error}</Notice>}
    </form>
  )
}

export function DevicesPage(props: { buses: Bus[]; devices: Device[]; onChanged: () => Promise<void> }): JSX.Element {
  const [adding, setAdding] = useState<'robot' | 'machine' | null>(null)
  const busName = (id: string): string => props.buses.find((b) => b.id === id)?.name ?? 'a deleted bus'

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Devices</h1>
          <p className="sub">
            Everything that connects to your buses: robots, Macs running the Sultana app, and other machines and
            tools. Each has its own key, which you can take away here.
          </p>
        </div>
      </header>

      <Panel>
        {props.devices.length === 0 ? (
          <Empty>No devices yet.</Empty>
        ) : (
          <ul className="rows tall">
            {props.devices.map((d) => (
              <li key={d.id}>
                <span>
                  <Link to={`/device/${encodeURIComponent(d.id)}`}>{d.name}</Link>
                  <span className="muted"> · {kindLabel(d.kind)}</span>
                </span>
                <Dot on={d.online} label={deviceLine(d, busName)} />
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {adding === null && (
        <div className="actions">
          <button type="button" onClick={() => setAdding('robot')}>
            Add a robot or a Mac
          </button>
          <button type="button" className="secondary" onClick={() => setAdding('machine')}>
            Add a machine or tool
          </button>
        </div>
      )}
      {adding === 'robot' && (
        <Panel
          title="Add a robot or a Mac"
          aside={
            <button type="button" className="small quiet" onClick={() => setAdding(null)}>
              Cancel
            </button>
          }
        >
          <p className="hint">
            A robot set up for Sultana cloud shows a code on its screen. The Mac app shows one when you choose Sign
            In in its settings.
          </p>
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
            <button type="button" className="small quiet" onClick={() => setAdding(null)}>
              Close
            </button>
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
      <header className="page-head">
        <div>
          <h1>Add a device</h1>
          <p className="sub">This adds the device showing the code to your account and gives it its key.</p>
        </div>
      </header>
      <Panel>
        {paired ? (
          <>
            <Notice tone="ok">
              {paired.name} is added. It collects its key on its own within a few seconds; you can close this page.
            </Notice>
            <p>
              <Link to={`/device/${encodeURIComponent(paired.id)}`}>Open {paired.name}</Link>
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
