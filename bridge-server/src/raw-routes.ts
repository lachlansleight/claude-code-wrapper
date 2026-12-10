// /api/raw/*: HTTP endpoints that broadcast a command to every WebSocket
// client on a bus (robots, the Mac app). Shapes match the firmware's
// EventRouter::dispatchRawCommand and BridgeControl::dispatch.

export interface RawRouteContext {
  method: string
  path: string
  /** The request body as JSON. */
  body: () => Promise<unknown>
  /** Send a command to every client on the bus. */
  emit: (payload: Record<string, unknown>) => void
  reply: (status: number, body: unknown) => void
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : Number.NaN
}

/** The first of the candidates that is a finite number, else NaN. */
function firstNum(...candidates: unknown[]): number {
  for (const c of candidates) {
    const n = num(c)
    if (Number.isFinite(n)) return n
  }
  return Number.NaN
}

/** A speaker volume as the robot takes it: a whole number 0..100, or null if it isn't one. */
export function soundVolume(v: unknown): number | null {
  const n = num(v)
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : null
}

function driverId(v: unknown): number {
  const n = num(v)
  return Number.isFinite(n) ? Math.max(0, Math.min(255, Math.floor(n))) : Number.NaN
}

/** Static catalog for GET /api/raw/capabilities. */
function capabilities(): Record<string, unknown> {
  return {
    description:
      'HTTP endpoints below broadcast JSON to every WebSocket client on the bus (e.g. a robot). Shapes match the firmware EventRouter::dispatchRawCommand + BridgeControl::dispatch.',
    broadcast: {
      method: 'POST',
      path: '/api/raw/broadcast',
      body: 'Any JSON object (not an array). Sent verbatim to WS clients.',
    },
    endpoints: [
      {
        path: '/api/raw/verb/start',
        body: { verb: 'thinking' },
        note: 'verb: none | thinking | reading | writing | executing | straining | sleeping | waking | attracting_attention | celebrating',
      },
      { path: '/api/raw/verb/clear', body: {} },
      { path: '/api/raw/verb/overlay', body: { verb: 'waking', duration_ms: 1000, after_verb: 'thinking' } },
      {
        path: '/api/raw/emotion.command',
        body: { action: 'modifyValence', params: { delta_v: 0.15 } },
        note: 'action is dispatched like WS emotion.command; params object optional.',
      },
      { path: '/api/raw/emotion/modify-valence', body: { delta_v: 0.1 } },
      { path: '/api/raw/emotion/modify-arousal', body: { delta_a: 0.1 } },
      { path: '/api/raw/emotion/set-valence', body: { v: 0.0 } },
      { path: '/api/raw/emotion/set-arousal', body: { a: 0.0 } },
      { path: '/api/raw/emotion/set-both', body: { v: 0.0, a: 0.0 } },
      { path: '/api/raw/emotion/held-target', body: { driver_id: 1, target_v: -0.6 } },
      { path: '/api/raw/emotion/release-held', body: { driver_id: 1 } },
      {
        path: '/api/raw/config/display-mode',
        body: { display_mode: 'face' },
        note: 'display_mode: face | text | debug',
      },
      {
        path: '/api/raw/config/motors-disabled',
        body: { motors_disabled: true },
        note: 'true = arm held centred (movement off); false = re-enable. Persisted on the device.',
      },
      {
        path: '/api/raw/config/sound',
        body: { sound_volume: 50, sound_muted: false },
        note: 'Speaker volume (0..100) and mute; either field or both. Persisted on the device. A robot with no speaker ignores it.',
      },
      { path: '/api/raw/config/set-color', body: { color: 0, r: 0, g: 0, b: 0 }, note: 'color = NamedColor index on device' },
      { path: '/api/raw/servo/hold', body: { angle: 0, duration_ms: 3000 } },
    ],
    examples_verbatim: [
      { title: 'emotion.command setValence', payload: { type: 'emotion.command', action: 'setValence', params: { v: 0.4 } } },
      { title: 'startVerb (flat)', payload: { type: 'startVerb', verb: 'reading' } },
      { title: 'config_change', payload: { type: 'config_change', display_mode: 'text' } },
    ],
  }
}

