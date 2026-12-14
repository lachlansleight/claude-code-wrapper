import { useReducer, useState } from 'react'
import type { FaceConfigState } from '../face-engine/faceConfigState'
import {
  GazeStyle,
  type EmotionSimConfig,
  type FrameAnimConfig,
  type IdleAnimRow,
} from '../face-engine/faceConfigTypes'
import type { FrameController } from '../face-engine/frameController'
import { Hint, Page, Panel, Select } from '../ui'
import { FieldRow, NumberRows, type NumberSpec } from './fields'
import { PreviewFace } from './PreviewFace'

// General: what a preset holds besides its emotions and verbs. Where the
// mood rests and how it moves, the pace of the animation, and how each
// expression blinks, looks about and bobs while nothing else is happening.

const MS = { unit: 'ms', min: 0 } as const

const MOOD: NumberSpec<keyof EmotionSimConfig>[] = [
  { key: 'baseline_activation', label: 'Resting activation', hint: 'Where activation settles: 0 is calm, 1 is excited.', step: 0.01, min: 0, max: 1 },
  { key: 'tau_ms_activation', label: 'Activation settles over', hint: 'The time it takes to fall most of the way back to resting.', ...MS, min: 1 },
  { key: 'tau_ms_valence', label: 'Valence settles over', hint: 'The same for valence. Long, so a good or bad turn lingers.', ...MS, min: 1 },
  { key: 'tau_ms_raw_follow', label: 'Face follows the mood over', hint: 'How quickly the face catches up with a jump in mood.', ...MS, min: 1 },
  { key: 'dist_sq_tie_eps', label: 'Snap margin', hint: 'How much nearer another emotion must be before the face snaps to it. Below zero, it never snaps and always blends.', step: 0.01, min: -100, max: 100 },
  { key: 'snap_hysteresis_dist', label: 'Snap hold distance', hint: 'How far the mood must move before a snapped emotion lets go.', step: 0.01, min: -100, max: 100 },
  { key: 'snap_hysteresis_hold_ms', label: 'Snap hold time', hint: 'The least time a snapped emotion is kept.', ...MS },
]

const PACE: NumberSpec<keyof FrameAnimConfig>[] = [
  { key: 'tick_interval_ms', label: 'Frame interval', hint: 'Time between frames. 33 is about 30 a second.', unit: 'ms', min: 1, max: 1000 },
  { key: 'tick_interval_stream_ms', label: 'Frame interval while code streams', hint: 'Used while the reading and writing effects show.', unit: 'ms', min: 1, max: 1000 },
  { key: 'emotion_geometry_smooth_tau_ms', label: 'Face shape eases over', hint: 'How smoothly the face moves between emotions.', ...MS, min: 1 },
  { key: 'mood_ring_tau_ms', label: 'Ring colour eases over', ...MS, min: 1 },
  { key: 'breath_period_ms', label: 'Breath', hint: 'The length of one breath. 0 is no breathing.', ...MS },
  { key: 'breath_eye_amp_px', label: 'Breath moves the eyes by', unit: 'px', step: 0.1, min: -1000, max: 1000 },
  { key: 'breath_mouth_scale', label: 'Breath scales the mouth by', step: 0.01, min: -1000, max: 1000 },
  { key: 'emotion_bob_amp_follow_arm', label: 'Body follows the arm by', hint: 'How far the face bobs as the arm swings through its range.', unit: 'px', step: 0.1 },
  { key: 'progress_fade_ms', label: 'Activity dots fade over', ...MS, min: 1 },
  { key: 'effects_fade_ms', label: 'Code streams fade over', ...MS, min: 1 },
  { key: 'thinking_flip_dur_ms', label: 'Thinking: a look takes', ...MS },
  { key: 'thinking_flip_min_ms', label: 'Thinking: shortest gap between looks', ...MS },
  { key: 'thinking_flip_max_ms', label: 'Thinking: longest gap between looks', ...MS },
  { key: 'default_blink_close_ms', label: 'Blink closes in, when an expression gives none', ...MS },
  { key: 'default_blink_open_ms', label: 'Blink opens in, when an expression gives none', ...MS },
  { key: 'default_gaze_move_ms', label: 'A look takes, when an expression gives none', ...MS, min: 1 },
  { key: 'invalid_gaze_reroll_fallback_ms', label: 'Time between looks, when an expression gives none', ...MS },
]

type IdleNumber = Exclude<keyof IdleAnimRow, 'gaze_style'>

const BLINK: NumberSpec<IdleNumber>[] = [
  { key: 'blink_period_min_ms', label: 'Shortest time between blinks', hint: 'With the longest at 0 too, it never blinks.', ...MS },
  { key: 'blink_period_max_ms', label: 'Longest time between blinks', ...MS },
  { key: 'blink_close_ms', label: 'Closes in', ...MS },
  { key: 'blink_open_ms', label: 'Opens in', ...MS },
]

const BOB: NumberSpec<IdleNumber>[] = [
  { key: 'bob_amplitude_px', label: 'Bob', hint: 'How far the face rides up and down.', unit: 'px', step: 0.1 },
]

