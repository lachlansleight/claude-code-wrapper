import { useEffect, useState } from 'react'
import { api, BUILTIN_PRESET, sendTo, type Bus, type Client, type Device, type DeviceState, type PresetList } from './api'
import { navigate } from './hooks'
import {
  ago,
  Btn,
  clientName,
  Confirm,
  Dot,
  Empty,
  kindLabel,
  looksLikeRobot,
  Notice,
  PageHead,
  Panel,
  Renamable,
  Segmented,
  Select,
  Setting,
  TextLink,
  useAction,
} from './ui'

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

const DISPLAY_MODES = [
  { value: 'face', label: 'Face' },
  { value: 'text', label: 'Text' },
  { value: 'debug', label: 'Debug' },
] as const

const SETTINGS = 'divide-y divide-face-border'

function RobotSettings(props: { target: Target }): JSX.Element {
  const { target } = props
  const state = target.state
  const action = useAction()
  const [sent, setSent] = useState<string | null>(null)
  // What was last chosen here, shown until the robot reports its own state.
  const [mode, setMode] = useState<string | undefined>(state?.display_mode)
  const [armOff, setArmOff] = useState<boolean | undefined>(state?.motors_disabled)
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
  // Not disabled while a send is under way: one setting can follow another
  // without waiting.
  const disabled = !target.online

  return (
    <Panel
      title="Robot settings"
      aside={
        !state && target.online ? (
          <span className="text-[0.8rem] text-face-muted">
            This robot's firmware doesn't report its settings, so they are shown as last set here.
          </span>
        ) : undefined
      }
    >
      <div className={SETTINGS}>
        <Setting title="Display" hint="What the screen shows: the face, the agent's text, or debugging numbers.">
          <Segmented
            label="Display"
            value={mode}
            options={DISPLAY_MODES}
            disabled={disabled}
            onChange={(value) => {
              setMode(value)
              send({ type: 'config_change', display_mode: value }, `Display set to ${value}.`)
            }}
          />
        </Setting>

        <Setting title="Arm movement" hint="Off holds the arm still at its centre.">
          <Segmented
            label="Arm movement"
            value={armOff}
            options={[
              { value: false, label: 'On' },
              { value: true, label: 'Off' },
            ]}
            disabled={disabled}
            onChange={(off) => {
              setArmOff(off)
              send({ type: 'config_change', motors_disabled: off }, `Arm movement turned ${off ? 'off' : 'on'}.`)
            }}
          />
        </Setting>

        <Setting title="Test the arm" hint="Holds the arm at an angle for three seconds, then hands it back to the face.">
          <input
            type="range"
            min={-90}
            max={90}
            step={1}
            value={angle}
            aria-label="Arm angle in degrees"
            onChange={(e) => setAngle(Number(e.target.value))}
          />
          <output className="w-12 text-right font-mono text-sm">{angle}°</output>
          <Btn
            small
            disabled={disabled}
            onClick={() =>
              send({ type: 'set_servo_position', angle, duration_ms: 3000 }, `Arm held at ${angle}° for three seconds.`)
            }
          >
            Move
          </Btn>
        </Setting>

        {hasSpeaker && (
          <Setting title="Sound" hint="How loud the speaker is. Muting keeps the volume for later. The robot remembers both.">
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
            <output className="w-12 text-right font-mono text-sm">{volume}%</output>
            <Segmented
              label="Sound"
              value={muted}
              options={[
                { value: false, label: 'On' },
                { value: true, label: 'Muted' },
              ]}
              disabled={disabled}
              onChange={(mute) => {
                setMuted(mute)
                send({ type: 'config_change', sound_muted: mute }, mute ? 'Sound muted.' : 'Sound turned on.')
              }}
            />
          </Setting>
        )}
      </div>
      {!target.online && <Notice tone="warn">It isn't connected, so settings can't be changed right now.</Notice>}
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
      <Setting
        title="Follows"
        hint="The device remembers its bus. Changing it here tells the device, which switches over at once."
      >
        <Select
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
        </Select>
      </Setting>
      {!target.online && <Notice tone="warn">It isn't connected, so it can't be moved right now.</Notice>}
      {action.error && <Notice>{action.error}</Notice>}
      {told && !action.error && <Notice tone="ok">Told it to follow {told}.</Notice>}
    </Panel>
  )
}

/**
 * The face a device wears: the preset it is given, the one it is actually
 * running, and anything it refused. A device is never sent a preset; it is
 * told to ask, so one that is switched off takes the change when it next
 * connects.
 */
