import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { openFeed, type Bus } from '../api'
import type { Expression } from '../face-engine/FACE_CONFIG_DATA'
import type { TriggerName } from '../face-engine/faceConfigTypes'
import { createFrameController, type FrameController } from '../face-engine/frameController'
import { buildFaceConfigStateFromSource } from '../face-engine/mutableFaceConfig'
import { TextLink } from '../ui'
import { LiveBehaviour } from './liveBehaviour'
import { RobotFigure, setArmAngle } from './RobotFigure'

// The site's first page: Sultana herself, with no controls. She acts out a
// pretend turn until an agent publishes to the bus being watched; then she
// mirrors that agent, and goes back to the pretend turn after a minute with
// nothing heard.
//
// She always wears the built-in face preset, which is compiled into this
// page (face-engine/FACE_CONFIG_DATA.ts), so the page is the same on a
// bridge that keeps no presets.

/**
 * One pass of the pretend turn, looped: the firmware's triggers in the order
 * a turn sets them off. Overlays play once and fall back to nothing; the
 * rest hold until the next step. Which verb each trigger plays is the
 * preset's choice, and a trigger with none is skipped.
 */
const SCRIPT: { trigger: TriggerName | null; ms: number; overlay?: boolean }[] = [
  { trigger: 'waking', ms: 1500, overlay: true },
  { trigger: 'thinking', ms: 3500 },
  { trigger: 'reading', ms: 4500 },
  { trigger: 'thinking', ms: 2000 },
  { trigger: 'writing', ms: 5000 },
  { trigger: 'executing', ms: 4000 },
  { trigger: 'straining', ms: 3500 },
  { trigger: 'thinking', ms: 2000 },
  { trigger: 'celebrating', ms: 3000, overlay: true },
  { trigger: null, ms: 7000 },
  { trigger: 'attention', ms: 1500, overlay: true },
  { trigger: null, ms: 4000 },
  { trigger: 'asleep', ms: 6000 },
]

const TRIGGER_LABELS: Record<TriggerName, string> = {
  thinking: 'Thinking',
  reading: 'Reading',
  writing: 'Writing',
  executing: 'Running a command',
  straining: 'Straining',
  asleep: 'Asleep',
  waking: 'Waking',
  attention: 'Wants attention',
  celebrating: 'Celebrating',
}

/** With no agent events for this long, go back to the pretend turn. */
const IDLE_BACK_TO_DEMO_MS = 60_000

/** sultana-bot-v4's arm motor top speed, as the desktop apps animate it. */
const ARM_DEGREES_PER_SECOND = 360

/** A slow, never-repeating-looking wander over valence (−1…1) and activation (0…1). */
function moodAt(seconds: number): { v: number; a: number } {
  const v = 0.8 * Math.sin(seconds / 9) + 0.2 * Math.sin(seconds / 3.7)
  const a = 0.5 + 0.35 * Math.sin(seconds / 13 + 1) + 0.12 * Math.sin(seconds / 4.3)
  return { v, a: Math.max(0, Math.min(1, a)) }
}

interface Readout {
  doing: string
  v: number
  a: number
  emotion: string
  /** The agent being mirrored, or null for the pretend turn. */
  source: string | null
}

/** `bus` is the one to watch for a real turn, or null when there is none to watch. */
export function Home(props: { bus: Bus | null; hosted: boolean }): JSX.Element {
  const config = useMemo(() => buildFaceConfigStateFromSource(), [])
  const fc = useMemo(() => createFrameController({ faceConfig: config, armOverlay: false }), [config])
  const { bus, hosted } = props

  return (
    <main className="flex min-h-[calc(100vh-4rem)] flex-col items-center justify-center gap-10 bg-[radial-gradient(ellipse_at_center,rgba(110,168,255,0.07),transparent_60%)] px-4 py-8 text-face-text">
      <LiveRobot fc={fc} triggers={config.triggers} bus={bus?.id ?? null} />
      <p className="m-0 text-center text-[0.8rem] text-face-muted">
        {bus ? (
          <>
            Watching{' '}
            <TextLink to={hosted ? `/bus/${encodeURIComponent(bus.id)}` : '/bridge'}>
              {hosted ? bus.name : 'this bridge'}
            </TextLink>{' '}
            for a turn to follow.
          </>
        ) : (
          <>
            No bus to watch yet. <TextLink to="/buses">Make one</TextLink> and she will follow it.
          </>
        )}
      </p>
    </main>
  )
}

