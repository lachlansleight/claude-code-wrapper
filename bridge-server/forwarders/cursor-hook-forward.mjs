#!/usr/bin/env node
// Cursor → Sultana bridge hook forwarder.
//
// Wire this in ~/.cursor/hooks.json or <project>/.cursor/hooks.json as
// the `command` for any hook event. Cursor sends a JSON payload on stdin
// (with `hook_event_name`); this script POSTs it to /hooks/cursor and
// prints `{}` to stdout so Cursor sees a valid (no-op) hook response.
//
// Env vars:
//   BRIDGE_URL    default http://127.0.0.1:8787
//   BRIDGE_TOKEN  only for a bridge on another machine; one on this machine
//                 (such as the Sultana app's) takes local hooks without it
//   BRIDGE_BUS    the bus to publish to, on a hosted bridge
//   BRIDGE_RAW    1 to have a hosted bridge pass the raw payload on too
//   BRIDGE_HOOK_TIMEOUT_MS  default 500
//
// Always exits 0 — never block the agent on bridge failures.

import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { URL } from 'node:url'

const BRIDGE_URL = process.env.BRIDGE_URL || 'http://127.0.0.1:8787'
const BRIDGE_TOKEN = process.env.BRIDGE_TOKEN
const TIMEOUT_MS = Number.parseInt(process.env.BRIDGE_HOOK_TIMEOUT_MS || '500', 10)

async function readStdin() {
  if (process.stdin.isTTY) return ''
  const chunks = []
  return new Promise((resolve) => {
    process.stdin.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)))
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    process.stdin.on('error', () => resolve(''))
  })
}

function post(url, body, token) {
  return new Promise((resolve) => {
    const mod = url.protocol === 'https:' ? httpsRequest : httpRequest
    const req = mod(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || (url.protocol === 'https:' ? 443 : 80),
        method: 'POST',
        path: url.pathname + url.search,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(body),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        timeout: TIMEOUT_MS,
      },
      (res) => { res.resume(); res.on('end', resolve) },
    )
    req.on('error', (err) => { process.stderr.write(`[bridge:cursor] post failed: ${err.message}\n`); resolve() })
    req.on('timeout', () => { process.stderr.write(`[bridge:cursor] post timeout ${TIMEOUT_MS}ms\n`); req.destroy(); resolve() })
    req.write(body)
    req.end()
  })
}

const raw = await readStdin()
let payload = null
const normalizedRaw = raw.replace(/^\uFEFF/, '')
try { payload = JSON.parse(normalizedRaw) } catch { payload = { raw } }
const hookType =
  (payload && typeof payload.hook_event_name === 'string' && payload.hook_event_name) ||
  process.argv[2] ||
  'unknown'

const body = JSON.stringify({ hook_type: hookType, payload })
const target = new URL('/hooks/cursor', BRIDGE_URL)
// A hosted bridge has many buses: say which one. BRIDGE_RAW=1 also asks it to
// pass the whole hook payload on to subscribers that want raw payloads.
if (process.env.BRIDGE_BUS) target.searchParams.set('bus', process.env.BRIDGE_BUS)
if (process.env.BRIDGE_RAW === '1') target.searchParams.set('raw', '1')
await post(target, body, BRIDGE_TOKEN)
process.stdout.write('{}')
process.exit(0)
