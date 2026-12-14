#!/usr/bin/env node
// Compiles a preset document (as the Face Editor exports one, schema 7) to a
// blob, as the hosted bridge does for a device. For trying a preset on the
// host build of the firmware without a bridge:
//
//   node scripts/compile-preset.mjs PRESET.json OUT.blob [--id ID] [--version N] [--format N]
//
//   robot/sultana-bot-v4/host/build/sultana-replay LOG.jsonl --preset OUT.blob --frames DIR
//
// Needs the bridge built (npm run build:server). Exits 1, saying why, for a
// document that is not a preset.

import { readFileSync, writeFileSync } from 'node:fs'
import { compilePreset } from '../dist/presets/blob.js'

const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  if (i < 0) return fallback
  const [, value] = args.splice(i, 2)
  return value
}
const id = opt('id', 'local')
const version = Number(opt('version', '1'))
const format = Number(opt('format', '1'))
const [input, output] = args
if (!input || !output) {
  console.error('usage: compile-preset.mjs PRESET.json OUT.blob [--id ID] [--version N] [--format N]')
  process.exit(2)
}

try {
  const blob = compilePreset(JSON.parse(readFileSync(input, 'utf8')), { id, version, format })
  writeFileSync(output, blob)
  console.log(`${output}: ${blob.length} bytes, preset ${id} version ${version}, format ${format}`)
} catch (err) {
  console.error(`${input}: ${err instanceof Error ? err.message : err}`)
  process.exit(1)
}
