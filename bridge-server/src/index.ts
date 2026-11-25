#!/usr/bin/env node
// Agent-agnostic robot bridge. A Node service: agent CLIs (Claude Code,
// Codex, Cursor, OpenCode) POST hook payloads to /hooks/<agent>, and clients
// subscribe over WebSocket to the events they become.
//
// Local mode (the default) is one person's bridge: one bus, BRIDGE_TOKEN. It
// can relay its events up to a hosted bridge. Hosted mode is a shared server
// with accounts and many buses. See README.md.

import net from 'node:net'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { Authenticator } from './auth.js'
import { loadDotenv } from './dotenv.js'
import { HOSTED_LIMITS, LOCAL_LIMITS } from './limits.js'
import { configureLogger, logger } from './logger.js'
import { startHttpServer } from './http.js'
import { startRelay } from './relay.js'
import { startRtdbMirror } from './rtdb-mirror.js'
import { dashboardAvailable } from './static.js'
import { JsonFileStore, type Store, type UserVerifier } from './store.js'
import { attachWebSocketServer } from './ws.js'
import { VERSION, type AuthKind, type BridgeConfig, type BridgeMode, type UpstreamConfig } from './types.js'

/** Exit status when the port is taken, so a supervising app can tell. */
const EXIT_PORT_IN_USE = 3

const USAGE = `usage: node dist/index.js [options]

  --host <address>     address to listen on (default: BRIDGE_HOST, else 127.0.0.1
                       in local mode, 0.0.0.0 in hosted mode; 0.0.0.0 lets
                       robots on your network connect)
  --port <n>           port (default: BRIDGE_PORT, else PORT, else 8787)
  --data-dir <dir>     where turn logs go (default: the working directory)
  --turn-logs          write turn logs under --managed too
  --managed            run as an app's child process: ignore .env, no turn logs,
                       print JSON status lines on stdout, and exit when stdin
                       closes
  -h, --help           show this help

 Relaying this bridge's events to a hosted bridge (local mode):
  --upstream <url>     the hosted bridge (default: BRIDGE_UPSTREAM_URL)
  --upstream-bus <id>  the bus there to publish to (default: BRIDGE_UPSTREAM_BUS)
  --upstream-raw       send raw hook payloads too (default: BRIDGE_UPSTREAM_RAW=1)
                       The device key comes from BRIDGE_UPSTREAM_KEY.

 Running as a hosted bridge, with accounts and many buses:
  --mode hosted        (default: BRIDGE_MODE, else local)
  --auth <kind>        where accounts come from: firebase or file
                       (default: BRIDGE_AUTH, else firebase)
  --accounts-file <f>  the accounts file for --auth file
                       (default: BRIDGE_ACCOUNTS_FILE)
  --behind-proxy       a reverse proxy is in front: take client addresses from
                       X-Forwarded-For (default: BRIDGE_BEHIND_PROXY=1)

In local mode the token always comes from BRIDGE_TOKEN (environment or .env),
never the command line, so it doesn't show up in ps. Exits with status
${EXIT_PORT_IN_USE} if the port is already in use.
`

interface CommandLine {
  host?: string
  port?: string
  dataDir?: string
  turnLogs: boolean
  managed: boolean
  mode?: string
  auth?: string
  accountsFile?: string
  behindProxy: boolean
  upstream?: string
  upstreamBus?: string
  upstreamRaw: boolean
}

function fatal(message: string): never {
  process.stderr.write(`[bridge:fatal] ${message}\n`)
  process.exit(1)
}