/** Handles the request if it is a /api/raw/ route. True if it was. */
export async function handleRawRoute(ctx: RawRouteContext): Promise<boolean> {
  const { method, path, emit, reply } = ctx
  if (!path.startsWith('/api/raw/')) return false

  if (method === 'GET' && path === '/api/raw/capabilities') {
    reply(200, capabilities())
    return true
  }
  if (method !== 'POST') return false

  const ok = (): true => {
    reply(200, { ok: true })
    return true
  }
  const bad = (error: string): true => {
    reply(400, { error })
    return true
  }
  const body = (await ctx.body()) as Record<string, unknown>

  switch (path) {
    case '/api/raw/broadcast':
      if (!isPlainObject(body)) return bad('body_must_be_a_json_object')
      emit(body)
      return ok()

    case '/api/raw/verb/start':
      if (typeof body.verb !== 'string' || !body.verb.trim()) return bad('verb_required_string')
      emit({ type: 'startVerb', verb: body.verb.trim() })
      return ok()

    case '/api/raw/verb/clear':
      emit({ type: 'clearVerb' })
      return ok()

    case '/api/raw/verb/overlay': {
      if (typeof body.verb !== 'string' || !body.verb.trim()) return bad('verb_required_string')
      const duration = num(body.duration_ms)
      const payload: Record<string, unknown> = { type: 'setOverlay', verb: body.verb.trim() }
      if (Number.isFinite(duration) && duration > 0) payload.duration_ms = Math.min(120_000, Math.floor(duration))
      if (typeof body.after_verb === 'string' && body.after_verb.trim()) payload.after_verb = body.after_verb.trim()
      emit(payload)
      return ok()
    }

    case '/api/raw/emotion.command': {
      if (typeof body.action !== 'string' || !body.action.trim()) return bad('action_required_string')
      const out: Record<string, unknown> = { type: 'emotion.command', action: body.action.trim() }
      if (body.params !== undefined) {
        if (!isPlainObject(body.params)) return bad('params_must_be_object')
        out.params = body.params
      }
      emit(out)
      return ok()
    }

    case '/api/raw/emotion/modify-valence': {
      const delta = firstNum(body.delta_v, body.delta)
      if (!Number.isFinite(delta)) return bad('delta_v_or_delta_required_number')
      emit({ type: 'emotion.command', action: 'modifyValence', params: { delta_v: delta } })
      return ok()
    }

    case '/api/raw/emotion/modify-arousal': {
      const delta = firstNum(body.delta_a, body.delta)
      if (!Number.isFinite(delta)) return bad('delta_a_or_delta_required_number')
      emit({ type: 'emotion.command', action: 'modifyArousal', params: { delta_a: delta } })
      return ok()
    }

    case '/api/raw/emotion/set-valence': {
      const v = firstNum(body.v, body.value)
      if (!Number.isFinite(v)) return bad('v_or_value_required_number')
      emit({ type: 'emotion.command', action: 'setValence', params: { v } })
      return ok()
    }

    case '/api/raw/emotion/set-arousal': {
      const a = firstNum(body.a, body.value)
      if (!Number.isFinite(a)) return bad('a_or_value_required_number')
      emit({ type: 'emotion.command', action: 'setArousal', params: { a } })
      return ok()
    }

    case '/api/raw/emotion/set-both': {
      const a = num(body.a)
      const v = num(body.v)
      if (!Number.isFinite(a)) return bad('a_or_value_required_number')
      if (!Number.isFinite(v)) return bad('v_or_value_required_number')
      emit({ type: 'emotion.command', action: 'setArousal', params: { a } })
      emit({ type: 'emotion.command', action: 'setValence', params: { v } })
      return ok()
    }

    case '/api/raw/emotion/held-target': {
      const driver_id = driverId(body.driver_id)
      const target_v = num(body.target_v)
      if (!Number.isFinite(driver_id) || !Number.isFinite(target_v)) {
        return bad('driver_id_and_target_v_required_numbers')
      }
      emit({ type: 'emotion.command', action: 'setHeldValenceTarget', params: { driver_id, target_v } })
      return ok()
    }

    case '/api/raw/emotion/release-held': {
      const driver_id = driverId(body.driver_id)
      if (!Number.isFinite(driver_id)) return bad('driver_id_required_number')
      emit({ type: 'emotion.command', action: 'releaseHeldValenceTarget', params: { driver_id } })
      return ok()
    }

    case '/api/raw/config/display-mode':
      if (body.display_mode !== 'face' && body.display_mode !== 'text' && body.display_mode !== 'debug') {
        return bad('display_mode_must_be_face_text_or_debug')
      }
      emit({ type: 'config_change', display_mode: body.display_mode })
      return ok()

    case '/api/raw/config/motors-disabled':
      if (typeof body.motors_disabled !== 'boolean') return bad('motors_disabled_must_be_boolean')
      emit({ type: 'config_change', motors_disabled: body.motors_disabled })
      return ok()

    case '/api/raw/config/sound': {
      const hasVolume = body.sound_volume !== undefined
      const hasMuted = body.sound_muted !== undefined
      const volume = soundVolume(body.sound_volume)
      if (!hasVolume && !hasMuted) return bad('sound_volume_or_sound_muted_required')
      if (hasVolume && volume === null) return bad('sound_volume_must_be_0_to_100')
      if (hasMuted && typeof body.sound_muted !== 'boolean') return bad('sound_muted_must_be_boolean')
      emit({
        type: 'config_change',
        ...(volume !== null ? { sound_volume: volume } : {}),
        ...(hasMuted ? { sound_muted: body.sound_muted } : {}),
      })
      return ok()
    }

    case '/api/raw/config/set-color': {
      const color = Number.isFinite(num(body.color)) ? Math.floor(num(body.color)) : Number.NaN
      const clampByte = (x: unknown): number => {
        const n = num(x)
        return Number.isFinite(n) ? Math.max(0, Math.min(255, Math.round(n))) : Number.NaN
      }
      const r = clampByte(body.r)
      const g = clampByte(body.g)
      const b = clampByte(body.b)
      if (!Number.isFinite(color) || color < 0 || !Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
        return bad('color_r_g_b_required')
      }
      emit({ type: 'setColor', color, r, g, b })
      return ok()
    }

    case '/api/raw/servo/hold': {
      const angle = num(body.angle)
      const duration = num(body.duration_ms)
      const duration_ms = Number.isFinite(duration) && duration > 0 ? Math.min(60_000, Math.floor(duration)) : 1000
      if (!Number.isFinite(angle) || angle < -90 || angle > 90) return bad('angle_required_number_-90_to_90')
      emit({ type: 'set_servo_position', angle, duration_ms })
      return ok()
    }
  }
  return false
}
