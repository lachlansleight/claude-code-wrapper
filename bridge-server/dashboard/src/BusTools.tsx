import { useState } from 'react'
import { api, explain, onBus } from './api'
import { Btn, Hint, INPUT, Input, Line, Panel } from './ui'

// Driving a bus by hand: a pretend agent, and the raw commands every robot
// and app on the bus obeys. They came from the face editor's Control page.

type Send = (label: string, path: string, body: unknown) => Promise<boolean>

/** Posts to the bus and says how it went, in one line under the buttons. */
function useSend(bus: string): { status: string | null; send: Send } {
  const [status, setStatus] = useState<string | null>(null)
  const send: Send = async (label, path, body) => {
    try {
      await api('POST', onBus(path, bus), body)
      setStatus(`${label} → sent`)
      return true
    } catch (err) {
      setStatus(`${label} → ${explain(err)}`)
      return false
    }
  }
  return { status, send }
}

function Status(props: { children: string | null }): JSX.Element | null {
  return props.children ? <p className="m-0 font-mono text-[0.72rem] text-face-muted">{props.children}</p> : null
}

type ActivitySlot = 'read' | 'write' | 'run'

interface ActivityRef {
  id: string
  kind: string
  tool: string
  summary: string
}

const ACTIVITIES: Record<ActivitySlot, { label: string; kind: string; tool: string; summary: string }> = {
  read: { label: 'Read', kind: 'file.read', tool: 'Read', summary: 'src/index.ts' },
  write: { label: 'Write', kind: 'file.write', tool: 'Edit', summary: 'src/index.ts' },
  run: { label: 'Run', kind: 'shell.exec', tool: 'Bash', summary: 'npm test' },
}

const NO_ACTIVITIES: Record<ActivitySlot, ActivityRef | null> = { read: null, write: null, run: null }