const GAZE: NumberSpec<IdleNumber>[] = [
  { key: 'gaze_move_ms', label: 'A look takes', ...MS },
  { key: 'gaze_rand_span_x', label: 'Looks about: how far sideways', unit: 'px' },
  { key: 'gaze_rand_span_y', label: 'Looks about: how far up and down', unit: 'px' },
  { key: 'gaze_reroll_min_ms', label: 'Looks about: shortest time between looks', ...MS },
  { key: 'gaze_reroll_max_ms', label: 'Looks about: longest time between looks', ...MS },
  { key: 'gaze_scan_period_ms', label: 'Circles or scans: one pass takes', ...MS },
  { key: 'gaze_amp_x', label: 'Circles or scans: how far sideways', unit: 'px' },
  { key: 'gaze_amp_y', label: 'Circles: how far up and down', unit: 'px' },
]

const GAZE_STYLES = [
  { value: GazeStyle.Off, label: 'Looks straight ahead' },
  { value: GazeStyle.IdleRandom, label: 'Looks about at random' },
  { value: GazeStyle.Orbit, label: 'Circles' },
  { value: GazeStyle.ScanX, label: 'Scans side to side' },
]

export function GeneralPage(props: { fc: FrameController }): JSX.Element {
  const { fc } = props
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const config = fc.faceConfig()
  const [idleOf, setIdleOf] = useState(() => fc.restingExpressionName())
  const idleRow = Math.max(0, config.expressions.indexOf(idleOf))
  const idle = config.idleAnim[idleRow]!

  const change = (patch: Partial<FaceConfigState>): void => {
    fc.replaceFaceConfigState({ ...fc.faceConfig(), ...patch })
    redraw()
  }
  const changeIdle = (patch: Partial<IdleAnimRow>): void => {
    change({ idleAnim: config.idleAnim.map((row, i) => (i === idleRow ? { ...row, ...patch } : row)) })
  }

  return (
    <Page>
      <div className="grid items-start gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <div className="top-4 flex flex-col gap-2 lg:sticky">
          <PreviewFace fc={fc} />
          <p className="m-0 text-center text-[0.78rem] text-face-muted">The face at rest, as it stands now.</p>
        </div>

        <div className="flex flex-col gap-4">
          <Panel title="Mood">
            <Hint>
              The mood is a point: valence from unhappy to happy, activation from calm to excited. Events push it
              about, it drifts back to rest, and the face is blended from the emotions around it.
            </Hint>
            <div className="divide-y divide-face-border/60">
              <FieldRow label="Rests at" hint="The emotion the face shows with nothing else to go on. It can't be removed.">
                <Select
                  aria-label="Resting emotion"
                  value={config.restingEmotion}
                  onChange={(e) => change({ restingEmotion: e.target.value })}
                >
                  {config.emotionNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </Select>
              </FieldRow>
            </div>
            <NumberRows
              values={config.emotionSim}
              specs={MOOD}
              onChange={(key, value) => change({ emotionSim: { ...config.emotionSim, [key]: value } })}
            />
          </Panel>

          <Panel title="Emotions that breathe">
            <Hint>A face that breathes rises and falls a little all the time. One that doesn't holds quite still.</Hint>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {config.emotionNames.map((name, i) => (
                <label key={name} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={config.emotionBreathes[i] ?? true}
                    onChange={(e) =>
                      change({ emotionBreathes: config.emotionNames.map((_, j) => (j === i ? e.target.checked : (config.emotionBreathes[j] ?? true))) })
                    }
                  />
                  {name}
                </label>
              ))}
            </div>
          </Panel>

          <Panel title="Pace">
            <NumberRows
              values={config.frameAnim}
              specs={PACE}
              onChange={(key, value) => change({ frameAnim: { ...config.frameAnim, [key]: value } })}
            />
          </Panel>

          <Panel
            title="At rest"
            aside={
              <Select aria-label="Expression" value={config.expressions[idleRow]} onChange={(e) => setIdleOf(e.target.value)}>
                {config.expressions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </Select>
            }
          >
            <Hint>
              How each expression blinks, looks about and bobs. Each emotion and each verb has its own; between
              emotions they are blended along with the face.
            </Hint>
            <NumberRows values={idle} specs={BLINK} onChange={(key, value) => changeIdle({ [key]: value })} />
            <NumberRows values={idle} specs={BOB} onChange={(key, value) => changeIdle({ [key]: value })} />
            <div className="divide-y divide-face-border/60">
              <FieldRow label="Eyes">
                <Select
                  aria-label="How the eyes move"
                  value={idle.gaze_style}
                  onChange={(e) => changeIdle({ gaze_style: Number(e.target.value) as GazeStyle })}
                >
                  {GAZE_STYLES.map((style) => (
                    <option key={style.value} value={style.value}>
                      {style.label}
                    </option>
                  ))}
                </Select>
              </FieldRow>
            </div>
            <NumberRows values={idle} specs={GAZE} onChange={(key, value) => changeIdle({ [key]: value })} />
          </Panel>
        </div>
      </div>
    </Page>
  )
}
