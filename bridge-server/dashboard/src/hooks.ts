import { useCallback, useEffect, useRef, useState } from 'react'
import { openFeed, type FeedStatus } from './api'

// --- Routing: plain paths, kept in the browser's history ---------------------

function current(): string {
  return location.pathname + location.search
}

const listeners = new Set<() => void>()

/**
 * A page with something to lose can ask to be consulted before the site
 * moves on: the guard is given where to, and says whether to go. (It is not
 * asked about the browser's own Back, which has already happened.)
 */
let leaveGuard: ((to: string) => boolean) | null = null

export function setLeaveGuard(guard: ((to: string) => boolean) | null): void {
  leaveGuard = guard
}

export function navigate(to: string): void {
  if (to !== current()) {
    if (leaveGuard && !leaveGuard(to)) return
    history.pushState(null, '', to)
  }
  for (const fn of listeners) fn()
}

export function useLocation(): { path: string; query: URLSearchParams } {
  const [, bump] = useState(0)
  useEffect(() => {
    const fn = (): void => bump((n) => n + 1)
    listeners.add(fn)
    window.addEventListener('popstate', fn)
    return () => {
      listeners.delete(fn)
      window.removeEventListener('popstate', fn)
    }
  }, [])
  return { path: location.pathname, query: new URLSearchParams(location.search) }
}

// --- Data that is asked for again every few seconds -------------------------

export interface Polled<T> {
  data: T | undefined
  error: unknown
  /** Ask again now, for after a change. */
  refresh: () => Promise<void>
}

export function usePoll<T>(load: () => Promise<T>, intervalMs: number, deps: unknown[]): Polled<T> {
  const [data, setData] = useState<T>()
  const [error, setError] = useState<unknown>(null)
  const loader = useRef(load)
  loader.current = load

  const refresh = useCallback(async () => {
    try {
      setData(await loader.current())
      setError(null)
    } catch (err) {
      setError(err)
    }
  }, [])

  useEffect(() => {
    let alive = true
    const tick = async (): Promise<void> => {
      // A tab nobody is looking at doesn't need fresh data.
      if (alive && document.visibilityState === 'visible') await refresh()
    }
    setData(undefined)
    void refresh()
    const timer = window.setInterval(() => void tick(), intervalMs)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return { data, error, refresh }
}

// --- A bus's live feed ----------------------------------------------------

export interface FeedEntry {
  id: number
  at: number
  message: Record<string, unknown>
}

const FEED_LENGTH = 200
let nextEntry = 1

export function useFeed(bus: string | null): { entries: FeedEntry[]; status: FeedStatus; sessions: string[] } {
  const [entries, setEntries] = useState<FeedEntry[]>([])
  const [status, setStatus] = useState<FeedStatus>('connecting')
  const [sessions, setSessions] = useState<string[]>([])

  useEffect(() => {
    setEntries([])
    setSessions([])
    if (!bus) return
    return openFeed(
      bus,
      (message) => {
        const type = message.type
        if (type === 'active_sessions' && Array.isArray(message.session_ids)) {
          setSessions(message.session_ids as string[])
          return
        }
        // Housekeeping frames aren't news, and the two legacy permission
        // frames only repeat the agent events beside them.
        if (type === 'hello' || type === 'pong' || type === 'subscribed') return
        if (type === 'permission_request' || type === 'permission_resolved') return
        setEntries((old) => [{ id: nextEntry++, at: Date.now(), message }, ...old].slice(0, FEED_LENGTH))
      },
      setStatus,
    )
  }, [bus])

  return { entries, status, sessions }
}

/** A value that flips back after a moment, for "Copied". */
export function useFlash(ms = 1500): [boolean, () => void] {
  const [on, setOn] = useState(false)
  const timer = useRef<number>()
  const flash = useCallback(() => {
    setOn(true)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setOn(false), ms)
  }, [ms])
  useEffect(() => () => window.clearTimeout(timer.current), [])
  return [on, flash]
}