function FacePreset(props: { device: Device; presets: PresetList | null; onChanged: () => Promise<void> }): JSX.Element {
  const { device, presets } = props
  const action = useAction()
  const given = device.preset ?? BUILTIN_PRESET
  const nameOf = (id: string): string =>
    id === BUILTIN_PRESET ? 'the built-in face' : (presets?.presets.find((p) => p.id === id)?.name ?? 'a preset since deleted')

  // What it says it runs: its live state while connected, else what it said
  // when it last asked.
  const running = device.state?.preset
    ? { id: device.state.preset, version: device.state.preset_version ?? 0, at: null as number | null }
    : (device.preset_running ?? null)
  const givenVersion = presets?.presets.find((p) => p.id === given)?.version
  const behind =
    running !== null && (running.id !== given || (givenVersion !== undefined && running.version < givenVersion))
  const refused = device.preset_error

  return (
    <Panel title="Face">
      <Setting
        title="Preset"
        hint={
          <>
            Its emotions, verbs, sounds and colours. Presets are kept in the <TextLink to="/face">Face Editor</TextLink>;
            the built-in one is compiled into every device.
          </>
        }
      >
        <Select
          aria-label="Face preset for this device"
          value={given}
          disabled={action.busy || !presets}
          onChange={(e) => {
            const preset = e.target.value
            void action.run(async () => {
              await api('PATCH', `/api/devices/${encodeURIComponent(device.id)}`, {
                preset: preset === BUILTIN_PRESET ? null : preset,
              })
              await props.onChanged()
            })
          }}
        >
          <option value={BUILTIN_PRESET}>Built-in</option>
          {presets?.presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
          {/* Given a preset this list doesn't have (yet): still show it as chosen. */}
          {given !== BUILTIN_PRESET && presets && !presets.presets.some((p) => p.id === given) && (
            <option value={given}>A preset since deleted</option>
          )}
        </Select>
      </Setting>
      <p className="m-0 text-sm text-face-muted">
        {running === null ? (
          "It hasn't said which face it is running yet. A device says so when it connects."
        ) : (
          <>
            Running {nameOf(running.id)}
            {running.id !== BUILTIN_PRESET && `, version ${running.version}`}
            {running.at !== null && ` (as of ${ago(running.at)})`}.
            {behind &&
              !refused &&
              (device.online
                ? ' It has been told to ask again, and switches within a few seconds.'
                : ' It will switch when it next connects.')}
          </>
        )}
      </p>
      {refused && (
        <Notice tone="warn">
          It tried version {refused.version} of {nameOf(refused.id)} and went back to what it had: {refused.reason}.
          It won't fetch that version again. Saving the preset makes a new version for it to try; choosing the
          built-in and then the preset again makes it try the same one.
        </Notice>
      )}
      {action.error && <Notice>{action.error}</Notice>}
    </Panel>
  )
}

export function DevicePage(props: {
  target: Target
  buses: Bus[]
  /** The account's presets; null on a local bridge, which keeps none, or while they load. */
  presets: PresetList | null
  hosted: boolean
  onChanged: () => Promise<void>
}): JSX.Element {
  const { target, buses, hosted } = props
  const device = target.device
  const busName = buses.find((b) => b.id === target.bus)?.name
  const facts = [target.kind, target.state?.model ?? device?.model, target.state?.fw && `firmware ${target.state.fw}`]
    .filter(Boolean)
    .join(' · ')
  // Robots and the desktop apps draw a face; an agent's machine or a tool does not.
  const hasFace = device !== undefined && (device.kind === 'robot' || device.kind === 'app')

  return (
    <>
      <PageHead
        back={hosted ? { to: '/devices', label: 'Devices' } : { to: '/bridge', label: 'This bridge' }}
        title={
          device ? (
            <Renamable
              name={target.name}
              onRename={async (name) => {
                await api('PATCH', `/api/devices/${encodeURIComponent(device.id)}`, { name })
                await props.onChanged()
              }}
            />
          ) : (
            target.name
          )
        }
        sub={
          <span className="inline-flex flex-wrap items-center gap-x-2">
            {facts}
            {facts && ' · '}
            <Dot
              on={target.online}
              label={target.online ? (busName ? `Online, following ${busName}` : 'Online') : 'Offline'}
            />
          </span>
        }
        aside={
          device ? (
            <Confirm
              label="Remove device"
              question="Its key stops working at once. To use it again it has to be paired again."
              onConfirm={async () => {
                await api('DELETE', `/api/devices/${encodeURIComponent(device.id)}`)
                await props.onChanged()
                navigate('/devices')
              }}
            />
          ) : undefined
        }
      />

      {hosted && <FollowBus target={target} buses={buses} />}
      {hasFace && device && <FacePreset device={device} presets={props.presets} onChanged={props.onChanged} />}
      {target.robot && <RobotSettings target={target} />}
      {!target.robot && !hosted && (
        <Panel>
          <Empty>There is nothing to set on this connection.</Empty>
        </Panel>
      )}
    </>
  )
}
