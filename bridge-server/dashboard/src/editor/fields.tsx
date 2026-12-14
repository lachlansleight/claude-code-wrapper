import { useEffect, useState, type ReactNode } from 'react'
import { INPUT } from '../ui'

// Numbers in a preset, as rows of a form: a label and what it means on the
// left, the number on the right. The bridge has the last word on what a
// preset may hold; these only keep a slip of the finger from being typed.

export interface NumberSpec<K extends string> {
  key: K
  label: string
  hint?: string
  unit?: string
  step?: number
  min?: number
  max?: number
}

/** A number that is only handed on once it is one. */
export function NumberBox(props: {
  value: number
  label: string
  step?: number
  min?: number
  max?: number
  onChange: (value: number) => void
}): JSX.Element {
  const [text, setText] = useState(String(props.value))
  // Follow the preset when it changes from elsewhere (another preset loaded).
  useEffect(() => {
    setText((now) => (Number(now) === props.value ? now : String(props.value)))
  }, [props.value])
  return (
    <input
      type="number"
      aria-label={props.label}
      className={`${INPUT} w-28 text-right font-mono`}
      value={text}
      step={props.step ?? 1}
      min={props.min}
      max={props.max}
      onChange={(e) => {
        setText(e.target.value)
        const n = Number(e.target.value)
        if (e.target.value.trim() === '' || !Number.isFinite(n)) return
        if (props.min !== undefined && n < props.min) return
        if (props.max !== undefined && n > props.max) return
        props.onChange(n)
      }}
    />
  )
}

export function FieldRow(props: { label: string; hint?: string; unit?: string; children: ReactNode }): JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-2">
      <div className="flex min-w-[14rem] flex-1 flex-col gap-0.5">
        <span className="text-sm">{props.label}</span>
        {props.hint && <span className="text-[0.78rem] leading-snug text-face-muted">{props.hint}</span>}
      </div>
      <div className="flex items-center gap-2">
        {props.children}
        <span className="w-8 text-[0.78rem] text-face-muted">{props.unit ?? ''}</span>
      </div>
    </div>
  )
}

/** One row per number of an object, in the order given. */
export function NumberRows<K extends string>(props: {
  values: Record<K, number>
  specs: readonly NumberSpec<K>[]
  onChange: (key: K, value: number) => void
}): JSX.Element {
  return (
    <div className="divide-y divide-face-border/60">
      {props.specs.map((spec) => (
        <FieldRow key={spec.key} label={spec.label} hint={spec.hint} unit={spec.unit}>
          <NumberBox
            label={spec.label}
            value={props.values[spec.key]}
            step={spec.step}
            min={spec.min}
            max={spec.max}
            onChange={(value) => props.onChange(spec.key, value)}
          />
        </FieldRow>
      ))}
    </div>
  )
}