function LiveRobot(props: {
  fc: FrameController
  triggers: Record<TriggerName, string | null>
  bus: string | null
}): JSX.Element {
  const { fc, triggers, bus } = props
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rightArmRef = useRef<SVGGElement>(null)
  const leftArmRef = useRef<SVGGElement>(null)
  const doingRef = useRef<TriggerName | null>(null)
  const sourceRef = useRef<string | null>(null)
  const [readout, setReadout] = useState<Readout | null>(null)

  // The face, the arms and whichever is driving them: the pretend turn, or a
  // live agent on the bus. Per frame this only writes to the engine and the
  // DOM (a setState per frame would stall the page).
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    fc.setBlendMode(true)
    fc.start(canvas)

    const known = new Set(fc.expressions())
    /** The expression a trigger's verb draws with, if the preset gives it one. */
    const exprFor = (trigger: TriggerName | null): Expression | null => {
      const verb = trigger ? triggers[trigger] : null
      return verb && known.has(verb) ? (fc.expressionIndex(verb) as Expression) : null
    }
    const steps = SCRIPT.filter((s) => s.trigger === null || exprFor(s.trigger) !== null)

    let live: LiveBehaviour | null = null
    let lastEventAt = 0
    let shown: TriggerName | null | undefined
    let demoT0 = performance.now()
    let demoTimer = 0
    let step = 0

    const playStep = (): void => {
      const s = steps[step % steps.length]!
      doingRef.current = s.trigger
      const expr = exprFor(s.trigger)
      if (expr !== null && s.overlay) fc.fireBlendVerbTransient(expr, s.ms, null)
      else fc.setBlendVerbPreview(expr)
      step += 1
      demoTimer = window.setTimeout(playStep, s.ms)
    }
    const startDemo = (): void => {
      live = null
      sourceRef.current = null
      demoT0 = performance.now()
      step = 0
      playStep()
    }
    const goLive = (): void => {
      window.clearTimeout(demoTimer)
      live = new LiveBehaviour(fc.blendVA())
      shown = undefined
    }

    // The bus's feed. Any agent event takes over from the pretend turn.
    const closeFeed = bus
      ? openFeed(
          bus,
          (frame) => {
            const now = performance.now()
            if (frame.type === 'agent_event') {
              lastEventAt = now
              sourceRef.current = typeof frame.agent === 'string' ? frame.agent : 'agent'
              if (!live) goLive()
            }
            live?.onFrame(frame, now)
          },
          (status) => {
            if (status === 'offline') live?.onDisconnect()
          },
        )
      : () => undefined
    startDemo()

    let drawnArm = fc.armOffsetDeg()
    let last = performance.now()
    let raf = 0
    const frame = (now: number): void => {
      const dt = now - last
      last = now
      if (live && now - lastEventAt > IDLE_BACK_TO_DEMO_MS) startDemo()
      if (live) {
        live.tick(now, dt)
        const point = live.point()
        fc.setBlendVA(point.v, point.a)
        const trigger = live.effectiveTrigger(now)
        if (trigger !== shown) {
          fc.setBlendVerbPreview(exprFor(trigger))
          shown = trigger
          doingRef.current = trigger
        }
      } else {
        const mood = moodAt((now - demoT0) / 1000)
        fc.setBlendVA(mood.v, mood.a)
      }
      const maxStep = (ARM_DEGREES_PER_SECOND * dt) / 1000
      drawnArm += Math.max(-maxStep, Math.min(maxStep, fc.armOffsetDeg() - drawnArm))
      setArmAngle(rightArmRef.current, leftArmRef.current, drawnArm)
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)

    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(demoTimer)
      closeFeed()
      fc.setBlendVerbPreview(null)
      fc.stop()
    }
  }, [fc, triggers, bus])

  // The readout, a few times a second.
  useEffect(() => {
    const update = (): void => {
      const { v, a } = fc.blendVA()
      let nearest = ''
      let best = Infinity
      for (const anchor of fc.emotionTriangulation().anchors) {
        const d = (anchor.v - v) ** 2 + (anchor.a - a) ** 2
        if (d < best) {
          best = d
          nearest = anchor.emotion
        }
      }
      setReadout({
        doing: doingRef.current ? TRIGGER_LABELS[doingRef.current] : 'Idle',
        v,
        a,
        emotion: nearest.charAt(0).toUpperCase() + nearest.slice(1),
        source: sourceRef.current,
      })
    }
    update()
    const id = window.setInterval(update, 250)
    return () => window.clearInterval(id)
  }, [fc])

  return (
    <>
      <div className="w-[min(92vw,680px,calc((100vh-17rem)*312/254))]">
        <RobotFigure canvasRef={canvasRef} rightArmRef={rightArmRef} leftArmRef={leftArmRef} />
      </div>
      {readout ? <ReadoutBar readout={readout} /> : null}
    </>
  )
}

