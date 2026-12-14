#!/usr/bin/env node
// The built-in face preset: presets/builtin.json, and the copy of it that
// each robot's firmware compiles in (src/face/BuiltinPreset.generated.h).
// The JSON is the source; the headers are written from it, here.
//
//   npm run builtin                  write the headers from presets/builtin.json
//   npm run builtin -- PRESET.json   make PRESET.json the built-in, then write them
//   npm run builtin -- --check       write nothing; exit 1 if a header is out of date
//
// PRESET.json is a preset as the Face Editor exports it (its Preset page,
// "Export as JSON"): to change the built-in, edit a copy of it there, export
// it and hand the file to this.
//
// Afterwards the firmware's own tests need their copy of the built-in
// rewritten: `make golden` in robot/sultana-bot-v4/host and
// robot/sultana-bot-v3/host. Commit the JSON, the headers and what that
// changes together. (`npm run builtin` builds the bridge first; run by hand,
// this needs `npm run build:server`.)

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BUILTIN_HEADER, FIRMWARE_TARGETS, builtinHeader } from '../dist/presets/header.js'
import { validatePreset } from '../dist/presets/validate.js'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const builtinJson = join(repo, 'bridge-server/presets/builtin.json')
const shown = (file) => relative(repo, file)

const args = process.argv.slice(2)
const check = args.includes('--check')
const given = args.filter((a) => !a.startsWith('--'))
if (given.length > 1 || args.some((a) => a.startsWith('--') && a !== '--check') || (check && given.length)) {
  console.error('usage: builtin-preset.mjs [PRESET.json | --check]')
  process.exit(2)
}

const read = (file) => {
  let document
  try {
    document = JSON.parse(readFileSync(file, 'utf8'))
  } catch (err) {
    console.error(`${file}: ${err instanceof Error ? err.message : err}`)
    process.exit(1)
  }
  const problem = validatePreset(document)
  if (problem) {
    console.error(`${file} is not a preset: ${problem}`)
    process.exit(1)
  }
  return document
}

const document = read(given[0] ? resolve(given[0]) : builtinJson)
const header = builtinHeader(document)
const writes = FIRMWARE_TARGETS.map((robot) => ({ file: join(repo, robot, BUILTIN_HEADER), content: header }))
if (given[0]) writes.unshift({ file: builtinJson, content: `${JSON.stringify(document, null, 2)}\n` })

const stale = writes.filter((w) => !existsSync(w.file) || readFileSync(w.file, 'utf8') !== w.content)

if (check) {
  for (const w of stale) console.error(`${shown(w.file)} is not what presets/builtin.json gives: npm run builtin (in bridge-server)`)
  process.exit(stale.length ? 1 : 0)
}

for (const w of stale) {
  writeFileSync(w.file, w.content)
  console.log(`wrote ${shown(w.file)}`)
}
if (stale.length === 0) {
  console.log('The firmware already has this built-in: nothing to write.')
} else {
  console.log(
    '\nThe built-in changed. Before committing:\n' +
      '  make golden    in robot/sultana-bot-v4/host and robot/sultana-bot-v3/host (their copy of it, and the traces)\n' +
      '  npm test       here',
  )
}
