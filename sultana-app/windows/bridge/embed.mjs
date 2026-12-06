#!/usr/bin/env node
// The Windows app's "Embed Bridge and Plugin" step (the csproj runs it before
// every build): gathers what the app carries besides its own code into
// sultana-app/windows/build/embed/, which the build copies beside Sultana.exe.
//
//   bridge/sultana-bridge.exe   Node, to run the bridge
//   bridge/bridge.mjs           the bridge as one file (bridge-server/scripts/bundle.mjs)
//   bridge/dashboard/           the bridge's web dashboard, which it serves from beside itself
//   ClaudePlugin/               a marketplace holding only the sultana plugin (sultana-app/common/claude-plugin/)
//   Licenses/                   licence texts for all the third-party code:
//                               Node, ws, React, ArduinoJson, TFT_eSPI
//
//   node sultana-app/windows/bridge/embed.mjs --version 0.2.0
//
// Node is SULTANA_NODE if set, else the release pinned in node.env if
// fetch-node.mjs has downloaded it (install.ps1 and release.ps1 do), else the
// Node running this script. bridge-server/ needs `npm install` first.
//
// The same job as sultana-app/macos/bridge/embed-bridge.sh, without the code
// signing.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pinnedNode } from './fetch-node.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '../../..')
const out = resolve(here, '../build/embed')
const bridgeOut = join(out, 'bridge')
const licenses = join(out, 'Licenses')
const bridgeServer = join(repo, 'bridge-server')

function fail(message) {
  console.error(`error: Embed Bridge: ${message}`)
  process.exit(1)
}

const versionFlag = process.argv.indexOf('--version')
const appVersion = versionFlag > 0 ? process.argv[versionFlag + 1] : '0.0.0'

/** Every file under dir, as paths relative to it with forward slashes, sorted. */
function filesUnder(dir, skip = () => false) {
  const found = []
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      if (skip(entry.name)) continue
      if (entry.isDirectory()) walk(path)
      else found.push(relative(dir, path).split('\\').join('/'))
    }
  }
  walk(dir)
  return found.sort()
}

const newestIn = (dir, skip) =>
  Math.max(0, ...filesUnder(dir, skip).map((file) => statSync(join(dir, file)).mtimeMs))

// ---- Node -------------------------------------------------------------------

function findNode() {
  if (process.env.SULTANA_NODE) return process.env.SULTANA_NODE
  const pinned = pinnedNode()
  return existsSync(pinned.binary) ? pinned.binary : process.execPath
}

const node = findNode()
if (!existsSync(node)) fail(`${node} doesn't exist (SULTANA_NODE).`)
const nodeInfo = JSON.parse(
  execFileSync(node, ['-p', 'JSON.stringify({ version: process.versions.node, arch: process.arch })'], { encoding: 'utf8' }),
)
if (Number(nodeInfo.version.split('.')[0]) < 20) fail(`${node} is Node ${nodeInfo.version}, older than Node 20.`)
if (nodeInfo.arch !== 'x64') {
  console.warn(`warning: Embed Bridge: ${node} is ${nodeInfo.arch}, not x64, so the built-in bridge may not run.`)
}
if (!existsSync(join(bridgeServer, 'node_modules/esbuild'))) fail("run 'npm install' in bridge-server/ first.")

// ---- The bridge and its dashboard -------------------------------------------

mkdirSync(bridgeOut, { recursive: true })
const bundle = join(bridgeOut, 'bridge.mjs')
const sourcesChanged = Math.max(
  newestIn(join(bridgeServer, 'src')),
  newestIn(join(bridgeServer, 'dashboard'), (name) => name === 'node_modules'),
  newestIn(join(bridgeServer, 'scripts')),
  statSync(join(bridgeServer, 'package.json')).mtimeMs,
)
if (!existsSync(bundle) || statSync(bundle).mtimeMs < sourcesChanged || !existsSync(join(licenses, 'ws.txt'))) {
  console.log(`Embedding the bridge with Node ${nodeInfo.version} from ${node}`)
  execFileSync(process.execPath, [join(bridgeServer, 'scripts/bundle.mjs'), bridgeOut], { stdio: 'inherit' })
  rmSync(licenses, { recursive: true, force: true })
  renameSync(join(bridgeOut, 'licenses'), licenses)
  const thirdParty = join(repo, 'robot/sultana-bot-v4/host/third_party')
  copyFileSync(join(thirdParty, 'ArduinoJson/LICENSE.txt'), join(licenses, 'ArduinoJson.txt'))
  copyFileSync(join(thirdParty, 'TFT_eSPI-LICENSE.txt'), join(licenses, 'TFT_eSPI.txt'))
}
const nodeLicense = join(dirname(node), 'LICENSE')
if (existsSync(nodeLicense)) {
  copyFileSync(nodeLicense, join(licenses, 'node.txt'))
} else {
  console.warn(`warning: Embed Bridge: no LICENSE beside ${node}; the app ships without Node's licence notice.`)
}

// ---- The Node runtime ----------------------------------------------------------

// 80 MB: copy it only when it is another Node than last time.
const runtime = join(bridgeOut, 'sultana-bridge.exe')
const stamp = resolve(here, '../build/sultana-bridge.stamp')
const nodeStat = statSync(node)
const want = `${node} ${nodeStat.size} ${nodeStat.mtimeMs}`
if (!existsSync(runtime) || !existsSync(stamp) || readFileSync(stamp, 'utf8') !== want) {
  copyFileSync(node, runtime)
  writeFileSync(stamp, want)
}

// ---- The plugin, as a one-plugin marketplace for `claude plugin marketplace add` --

// Its version is the app's plus a hash of the plugin's files, so Claude Code
// (and the app's Settings) can tell an installed copy from an older app. The
// hash is made the way embed-bridge.sh makes it (shasum of shasum's listing).
const pluginSource = join(repo, 'sultana-app/common/claude-plugin')
const listing = filesUnder(pluginSource, (name) => name === 'README.md')
  .map((file) => `${createHash('sha1').update(readFileSync(join(pluginSource, file))).digest('hex')}  ./${file}\n`)
  .join('')
const pluginHash = createHash('sha1').update(listing).digest('hex').slice(0, 8)

const marketplace = join(out, 'ClaudePlugin')
rmSync(marketplace, { recursive: true, force: true })
mkdirSync(join(marketplace, '.claude-plugin'), { recursive: true })
cpSync(pluginSource, join(marketplace, 'sultana-plugin'), { recursive: true })
const catalogue = JSON.parse(readFileSync(join(repo, '.claude-plugin/marketplace.json'), 'utf8'))
catalogue.plugins = catalogue.plugins
  .filter((plugin) => plugin.name === 'sultana')
  .map((plugin) => ({ ...plugin, source: './sultana-plugin' }))
writeFileSync(join(marketplace, '.claude-plugin/marketplace.json'), JSON.stringify(catalogue, null, 2) + '\n')
const manifest = join(marketplace, 'sultana-plugin/.claude-plugin/plugin.json')
const plugin = JSON.parse(readFileSync(manifest, 'utf8'))
plugin.version = `${appVersion}+${pluginHash}`
writeFileSync(manifest, JSON.stringify(plugin, null, 2) + '\n')