function parseCommandLine(): CommandLine {
  try {
    const { values } = parseArgs({
      options: {
        host: { type: 'string' },
        port: { type: 'string' },
        'data-dir': { type: 'string' },
        'turn-logs': { type: 'boolean', default: false },
        managed: { type: 'boolean', default: false },
        mode: { type: 'string' },
        auth: { type: 'string' },
        'accounts-file': { type: 'string' },
        'behind-proxy': { type: 'boolean', default: false },
        upstream: { type: 'string' },
        'upstream-bus': { type: 'string' },
        'upstream-raw': { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    })
    if (values.help) {
      process.stdout.write(USAGE)
      process.exit(0)
    }
    return {
      host: values.host,
      port: values.port,
      dataDir: values['data-dir'],
      turnLogs: values['turn-logs'] === true,
      managed: values.managed === true,
      mode: values.mode,
      auth: values.auth,
      accountsFile: values['accounts-file'],
      behindProxy: values['behind-proxy'] === true,
      upstream: values.upstream,
      upstreamBus: values['upstream-bus'],
      upstreamRaw: values['upstream-raw'] === true,
    }
  } catch (err) {
    process.stderr.write(`${(err as Error).message}\n\n${USAGE}`)
    process.exit(2)
  }
}

const args = parseCommandLine()
// A managed bridge gets everything from its parent; a stray .env beside the
// script must not change it.
const dotenvPath = args.managed ? null : loadDotenv()

function env(name: string): string | undefined {
  return process.env[name]?.trim() || undefined
}

function flag(name: string): boolean {
  const v = env(name)?.toLowerCase()
  return v === '1' || v === 'true' || v === 'yes'
}

function loadUpstream(): UpstreamConfig | undefined {
  const url = args.upstream?.trim() || env('BRIDGE_UPSTREAM_URL')
  if (!url) return undefined
  const bus = args.upstreamBus?.trim() || env('BRIDGE_UPSTREAM_BUS')
  const key = env('BRIDGE_UPSTREAM_KEY')
  if (!bus) fatal('an upstream bridge needs a bus: --upstream-bus or BRIDGE_UPSTREAM_BUS')
  if (!key) fatal('an upstream bridge needs this device\'s key in BRIDGE_UPSTREAM_KEY')
  try {
    const parsed = new URL(url)
    if (!['http:', 'https:', 'ws:', 'wss:'].includes(parsed.protocol)) throw new Error('unsupported scheme')
  } catch {
    fatal(`upstream address is not a URL: ${url}`)
  }
  return { url, bus, key, raw: args.upstreamRaw || flag('BRIDGE_UPSTREAM_RAW') }
}

function loadConfig(): BridgeConfig {
  const modeRaw = args.mode?.trim() || env('BRIDGE_MODE') || 'local'
  if (modeRaw !== 'local' && modeRaw !== 'hosted') fatal(`mode must be local or hosted, not ${modeRaw}`)
  const mode: BridgeMode = modeRaw

  let auth: AuthKind = 'local'
  let token = ''
  if (mode === 'hosted') {
    const authRaw = args.auth?.trim() || env('BRIDGE_AUTH') || 'firebase'
    if (authRaw !== 'firebase' && authRaw !== 'file') fatal(`auth must be firebase or file, not ${authRaw}`)
    auth = authRaw
  } else {
    token = env('BRIDGE_TOKEN') ?? ''
    if (!token) {
      process.stderr.write(
        '\n[bridge:fatal] BRIDGE_TOKEN is not set.\n' +
          '  Set it to a strong random string before launching the bridge, e.g.\n' +
          '    export BRIDGE_TOKEN="$(openssl rand -hex 32)"\n' +
          '  The bridge will not start without it.\n\n',
      )
      process.exit(1)
    }
  }

  const portRaw = args.port ?? env('BRIDGE_PORT') ?? env('PORT')
  const port = portRaw ? Number(portRaw) : 8787
  if (!Number.isInteger(port) || port <= 0 || port > 65535) fatal(`port is invalid: ${portRaw}`)
  const host = args.host?.trim() || env('BRIDGE_HOST') || (mode === 'hosted' ? '0.0.0.0' : '127.0.0.1')
  const accountsFile = args.accountsFile?.trim() || env('BRIDGE_ACCOUNTS_FILE')
  if (auth === 'file' && !accountsFile) fatal('--auth file needs --accounts-file or BRIDGE_ACCOUNTS_FILE')
  const upstream = loadUpstream()
  if (upstream && mode === 'hosted') fatal('a hosted bridge does not relay; --upstream is for local mode')

  // Turn logs hold whole hook payloads: a hosted bridge never writes them.
  const writeTurnLogs = mode === 'local' && (args.turnLogs || !args.managed)
  return {
    mode,
    auth,
    token,
    host,
    port,
    logFile: env('BRIDGE_LOG_FILE'),
    turnLogDir: writeTurnLogs ? path.join(args.dataDir ?? '.', 'logs') : undefined,
    behindProxy: args.behindProxy || flag('BRIDGE_BEHIND_PROXY'),
    accountsFile,
    upstream,
    limits: mode === 'hosted' ? HOSTED_LIMITS : LOCAL_LIMITS,
    managed: args.managed,
  }
}

/** Where a hosted bridge's accounts live, and who checks a sign-in. */
async function openAccounts(config: BridgeConfig): Promise<{ store?: Store; verifier?: UserVerifier }> {
  if (config.auth === 'file') {
    const store = new JsonFileStore(config.accountsFile)
    return { store, verifier: store }
  }
  if (config.auth === 'firebase') {
    // Loaded only here, so a local bridge never needs firebase-admin.
    const { connectFirebase } = await import('./firebase.js')
    return connectFirebase()
  }
  return {}
}

/**
 * Whether something already accepts connections on this port over loopback.
 * macOS lets a 127.0.0.1 listener bind over another process's 0.0.0.0 one
 * and then takes all local traffic from it, so a successful bind doesn't
 * prove the port was free.
 */
function loopbackPortAnswers(config: BridgeConfig): Promise<boolean> {
  const loopback =
    config.host === '127.0.0.1' || config.host === '0.0.0.0' || config.host === 'localhost' ? '127.0.0.1'
    : config.host === '::1' || config.host === '::' ? '::1'
    : undefined
  if (!loopback) return Promise.resolve(false)
  return new Promise((resolve) => {
    const socket = net.connect({ host: loopback, port: config.port, timeout: 500 })
    const answer = (answers: boolean): void => {
      socket.destroy()
      resolve(answers)
    }
    socket.once('connect', () => answer(true))
    socket.once('timeout', () => answer(false))
    socket.once('error', () => answer(false))
  })
}

function exitPortInUse(config: BridgeConfig): never {
  logger.error(`port ${config.port} on ${config.host} is already in use`)
  process.exit(EXIT_PORT_IN_USE)
}

function exit(reason: string): never {
  logger.info(`${reason}, exiting`)
  process.exit(0)
}

async function main(): Promise<void> {
  const config = loadConfig()
  configureLogger({ logFile: config.logFile })
  logger.info(`bridge-server v${VERSION} starting mode=${config.mode}${args.managed ? ' (managed)' : ''}`)
  if (dotenvPath) logger.info(`loaded env from ${dotenvPath}`)
  logger.info(
    `host=${config.host} port=${config.port} auth=${config.auth} log_file=${config.logFile ?? '(stderr only)'} ` +
      `turn_logs=${config.turnLogDir ?? '(off)'} behind_proxy=${config.behindProxy} ` +
      `dashboard=${dashboardAvailable() ? 'yes' : 'not built'}`,
  )

  if (await loopbackPortAnswers(config)) exitPortInUse(config)
  const { store, verifier } = await openAccounts(config)
  if (config.auth === 'firebase') {
    // Without it the dashboard can't offer a sign-in.
    try {
      const web = JSON.parse(process.env.FIREBASE_WEB_CONFIG ?? 'null') as { apiKey?: unknown } | null
      if (!web?.apiKey) throw new Error('missing')
    } catch {
      logger.warn('FIREBASE_WEB_CONFIG is missing or is not JSON: nobody can sign in to the dashboard')
    }
  }
  const auth = new Authenticator(config, store, verifier)
  const attachUpgrade = attachWebSocketServer(config, auth)
  const server = startHttpServer(config, auth, attachUpgrade)
  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') exitPortInUse(config)
    fatal(`can't listen on ${config.host}:${config.port}: ${err.message}`)
  })
  if (args.managed) {
    server.on('listening', () => {
      process.stdout.write(
        JSON.stringify({ event: 'listening', host: config.host, port: config.port, version: VERSION }) + '\n',
      )
    })
    // The parent holds the other end of stdin. However it goes away (quit,
    // crash, force quit) the pipe closes, and we follow so the port is freed.
    process.stdin.on('end', () => exit('stdin closed'))
    process.stdin.resume()
  }
  if (config.mode === 'local') {
    startRtdbMirror()
    startRelay(config)
  }

  process.on('SIGINT', () => exit('SIGINT received'))
  process.on('SIGTERM', () => exit('SIGTERM received'))
}

main().catch((err) => {
  fatal(String(err?.stack ?? err))
})