function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`
}

/**
 * Plays a pretend agent on the bus (`POST /hooksRaw/simulator`), so a robot
 * or an app following it runs its whole event pipeline: latching the
 * session, verbs, emotions, the pull of an open permission request.
 */
export function SimulatedAgent(props: { bus: string }): JSX.Element {
  const [sessionId, setSessionId] = useState('simulator')
  const [sessionOn, setSessionOn] = useState(false)
  const [turnId, setTurnId] = useState<string | null>(null)
  const [activities, setActivities] = useState(NO_ACTIVITIES)
  const [permission, setPermission] = useState<string | null>(null)
  const { status, send } = useSend(props.bus)

  const publish = (label: string, events: Record<string, unknown>[], turn: string | null = turnId): Promise<boolean> =>
    send(label, '/hooksRaw/simulator', {
      events: events.map((event) => ({ event, session_id: sessionId, turn_id: turn ?? undefined })),
    })

  const startSession = async (): Promise<void> => {
    if (await publish('session.started', [{ kind: 'session.started', cause: 'startup' }])) setSessionOn(true)
  }
  const endSession = async (): Promise<void> => {
    if (!(await publish('session.ended', [{ kind: 'session.ended' }]))) return
    setSessionOn(false)
    setTurnId(null)
    setActivities(NO_ACTIVITIES)
    setPermission(null)
  }
  const startTurn = async (): Promise<void> => {
    const id = uid('turn')
    if (await publish('turn.started', [{ kind: 'turn.started', prompt: 'Simulated turn' }], id)) setTurnId(id)
  }
  /** Finish what is open, then end the turn with a cause. */
  const endTurn = async (cause: 'completed' | 'error' | 'aborted'): Promise<void> => {
    const open = Object.values(activities).filter((a): a is ActivityRef => a !== null)
    const events: Record<string, unknown>[] = open.map((activity) => ({ kind: 'activity.finished', activity }))
    events.push({ kind: 'turn.ended', cause, ...(cause === 'error' ? { error: 'simulated_error' } : {}) })
    if (!(await publish(`turn.ended (${cause})`, events))) return
    setTurnId(null)
    setActivities(NO_ACTIVITIES)
  }
  const toggleActivity = async (slot: ActivitySlot): Promise<void> => {
    const open = activities[slot]
    if (open) {
      if (await publish(`${open.kind} finished`, [{ kind: 'activity.finished', activity: open }])) {
        setActivities((now) => ({ ...now, [slot]: null }))
      }
      return
    }
    const { kind, tool, summary } = ACTIVITIES[slot]
    const activity = { id: uid('act'), kind, tool, summary }
    if (await publish(`${kind} started`, [{ kind: 'activity.started', activity }])) {
      setActivities((now) => ({ ...now, [slot]: activity }))
    }
  }
  const askPermission = async (): Promise<void> => {
    const request_id = uid('perm')
    const activity = { id: uid('act'), kind: 'shell.exec', tool: 'Bash', summary: 'rm -rf build' }
    const event = {
      kind: 'permission.requested',
      request_id,
      activity,
      description: 'Simulated: allow Bash to run rm -rf build?',
    }
    if (await publish('permission.requested', [event])) setPermission(request_id)
  }
  const answerPermission = async (decision: 'allow' | 'deny'): Promise<void> => {
    if (!permission) return
    const event = { kind: 'permission.resolved', request_id: permission, decision, scope: 'once' }
    if (await publish(`permission.resolved (${decision})`, [event])) setPermission(null)
  }

  return (
    <Panel title="Pretend agent">
      <Hint>
        Publishes events as the “simulator” agent, so whatever follows this bus reacts as it would to a real one. A
        robot follows the session that most recently started a turn.
      </Hint>
      <label className="flex flex-wrap items-center gap-2 text-[0.8rem] text-face-muted">
        Session
        <Input
          className="w-40 font-mono"
          value={sessionId}
          onChange={(e) => setSessionId(e.target.value.trim() || 'simulator')}
        />
        {turnId ? <span className="font-mono">turn {turnId.slice(-6)}</span> : null}
      </label>
      <Line>
        <Btn small tone="accent" active={sessionOn} onClick={() => void (sessionOn ? endSession() : startSession())}>
          {sessionOn ? 'End session' : 'Start session'}
        </Btn>
        {turnId ? (
          <>
            <Btn small tone="good" onClick={() => void endTurn('completed')} title="Ends as completed">
              End turn
            </Btn>
            <Btn small tone="bad" onClick={() => void endTurn('error')} title="Ends with an error">
              Fail turn
            </Btn>
            <Btn small onClick={() => void endTurn('aborted')} title="Ends as stopped by the person">
              Stop turn
            </Btn>
          </>
        ) : (
          <Btn small tone="accent" onClick={() => void startTurn()}>
            Start turn
          </Btn>
        )}
      </Line>
      <Line>
        {(Object.keys(ACTIVITIES) as ActivitySlot[]).map((slot) => (
          <Btn key={slot} small active={activities[slot] !== null} onClick={() => void toggleActivity(slot)}>
            {activities[slot] ? `Stop ${ACTIVITIES[slot].label.toLowerCase()}` : ACTIVITIES[slot].label}
          </Btn>
        ))}
      </Line>
      <Line>
        {permission ? (
          <>
            <span className="text-[0.8rem] text-face-warn">Waiting for permission</span>
            <Btn small tone="good" onClick={() => void answerPermission('allow')}>
              Allow
            </Btn>
            <Btn small tone="bad" onClick={() => void answerPermission('deny')}>
              Deny
            </Btn>
          </>
        ) : (
          <Btn small tone="warn" onClick={() => void askPermission()}>
            Ask permission
          </Btn>
        )}
      </Line>
      <Status>{status}</Status>
    </Panel>
  )
}

/** A held-valence driver the firmware doesn't use itself (it uses 1 for permission, 2 for straining). */
const MANUAL_DRIVER_ID = 9

/** Nudging the mood of everything on the bus, or holding it somewhere. */
function MoodCommands(props: { bus: string }): JSX.Element {
  const [heldV, setHeldV] = useState(-0.6)
  const [holding, setHolding] = useState(false)
  const { status, send } = useSend(props.bus)

  return (
    <Panel title="Mood">
      <Hint>
        Nudge the mood, or hold valence toward a target the way an open permission request does. Goes to everything
        following this bus.
      </Hint>
      <Line>
        <span className="w-16 text-[0.8rem] text-face-muted">Valence</span>
        <Btn small onClick={() => void send('valence −0.12', '/api/raw/emotion/modify-valence', { delta_v: -0.12 })}>
          −
        </Btn>
        <Btn small onClick={() => void send('valence +0.12', '/api/raw/emotion/modify-valence', { delta_v: 0.12 })}>
          +
        </Btn>
        <span className="w-20 pl-2 text-[0.8rem] text-face-muted">Activation</span>
        <Btn small onClick={() => void send('activation −0.12', '/api/raw/emotion/modify-arousal', { delta_a: -0.12 })}>
          −
        </Btn>
        <Btn small onClick={() => void send('activation +0.12', '/api/raw/emotion/modify-arousal', { delta_a: 0.12 })}>
          +
        </Btn>
      </Line>
      <Line>
        <span className="text-[0.8rem] text-face-muted">Hold valence at</span>
        <input
          type="range"
          min={-1}
          max={1}
          step={0.05}
          value={heldV}
          aria-label="Valence to hold"
          onChange={(e) => setHeldV(Number(e.target.value))}
          className="w-28"
        />
        <span className="w-10 font-mono text-[0.8rem]">{heldV.toFixed(2)}</span>
        <Btn
          small
          tone="warn"
          active={holding}
          onClick={() =>
            void send(`hold valence ${heldV.toFixed(2)}`, '/api/raw/emotion/held-target', {
              driver_id: MANUAL_DRIVER_ID,
              target_v: heldV,
            }).then((ok) => ok && setHolding(true))
          }
        >
          Hold
        </Btn>
        <Btn
          small
          disabled={!holding}
          onClick={() =>
            void send('release hold', '/api/raw/emotion/release-held', { driver_id: MANUAL_DRIVER_ID }).then(
              (ok) => ok && setHolding(false),
            )
          }
        >
          Release
        </Btn>
      </Line>
      <Status>{status}</Status>
    </Panel>
  )
}

/** Any JSON message, sent as it is to everything on the bus. */
function CustomBroadcast(props: { bus: string }): JSX.Element {
  const [text, setText] = useState('{ "type": "startVerb", "verb": "reading" }')
  const [invalid, setInvalid] = useState<string | null>(null)
  const { status, send } = useSend(props.bus)

  const broadcast = (): void => {
    let body: unknown
    try {
      body = JSON.parse(text)
    } catch (err) {
      setInvalid(`Not JSON: ${err instanceof Error ? err.message : String(err)}`)
      return
    }
    setInvalid(null)
    void send('broadcast', '/api/raw/broadcast', body)
  }

  return (
    <Panel title="Custom message">
      <Hint>Any JSON object, sent as it is to every connection following this bus.</Hint>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={3}
        spellCheck={false}
        aria-label="Message, as JSON"
        className={`${INPUT} resize-y font-mono text-[0.78rem]`}
      />
      <Line>
        <Btn small tone="accent" onClick={broadcast}>
          Send
        </Btn>
      </Line>
      <Status>{invalid ?? status}</Status>
    </Panel>
  )
}

export function BusTools(props: { bus: string }): JSX.Element {
  return (
    <>
      <SimulatedAgent bus={props.bus} />
      <MoodCommands bus={props.bus} />
      <CustomBroadcast bus={props.bus} />
    </>
  )
}
