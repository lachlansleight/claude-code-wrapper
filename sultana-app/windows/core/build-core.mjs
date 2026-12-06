#!/usr/bin/env node
// Builds SultanaCore.dll: the sultana-bot-v4 firmware's behaviour, face and
// motion code (robot/sultana-bot-v4/host), for the Sultana Windows app to load.
//
//   node sultana-app/windows/core/build-core.mjs [--force]
//
// Writes sultana-app/windows/build/core/SultanaCore.dll. The file list is
// FIRMWARE_SRCS and HOST_SRCS in robot/sultana-bot-v4/host/Makefile, read from
// there so there is nothing to keep in step. Needs a mingw-w64 g++ (WinLibs,
// MSYS2): SULTANA_CXX if set, else g++ on PATH, else a WinLibs that winget
// installed. Nothing else: no make, no shell.
//
// The DLL is linked statically against libstdc++ and winpthread, so it needs
// only the Universal C Runtime, which every Windows 10 and 11 has.

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '../../..')
const hostDir = join(repo, 'robot/sultana-bot-v4/host')
const firmwareDir = join(repo, 'robot/sultana-bot-v4/src')
const buildDir = resolve(here, '../build/core')
const output = join(buildDir, 'SultanaCore.dll')
const force = process.argv.includes('--force')

function fail(message) {
  console.error(`error: SultanaCore: ${message}`)
  process.exit(1)
}

/** A `NAME := a \ b \ c` list from the host Makefile. */
function makefileList(name) {
  const lines = readFileSync(join(hostDir, 'Makefile'), 'utf8').split(/\r?\n/)
  const start = lines.findIndex((line) => line.startsWith(`${name} :=`))
  if (start < 0) fail(`no ${name} in ${join(hostDir, 'Makefile')}`)
  const words = []
  for (let i = start; i < lines.length; i++) {
    const line = i === start ? lines[i].slice(lines[i].indexOf(':=') + 2) : lines[i]
    words.push(...line.replace(/\\\s*$/, '').trim().split(/\s+/).filter(Boolean))
    if (!/\\\s*$/.test(lines[i])) break
  }
  return words
}

function findCompiler() {
  if (process.env.SULTANA_CXX) return process.env.SULTANA_CXX
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (dir && existsSync(join(dir, 'g++.exe'))) return join(dir, 'g++.exe')
  }
  // A shell opened before WinLibs was installed doesn't have it on PATH yet.
  const packages = join(process.env.LOCALAPPDATA ?? '', 'Microsoft/WinGet/Packages')
  if (existsSync(packages)) {
    for (const name of readdirSync(packages)) {
      const candidate = join(packages, name, 'mingw64/bin/g++.exe')
      if (name.startsWith('BrechtSanders.WinLibs') && existsSync(candidate)) return candidate
    }
  }
  for (const candidate of ['C:/msys64/ucrt64/bin/g++.exe', 'C:/msys64/mingw64/bin/g++.exe']) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

function newestHeader(dir) {
  let newest = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'build') newest = Math.max(newest, newestHeader(path))
    } else if (/\.(h|hpp|def)$/.test(entry.name)) {
      newest = Math.max(newest, statSync(path).mtimeMs)
    }
  }
  return newest
}

const mtime = (path) => (existsSync(path) ? statSync(path).mtimeMs : 0)

const compiler = findCompiler()
if (!compiler) {
  fail(
    'no g++ found. Install a mingw-w64 toolchain (winget install BrechtSanders.WinLibs.POSIX.UCRT), ' +
      'or set SULTANA_CXX to a g++.exe.',
  )
}
// g++ finds its own helpers beside itself, but they need its DLLs on PATH.
const env = { ...process.env, PATH: `${dirname(compiler)}${delimiter}${process.env.PATH ?? ''}` }

const includes = ['stubs', 'hal', 'core', 'third_party/ArduinoJson']
  .map((dir) => `-I${join(hostDir, dir)}`)
  .concat(`-I${firmwareDir}`)
// The Makefile's flags, without debug information.
const common = ['-std=gnu++17', '-O2', '-D_USE_MATH_DEFINES', ...includes]

const sources = [
  ...makefileList('FIRMWARE_SRCS').map((file) => ({
    source: join(firmwareDir, file),
    object: join(buildDir, 'fw', file.replace(/\.cpp$/, '.o')),
    // The firmware compiles as it is; its warnings are the firmware's business.
    flags: [...common, '-w'],
  })),
  ...makefileList('HOST_SRCS').map((file) => ({
    source: join(hostDir, file),
    object: join(buildDir, 'host', file.replace(/\.cpp$/, '.o')),
    flags: [...common, '-Wall', '-Wextra', '-Wno-unused-parameter'],
  })),
]

const headers = Math.max(
  newestHeader(firmwareDir),
  newestHeader(hostDir),
  mtime(join(here, 'SultanaCore.def')),
  mtime(fileURLToPath(import.meta.url)),
)
const stale = sources.filter(
  ({ source, object }) => force || mtime(object) < Math.max(mtime(source), headers),
)

function compile({ source, object, flags }) {
  mkdirSync(dirname(object), { recursive: true })
  return new Promise((done) => {
    const child = spawn(compiler, [...flags, '-c', source, '-o', object], { env, stdio: ['ignore', 'inherit', 'inherit'] })
    child.on('error', (error) => fail(`can't run ${compiler}: ${error.message}`))
    child.on('exit', (code) => done(code === 0))
  })
}

if (stale.length > 0) {
  console.log(`SultanaCore: compiling ${stale.length} of ${sources.length} files with ${compiler}`)
  const queue = [...stale]
  let failed = false
  const worker = async () => {
    for (let job = queue.shift(); job && !failed; job = queue.shift()) {
      if (!(await compile(job))) failed = true
    }
  }
  await Promise.all(Array.from({ length: Math.min(queue.length, availableParallelism()) }, worker))
  if (failed) fail('compiling failed')
}

if (stale.length > 0 || !existsSync(output)) {
  const link = spawnSync(
    compiler,
    [
      '-shared', '-static', '-static-libgcc', '-static-libstdc++', '-s',
      '-o', output,
      ...sources.map(({ object }) => object),
      join(here, 'SultanaCore.def'),
    ],
    { env, stdio: 'inherit' },
  )
  if (link.status !== 0) fail('linking failed')
  console.log(`SultanaCore: built ${output}`)
}
