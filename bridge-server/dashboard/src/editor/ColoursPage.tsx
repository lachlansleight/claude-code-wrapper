import { useReducer, useState } from 'react'
import { FieldIndex, type Rgb } from '../face-engine/faceConfigTypes'
import type { FrameController } from '../face-engine/frameController'
import { Hint, Page, Panel } from '../ui'
import { FieldRow } from './fields'
import { PreviewFace } from './PreviewFace'

// Colours: the two the whole face is drawn in, and each emotion's ring. A
// ring colour is part of its emotion's row of face parameters (and can be
// set there too, on the Emotions page); they are gathered here to be seen
// side by side.

const hex = (rgb: readonly number[]): string =>
  `#${rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')).join('')}`

const rgbOf = (value: string): Rgb => [
  parseInt(value.slice(1, 3), 16),
  parseInt(value.slice(3, 5), 16),
  parseInt(value.slice(5, 7), 16),
]

function Colour(props: { label: string; value: readonly number[]; onChange: (rgb: Rgb) => void }): JSX.Element {
  return (
    <span className="flex items-center gap-2">
      <input
        type="color"
        aria-label={props.label}
        value={hex(props.value)}
        className="h-8 w-12 cursor-pointer rounded border border-face-border bg-face-bg p-0.5"
        onChange={(e) => props.onChange(rgbOf(e.target.value))}
      />
      <span className="w-16 font-mono text-[0.78rem] text-face-muted">{hex(props.value)}</span>
    </span>
  )
}

const RING = [FieldIndex.RingR, FieldIndex.RingG, FieldIndex.RingB] as const

export function ColoursPage(props: { fc: FrameController }): JSX.Element {
  const { fc } = props
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const [shown, setShown] = useState<string | null>(null)
  const config = fc.faceConfig()

  const setColour = (which: 'background' | 'foreground', rgb: Rgb): void => {
    fc.replaceFaceConfigState({ ...fc.faceConfig(), colours: { ...fc.faceConfig().colours, [which]: rgb } })
    redraw()
  }
  /** Put the preview's mood on an emotion, so that its ring is the one showing. */
  const show = (emotion: number): void => {
    const point = config.emotionPoints[emotion]
    if (!point) return
    fc.setBlendVA(point.v, point.a)
    setShown(config.emotionNames[emotion] ?? null)
  }
  const setRing = (emotion: number, rgb: Rgb): void => {
    const now = fc.faceConfig()
    const row = now.namedEmotionToExpressionIndex[emotion]
    if (row === undefined) return
    const baseTargets = now.baseTargets.map((cells, i) =>
      i === row ? cells.map((cell, field) => {
        const channel = RING.indexOf(field as (typeof RING)[number])
        return channel >= 0 ? { ...cell, value: rgb[channel]! } : cell
      }) : cells,
    )
    fc.replaceFaceConfigState({ ...now, baseTargets })
    show(emotion)
    redraw()
  }

  return (
    <Page>
      <div className="grid items-start gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <div className="top-4 flex flex-col gap-2 lg:sticky">
          <PreviewFace fc={fc} />
          <p className="m-0 text-center text-[0.78rem] text-face-muted">
            {shown ? `Showing ${shown}.` : 'Choose an emotion to see its ring.'}
          </p>
        </div>

        <div className="flex flex-col gap-4">
          <Panel title="Face">
            <div className="divide-y divide-face-border/60">
              <FieldRow label="Background" hint="What the screen is filled with behind the face.">
                <Colour label="Background" value={config.colours.background} onChange={(rgb) => setColour('background', rgb)} />
              </FieldRow>
              <FieldRow label="Foreground" hint="The eyes, the mouth and everything else drawn on it.">
                <Colour label="Foreground" value={config.colours.foreground} onChange={(rgb) => setColour('foreground', rgb)} />
              </FieldRow>
            </div>
          </Panel>

          <Panel title="Mood ring">
            <Hint>
              The ring round the face, and the lights on a robot's base, take their colour from the mood: each
              emotion has one, and between emotions they are blended. A verb can override the ring from its timeline.
            </Hint>
            <div className="divide-y divide-face-border/60">
              {config.emotionNames.map((name, emotion) => {
                const row = config.baseTargets[config.namedEmotionToExpressionIndex[emotion] ?? -1]
                if (!row) return null
                const rgb = RING.map((field) => row[field]?.value ?? 0)
                return (
                  <div key={name} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-2">
                    <button
                      type="button"
                      className={`min-w-[10rem] flex-1 text-left text-sm hover:text-face-accent ${shown === name ? 'text-face-accent' : ''}`}
                      onClick={() => show(emotion)}
                    >
                      {name}
                    </button>
                    <Colour label={`Ring colour of ${name}`} value={rgb} onChange={(next) => setRing(emotion, next)} />
                  </div>
                )
              })}
            </div>
          </Panel>
        </div>
      </div>
    </Page>
  )
}