function ReadoutBar(props: { readout: Readout }): JSX.Element {
  const { readout } = props
  return (
    <div className="flex w-full max-w-[680px] flex-col items-center gap-5">
      <div className="flex items-center gap-2 text-[0.72rem] uppercase tracking-[0.18em] text-face-muted">
        <span className={`h-2 w-2 rounded-full ${readout.source ? 'bg-face-good' : 'bg-face-border'}`} />
        {readout.source ? `Live · ${readout.source}` : 'Pretending'}
      </div>
      <div className="grid w-full grid-cols-2 gap-x-8 gap-y-5 sm:grid-cols-4">
        <Stat label="Doing">{readout.doing}</Stat>
        <Stat label="Feeling">{readout.emotion}</Stat>
        <Stat label="Valence">
          <Meter value={(readout.v + 1) / 2} centred />
          <span className="font-mono text-sm">
            {readout.v >= 0 ? '+' : '−'}
            {Math.abs(readout.v).toFixed(2)}
          </span>
        </Stat>
        <Stat label="Activation">
          <Meter value={readout.a} />
          <span className="font-mono text-sm">{readout.a.toFixed(2)}</span>
        </Stat>
      </div>
    </div>
  )
}

function Stat(props: { label: string; children: ReactNode }): JSX.Element {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <span className="text-[0.68rem] font-semibold uppercase tracking-[0.18em] text-face-muted">{props.label}</span>
      <div className="flex min-h-[1.75rem] w-full flex-col items-center justify-center gap-1 text-center text-lg font-medium">
        {props.children}
      </div>
    </div>
  )
}

/** A thin bar; `centred` draws from the middle (for valence, −1…1). */
function Meter(props: { value: number; centred?: boolean }): JSX.Element {
  const v = Math.max(0, Math.min(1, props.value))
  const left = props.centred ? Math.min(v, 0.5) : 0
  const width = props.centred ? Math.abs(v - 0.5) : v
  return (
    <div className="relative h-1.5 w-28 overflow-hidden rounded-full bg-face-panel-2">
      {props.centred ? <div className="absolute inset-y-0 left-1/2 w-px bg-face-border" /> : null}
      <div
        className="absolute inset-y-0 rounded-full bg-face-accent transition-[left,width] duration-200"
        style={{ left: `${left * 100}%`, width: `${width * 100}%` }}
      />
    </div>
  )
}
