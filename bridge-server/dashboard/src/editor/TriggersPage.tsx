import { useEffect, useReducer, useState } from 'react'
import type { Expression } from '../face-engine/engineBase'
import { TRIGGER_NAMES, type TriggerName, type VerbSimConfig } from '../face-engine/faceConfigTypes'
import { expressionNameToVerbSlug } from '../face-engine/faceSchema'
import type { FrameController } from '../face-engine/frameController'
import { Btn, Hint, Page, Panel, Select } from '../ui'
import { NumberRows, type NumberSpec } from './fields'
import { PreviewFace } from './PreviewFace'

// Triggers: the nine moments the firmware knows about, and the verb this
// preset plays at each. The firmware decides when a trigger fires; the
// preset only decides what the face then does, which may be nothing.

const TRIGGERS: Record<TriggerName, { label: string; when: string; once?: boolean }> = {
  thinking: { label: 'Thinking', when: 'A turn is under way and no tool is running.' },
  reading: { label: 'Reading', when: 'A tool that reads: a file, a search, a page.' },
  writing: { label: 'Writing', when: 'A tool that writes or edits a file.' },
  executing: { label: 'Executing', when: 'A shell command, until it has run for the strain delay.' },
  straining: { label: 'Straining', when: 'A shell command that has run longer than the strain delay.' },
  asleep: { label: 'Asleep', when: 'No session, or the session has ended.' },
  waking: { label: 'Waking', when: 'A session starts, or a turn starts while asleep.', once: true },
  attention: { label: 'Attention', when: 'The agent sends a notification asking for you.', once: true },
  celebrating: { label: 'Celebrating', when: 'A turn ends well.', once: true },
}

const TIMINGS: NumberSpec<keyof VerbSimConfig>[] = [
  { key: 'strain_delay_ms', label: 'Strain delay', hint: 'How long a command runs before Executing becomes Straining.', unit: 'ms', min: 0 },
  { key: 'default_overlay_duration_ms', label: 'A verb played once lasts', hint: 'For the triggers that play once, when nothing else gives a length.', unit: 'ms', min: 0 },
]

const NONE = ''

export function TriggersPage(props: { fc: FrameController }): JSX.Element {
  const { fc } = props
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const [playing, setPlaying] = useState<TriggerName | null>(null)
  const config = fc.faceConfig()
  const verbs = fc.verbTimelineNames()

  // Nothing is left playing for the next page.
  useEffect(() => () => fc.setBlendVerbPreview(null), [fc])

  const assign = (trigger: TriggerName, verb: string | null): void => {
    fc.replaceFaceConfigState({ ...fc.faceConfig(), triggers: { ...fc.faceConfig().triggers, [trigger]: verb } })
    if (playing === trigger) stop()
    redraw()
  }
  const stop = (): void => {
    fc.setBlendVerbPreview(null)
    setPlaying(null)
  }
  const play = (trigger: TriggerName): void => {
    const verb = config.triggers[trigger]
    if (!verb) return
    const expr = fc.expressionIndex(verb) as Expression
    if (TRIGGERS[trigger].once) {
      // As the firmware plays it: once, then back to nothing.
      fc.fireBlendVerbTransient(expr, Math.max(600, config.verbSim.default_overlay_duration_ms), null)
      setPlaying(null)
    } else {
      fc.setBlendVerbPreview(expr)
      setPlaying(trigger)
    }
  }

  return (
    <Page>
      <div className="grid items-start gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <div className="top-4 flex flex-col items-center gap-2 lg:sticky">
          <PreviewFace fc={fc} />
          {playing ? (
            <Btn small onClick={stop}>
              Stop {TRIGGERS[playing].label.toLowerCase()}
            </Btn>
          ) : (
            <p className="m-0 text-center text-[0.78rem] text-face-muted">Play a trigger to see its verb.</p>
          )}
        </div>

        <div className="flex flex-col gap-4">
          <Panel title="What plays when">
            <Hint>
              A verb is made on the Verbs page. A trigger with no verb plays nothing: the face keeps showing the
              mood. A verb that no trigger plays is only reached by a command sent to the bus.
            </Hint>
            <div className="divide-y divide-face-border/60">
              {TRIGGER_NAMES.map((trigger) => {
                const verb = config.triggers[trigger]
                return (
                  <div key={trigger} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-2">
                    <div className="flex min-w-[14rem] flex-1 flex-col gap-0.5">
                      <span className="text-sm">
                        {TRIGGERS[trigger].label}
                        {TRIGGERS[trigger].once && <span className="text-face-muted"> · plays once</span>}
                      </span>
                      <span className="text-[0.78rem] leading-snug text-face-muted">{TRIGGERS[trigger].when}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Select
                        aria-label={`Verb for ${TRIGGERS[trigger].label}`}
                        value={verb ?? NONE}
                        onChange={(e) => assign(trigger, e.target.value === NONE ? null : e.target.value)}
                      >
                        <option value={NONE}>Nothing</option>
                        {verbs.map((name) => (
                          <option key={name} value={name}>
                            {expressionNameToVerbSlug(name) ?? name}
                          </option>
                        ))}
                      </Select>
                      <Btn small disabled={!verb} active={playing === trigger} onClick={() => (playing === trigger ? stop() : play(trigger))}>
                        {playing === trigger ? 'Stop' : 'Play'}
                      </Btn>
                    </div>
                  </div>
                )
              })}
            </div>
          </Panel>

          <Panel title="Timings">
            <NumberRows
              values={config.verbSim}
              specs={TIMINGS}
              onChange={(key, value) => {
                fc.replaceFaceConfigState({ ...fc.faceConfig(), verbSim: { ...fc.faceConfig().verbSim, [key]: value } })
                redraw()
              }}
            />
          </Panel>
        </div>
      </div>
    </Page>
  )
}
