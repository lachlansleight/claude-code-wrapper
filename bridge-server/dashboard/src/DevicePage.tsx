import { useEffect, useState } from 'react'
import { api, sendTo, type Bus, type Client, type Device, type DeviceState } from './api'
import { navigate } from './hooks'
import { clientName, Confirm, Dot, kindLabel, Link, looksLikeRobot, Notice, Panel, Renamable, useAction } from './ui'

/** A device as this page needs it, whether it came from an account's records or a local connection. */
export interface Target {
  /** What messages are addressed to: a device ID, or a connection's ID on a local bridge. */
  id: string
  name: string
  robot: boolean
  kind: string
  online: boolean
  bus: string | null
  state?: DeviceState
  /** Set when this is a recorded device (hosted), which can be renamed and removed. */
  device?: Device
}

export function targetFromDevice(device: Device): Target {
  return {
    id: device.id,
    name: device.name,
    robot: device.kind === 'robot',
    kind: kindLabel(device.kind),
    online: device.online,
    bus: device.bus,
    state: device.state,
    device,
  }
}

export function targetFromClient(client: Client): Target {
  const robot = looksLikeRobot(client)
  return {
    id: client.client_id,
    name: clientName(client),
    robot,
    kind: robot ? 'Robot' : 'Connection',
    online: true,
    bus: client.bus,
    state: client.state,
  }
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const n = parseInt(hex.slice(1), 16)
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }
}

const COLOURS = [
  { key: 'background', label: 'Background', fallback: '#000000' },
  { key: 'foreground', label: 'Face', fallback: '#ffffff' },
] as const

const DISPLAY_MODES = [
  { value: 'face', label: 'Face' },
  { value: 'text', label: 'Text' },
  { value: 'debug', label: 'Debug' },
] as const

