import fs from 'node:fs'
import path from 'node:path'
import { logger } from './logger.js'
import type { ParsedEvent } from './adapters/index.js'

// Per-turn hook logs, for making replay fixtures. Local mode only: they hold
// whole hook payloads.

/** Where turn logs go; undefined means don't write them. Set by startHttpServer. */
let turnLogDir: string | undefined

export function setTurnLogDir(dir: string | undefined): void {
  turnLogDir = dir
}

interface TurnLog {
  path: string
  startedAt: number
  startStamp: string
  agentSlug: string
  eventCount: number
}

const activeTurnLogs = new Map<string, TurnLog>()

function safeAgentSlug(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, '_') || 'agent'
}

function startStamp(d: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}`
}

function turnLogPath(log: Pick<TurnLog, 'agentSlug' | 'startStamp' | 'eventCount'>, durationSeconds?: number): string {
  const suffix =
    durationSeconds === undefined
      ? ''
      : `_${log.eventCount}i-${durationSeconds}s`
  return path.join(turnLogDir!, log.agentSlug, `${log.agentSlug}_${log.startStamp}${suffix}.log`)
}

function openTurnLog(agent: string): TurnLog {
  const startedAt = Date.now()
  const log: TurnLog = {
    path: '',
    startedAt,
    startStamp: startStamp(new Date(startedAt)),
    agentSlug: safeAgentSlug(agent),
    eventCount: 0,
  }
  const filePath = turnLogPath(log)
  log.path = filePath
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, '')
  logger.info(`turn log opened agent=${agent} path=${filePath}`)
  return log
}

export function recordTurnHook(agent: string, hook_type: string, payload: unknown, parsed: ParsedEvent[]): void {
  if (!turnLogDir) return
  const hasTurnStart = parsed.some((p) => p.event && (p.event as { kind?: string }).kind === 'turn.started')

  // Rotate to a fresh file on every turn.started so each turn is its own
  // self-contained log for replay. Anything fired outside a turn (SessionStart,
  // PreCompact, file watchers, etc.) is appended to whatever log is currently
  // open — or to a freshly opened one if this is the first hook ever seen.
  if (hasTurnStart || !activeTurnLogs.has(agent)) {
    activeTurnLogs.set(agent, openTurnLog(agent))
  }

  const log = activeTurnLogs.get(agent)!
  const ts = Date.now()
  const entry = {
    ts,
    delta_ms: ts - log.startedAt,
    agent,
    hook_type,
    payload,
    parsed,
  }
  try {
    fs.appendFileSync(log.path, JSON.stringify(entry) + '\n')
    log.eventCount += 1
    const durationSeconds = Math.round((ts - log.startedAt) / 1000)
    const nextPath = turnLogPath(log, durationSeconds)
    if (nextPath !== log.path) {
      fs.renameSync(log.path, nextPath)
      log.path = nextPath
    }
  } catch (err) {
    logger.warn(`turn log append failed path=${log.path} err=${String(err)}`)
  }
}
