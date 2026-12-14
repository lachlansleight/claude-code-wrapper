#!/usr/bin/env node
// Two throwaway bridges for trying things out, without accounts on a real
// server and without touching the bridge on 8787:
//
//   8798  a hosted-mode bridge, with a made-up account read from
//         bridge-server/.dev/accounts.json (created on first run)
//   8797  a local-mode bridge that relays to bus_main on the first
//
//   npm run build && node scripts/dev-bridges.mjs [--raw] [--lan]
//
// Hooks posted to 8797 show up on http://127.0.0.1:8798 (sign in with
// dev-user-token). --raw relays raw hook payloads too. --lan makes both
// listen on every interface, so a real robot on your network can reach them
// (its serial command: /set-cloud http://<this Mac's IP>:8798). Nothing from
// your shell's environment reaches either bridge.

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const entry = join(root, 'dist/index.js')
const accounts = join(root, '.dev/accounts.json')

const HOSTED_PORT = 8798
const LOCAL_PORT = 8797
const LOCAL_TOKEN = 'dev'

if (!existsSync(entry)) {
  console.error('Build first: npm run build')
  process.exit(1)
}
if (!existsSync(accounts)) {
  mkdirSync(dirname(accounts), { recursive: true })
  writeFileSync(
    accounts,
    JSON.stringify(
      {
        accounts: {
          dev: {
            user_tokens: ['dev-user-token'],
            buses: [
              { id: 'bus_main', name: 'Main' },
              { id: 'bus_cursor', name: 'Cursor' },
            ],
            devices: [
              { id: 'dev_mac', name: 'This Mac', kind: 'app', key: 'sdk_dev_mac' },
              { id: 'dev_robot', name: 'Desk robot', kind: 'robot', model: 'sultana-bot-v4', key: 'sdk_dev_robot' },
              { id: 'dev_tool', name: 'Face editor', kind: 'tool', key: 'sdk_dev_tool' },
            ],
          },
        },
      },
      null,
      2,
    ) + '\n',
  )
}

const base = { PATH: process.env.PATH ?? '/usr/bin:/bin' }
const host = process.argv.includes('--lan') ? '0.0.0.0' : '127.0.0.1'
const children = [
  spawn(
    process.execPath,
    [entry, '--mode', 'hosted', '--auth', 'file', '--accounts-file', accounts, '--host', host, '--port', String(HOSTED_PORT)],
    { env: base, stdio: 'inherit' },
  ),
  spawn(
    process.execPath,
    [
      entry,
      '--host',
      host,
      '--port',
      String(LOCAL_PORT),
      '--data-dir',
      join(root, '.dev'),
      '--upstream',
      `http://127.0.0.1:${HOSTED_PORT}`,
      '--upstream-bus',
      'bus_main',
      ...(process.argv.includes('--raw') ? ['--upstream-raw'] : []),
    ],
    { env: { ...base, BRIDGE_TOKEN: LOCAL_TOKEN, BRIDGE_UPSTREAM_KEY: 'sdk_dev_mac' }, stdio: 'inherit' },
  ),
]

console.log(`
  hosted bridge  http://127.0.0.1:${HOSTED_PORT}   sign in with: dev-user-token
                 device keys: sdk_dev_mac  sdk_dev_robot  sdk_dev_tool   buses: bus_main  bus_cursor
  local bridge   http://127.0.0.1:${LOCAL_PORT}/#token=${LOCAL_TOKEN}   relays to bus_main
`)

// A face preset on the made-up account, given to its robot, so there is
// something to fetch: scripts/fake-robot.mjs --key sdk_dev_robot downloads it.
async function seedPreset() {
  const api = `http://127.0.0.1:${HOSTED_PORT}`
  const headers = { Authorization: 'Bearer dev-user-token', 'Content-Type': 'application/json' }
  for (let tries = 0; tries < 50; tries++) {
    try {
      const listed = await fetch(`${api}/api/presets`, { headers })
      if (!listed.ok) throw new Error(String(listed.status))
      if ((await listed.json()).presets.length > 0) return
      const made = await fetch(`${api}/api/presets`, { method: 'POST', headers, body: JSON.stringify({ name: 'Dev preset' }) })
      const { preset } = await made.json()
      await fetch(`${api}/api/devices/dev_robot`, { method: 'PATCH', headers, body: JSON.stringify({ preset: preset.id }) })
      console.log(`  made face preset "${preset.name}" (${preset.id}) and gave it to dev_robot\n`)
      return
    } catch {
      await new Promise((r) => setTimeout(r, 100))
    }
  }
}
void seedPreset()

const stop = () => {
  for (const child of children) child.kill('SIGTERM')
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
for (const child of children) {
  child.on('exit', (code) => {
    stop()
    process.exitCode = code ?? 0
  })
}