function RobotSettings(props: { target: Target }): JSX.Element {
  const { target } = props
  const state = target.state
  const action = useAction()
  const [sent, setSent] = useState<string | null>(null)
  // What was last chosen here, shown until the robot reports its own state.
  const [mode, setMode] = useState<string | undefined>(state?.display_mode)
  const [armOff, setArmOff] = useState<boolean | undefined>(state?.motors_disabled)
  const [colours, setColours] = useState<Record<string, string>>({})
  const [angle, setAngle] = useState(0)
  const [volume, setVolume] = useState<number>(state?.sound_volume ?? 50)
  const [muted, setMuted] = useState<boolean | undefined>(state?.sound_muted)
  // Only a robot that reports a volume has a speaker to set.
  const hasSpeaker = typeof state?.sound_volume === 'number'

  useEffect(() => {
    if (state?.display_mode) setMode(state.display_mode)
    if (typeof state?.motors_disabled === 'boolean') setArmOff(state.motors_disabled)
  }, [state?.display_mode, state?.motors_disabled])
  useEffect(() => {
    if (typeof state?.sound_volume === 'number') setVolume(state.sound_volume)
    if (typeof state?.sound_muted === 'boolean') setMuted(state.sound_muted)
  }, [state?.sound_volume, state?.sound_muted])

  const send = (message: Record<string, unknown>, what: string): void => {
    setSent(null)
    void action.run(async () => {
      await sendTo(target.id, message)
      setSent(what)
    })
  }
  // Not disabled while a send is under way: leaving the colour picker sends,
  // and that must not swallow the click that took the focus away.
  const disabled = !target.online

  return (
    <Panel title="Robot settings" aside={!state && target.online ? <span className="muted">This robot's firmware doesn't report its settings, so they are shown as last set here.</span> : undefined}>
      <div className="settings">
        <div className="setting">
          <div>
            <h3>Display</h3>
            <p>What the screen shows: the face, the agent's text, or debugging numbers.</p>
          </div>
          <div className="segmented" role="group" aria-label="Display">
            {DISPLAY_MODES.map((m) => (
              <button
                key={m.value}
                type="button"
                disabled={disabled}
                aria-pressed={mode === m.value}
                onClick={() => {
                  setMode(m.value)
                  send({ type: 'config_change', display_mode: m.value }, `Display set to ${m.label.toLowerCase()}.`)
                }}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <div className="setting">
          <div>
            <h3>Arm movement</h3>
            <p>Off holds the arm still at its centre.</p>
          </div>
          <div className="segmented" role="group" aria-label="Arm movement">
            {[
              { off: false, label: 'On' },
              { off: true, label: 'Off' },
            ].map((o) => (
              <button
                key={o.label}
                type="button"
                disabled={disabled}
                aria-pressed={armOff === o.off}
                onClick={() => {
                  setArmOff(o.off)
                  send({ type: 'config_change', motors_disabled: o.off }, `Arm movement turned ${o.label.toLowerCase()}.`)
                }}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>

        <div className="setting">
          <div>
            <h3>Test the arm</h3>
            <p>Holds the arm at an angle for three seconds, then hands it back to the face.</p>
          </div>
          <div className="arm-test">
            <input
              type="range"
              min={-90}
              max={90}
              step={1}
              value={angle}
              aria-label="Arm angle in degrees"
              onChange={(e) => setAngle(Number(e.target.value))}
            />
            <output>{angle}°</output>
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                send({ type: 'set_servo_position', angle, duration_ms: 3000 }, `Arm held at ${angle}° for three seconds.`)
              }
            >
              Move
            </button>
          </div>
        </div>

        {hasSpeaker && (
          <div className="setting">
            <div>
              <h3>Sound</h3>
              <p>How loud the speaker is. Muting keeps the volume for later. The robot remembers both.</p>
            </div>
            <div className="arm-test">
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={volume}
                disabled={disabled}
                aria-label="Speaker volume, percent"
                onChange={(e) => setVolume(Number(e.target.value))}
                // Sent when the slider is let go, not on every step of a drag.
                onPointerUp={() => send({ type: 'config_change', sound_volume: volume }, `Volume set to ${volume}%.`)}
                onKeyUp={() => send({ type: 'config_change', sound_volume: volume }, `Volume set to ${volume}%.`)}
              />
              <output>{volume}%</output>
              <div className="segmented" role="group" aria-label="Sound">
                {[
                  { muted: false, label: 'On' },
                  { muted: true, label: 'Muted' },
                ].map((o) => (
                  <button
                    key={o.label}
                    type="button"
                    disabled={disabled}
                    aria-pressed={muted === o.muted}
                    onClick={() => {
                      setMuted(o.muted)
                      send({ type: 'config_change', sound_muted: o.muted }, o.muted ? 'Sound muted.' : 'Sound turned on.')
                    }}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        <div className="setting">
          <div>
            <h3>Colours</h3>
            <p>The face's background and line colour. The robot remembers them.</p>
          </div>
          <div className="colours">
            {COLOURS.map((c) => {
              const value = colours[c.key] ?? state?.colors?.[c.key] ?? c.fallback
              return (
                <label key={c.key}>
                  <input
                    type="color"
                    value={value}
                    disabled={disabled}
                    onChange={(e) => setColours((old) => ({ ...old, [c.key]: e.target.value }))}
                    // Sent when the picker closes, not on every drag of it.
                    onBlur={(e) => {
                      if (colours[c.key] === undefined) return
                      send({ type: 'setColor', key: c.key, ...hexToRgb(e.target.value) }, `${c.label} colour set.`)
                    }}
                  />
                  {c.label}
                </label>
              )
            })}
          </div>
        </div>
      </div>
      {!target.online && <Notice>It isn't connected, so settings can't be changed right now.</Notice>}
      {action.error && <Notice>{action.error}</Notice>}
      {sent && !action.error && <Notice tone="ok">{sent}</Notice>}
    </Panel>
  )
}

function FollowBus(props: { target: Target; buses: Bus[] }): JSX.Element {
  const { target, buses } = props
  const action = useAction()
  const [told, setTold] = useState<string | null>(null)
  return (
    <Panel title="Bus">
      <div className="setting">
        <div>
          <h3>Follows</h3>
          <p>The device remembers its bus. Changing it here tells the device, which switches over at once.</p>
        </div>
        <select
          aria-label="Bus this device follows"
          value={target.bus ?? ''}
          disabled={!target.online || action.busy}
          onChange={(e) => {
            const bus = e.target.value
            setTold(null)
            void action.run(async () => {
              await sendTo(target.id, { type: 'device.set_bus', bus })
              setTold(buses.find((b) => b.id === bus)?.name ?? bus)
            })
          }}
        >
          {!target.bus && <option value="">No bus</option>}
          {buses.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </div>
      {!target.online && <Notice>It isn't connected, so it can't be moved right now.</Notice>}
      {action.error && <Notice>{action.error}</Notice>}
      {told && !action.error && <Notice tone="ok">Told it to follow {told}.</Notice>}
    </Panel>
  )
}

export function DevicePage(props: {
  target: Target
  buses: Bus[]
  hosted: boolean
  onChanged: () => Promise<void>
}): JSX.Element {
  const { target, buses, hosted } = props
  const device = target.device
  const busName = buses.find((b) => b.id === target.bus)?.name
  const facts = [target.kind, target.state?.model ?? device?.model, target.state?.fw && `firmware ${target.state.fw}`]
    .filter(Boolean)
    .join(' · ')

  return (
    <>
      <header className="page-head">
        <div>
          <Link to={hosted ? '/devices' : '/'} className="back">
            {hosted ? 'Devices' : 'This bridge'}
          </Link>
          <h1>
            {device ? (
              <Renamable
                name={target.name}
                onRename={async (name) => {
                  await api('PATCH', `/api/devices/${encodeURIComponent(device.id)}`, { name })
                  await props.onChanged()
                }}
              />
            ) : (
              target.name
            )}
          </h1>
          <p className="sub">
            {facts}
            {facts && ' · '}
            <Dot
              on={target.online}
              label={target.online ? (busName ? `Online, following ${busName}` : 'Online') : 'Offline'}
            />
          </p>
        </div>
        {device && (
          <Confirm
            label="Remove device"
            question="Its key stops working at once. To use it again it has to be paired again."
            onConfirm={async () => {
              await api('DELETE', `/api/devices/${encodeURIComponent(device.id)}`)
              await props.onChanged()
              navigate('/devices')
            }}
          />
        )}
      </header>

      {hosted && <FollowBus target={target} buses={buses} />}
      {target.robot && <RobotSettings target={target} />}
      {!target.robot && !hosted && (
        <Panel>
          <p className="empty">There is nothing to set on this connection.</p>
        </Panel>
      )}
    </>
  )
}
