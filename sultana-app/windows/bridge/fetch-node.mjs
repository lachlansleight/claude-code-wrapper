#!/usr/bin/env node
// Downloads the Node.js release pinned in node.env (Windows x64) into
// sultana-app/windows/build/node/, checks it against the pinned SHA-256, and
// prints the path of its node.exe. Does nothing but print the path if it's
// already there. install.ps1 and release.ps1 run it; embed.mjs then uses it.
//
//   node sultana-app/windows/bridge/fetch-node.mjs

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

/** NODE_VERSION and NODE_SHA256 from node.env. */
export function pinnedNode() {
  const env = Object.fromEntries(
    readFileSync(join(here, 'node.env'), 'utf8')
      .split(/\r?\n/)
      .filter((line) => /^[A-Z_]+=/.test(line))
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]),
  )
  const directory = resolve(here, `../build/node/node-v${env.NODE_VERSION}-win-x64`)
  return { version: env.NODE_VERSION, sha256: env.NODE_SHA256, directory, binary: join(directory, 'node.exe') }
}

async function download(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: ${response.status} ${response.statusText}`)
  return Buffer.from(await response.arrayBuffer())
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { version, sha256, directory, binary } = pinnedNode()
  if (!existsSync(binary)) {
    console.error(`Downloading Node ${version} (Windows x64)…`)
    const data = await download(`https://nodejs.org/dist/v${version}/win-x64/node.exe`)
    const actual = createHash('sha256').update(data).digest('hex')
    if (actual !== sha256) {
      console.error(`error: node.exe has SHA-256 ${actual}, expected ${sha256} (node.env)`)
      process.exit(1)
    }
    mkdirSync(directory, { recursive: true })
    writeFileSync(`${binary}.partial`, data)
    rmSync(binary, { force: true })
    renameSync(`${binary}.partial`, binary)
    // The licence notice has to travel with the binary; it isn't beside node.exe on the server.
    writeFileSync(
      join(directory, 'LICENSE'),
      await download(`https://raw.githubusercontent.com/nodejs/node/v${version}/LICENSE`),
    )
  }
  console.log(binary)
}
