// The built-in preset: the one compiled into the firmware, which a device
// runs until it is given another, and which a new preset starts as a copy of.
//
// presets/builtin.json is the source: the firmware's own copy of it
// (robot/*/src/face/BuiltinPreset.generated.h) is written from it by
// `npm run builtin` (scripts/builtin-preset.mjs, header.ts).
// The app's bundle of the bridge leaves the file out: a local bridge keeps
// no presets and never asks for it.

import { readFileSync } from 'node:fs'
import type { PresetDocument } from './document.js'
import { asPreset } from './validate.js'

export const BUILTIN_PRESET_ID = 'builtin'
export const BUILTIN_PRESET_NAME = 'Built-in'

let cached: PresetDocument | null = null

/** A copy of the built-in preset's document, the caller's to change. */
export function builtinPreset(): PresetDocument {
  if (!cached) {
    const file = new URL('../../presets/builtin.json', import.meta.url)
    cached = asPreset(JSON.parse(readFileSync(file, 'utf8')))
  }
  return structuredClone(cached)
}
