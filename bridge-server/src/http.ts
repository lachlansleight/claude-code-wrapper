import { createServer, type IncomingMessage, type ServerResponse, type Server as HttpServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { resolveBus, touchDevice } from './access.js'
import {
  clientAddress,
  extractTokenFromHeaders,
  isTrustedLocalHook,
  LOCAL_PRINCIPAL,
  type Authenticator,
} from './auth.js'
import { dropBus, LOCAL_BUS_ID, peekBus, type Bus } from './buses.js'
import { firebaseWebConfig } from './env-json.js'
import { HttpError } from './http-error.js'
import { allow } from './limits.js'
import { logger } from './logger.js'
import { getParser, listAdapterNames, type ParsedEvent } from './adapters/index.js'
import type { AgentName } from './agent-event.js'
import { repairMojibakeDeep } from './mojibake.js'
import { completePairing, findPairing, normalizeCode, pollPairing, startPairing } from './pairing.js'
import { announceSessions, publishEvents, publishRawHook, sessionIdOf } from './publish.js'
import { handlePresetRoute, nudgeDevices } from './preset-routes.js'
import { handleRawRoute } from './raw-routes.js'
import { relayStatus } from './relay.js'
import { serveDashboard } from './static.js'
import { cleanName, hashKey, isDeviceKind, newDeviceKey } from './store.js'
import { enrichWithTranscriptText } from './transcript.js'
import { recordTurnHook, setTurnLogDir } from './turn-logs.js'
import { BUILTIN_PRESET_ID } from './presets/builtin.js'
import { VERSION, type BridgeConfig, type DevicePatch, type DeviceRecord, type Principal } from './types.js'
import {
  detachBus,
  disconnectDevice,
  isPlainStringRecord,
  listAccountClients,
  listClients,
  sanitizeMetaKeys,
  sendToClient,
} from './ws.js'

const startedAt = Date.now()

/**
 * Any origin may call the API. That is safe only because every credential is
 * sent in a header by the caller's own code; nothing here trusts a cookie, so
 * a page on another site has nothing to ride on.
 */
function corsHeaders(): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, X-Requested-With, X-Bridge-Token',
    'Access-Control-Expose-Headers': 'X-Preset-Id, X-Preset-Version',
    'Access-Control-Max-Age': '86400',
  }
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    ...corsHeaders(),
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  })
  res.end(payload)
}

async function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > maxBytes) throw new HttpError(413, 'payload_too_large')
    chunks.push(buf)
  }
  if (total === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'invalid_json')
  }
}

/** Bodies of everything but hook POSTs are small. */
const SMALL_BODY = 256_000

export function startHttpServer(
  config: BridgeConfig,
  auth: Authenticator,
  attachUpgrade: (httpServer: HttpServer) => void,
): HttpServer {
  setTurnLogDir(config.mode === 'local' ? config.turnLogDir : undefined)
  const server = createServer(async (req, res) => {
    try {
      await handle(req, res, config, auth)
    } catch (err) {
      if (err instanceof HttpError) {
        if (!res.headersSent) json(res, err.status, { error: err.code })
        return
      }
      logger.error(`http handler error: ${String(err)}`)
      if (!res.headersSent) json(res, 500, { error: 'internal_error' })
    }
  })

  attachUpgrade(server)

  server.listen(config.port, config.host, () => {
    logger.info(`http listening on http://${config.host}:${config.port}`)
  })

  return server
}

async function handle(
  req: IncomingMessage,
  res: ServerResponse,
  config: BridgeConfig,
  auth: Authenticator,
): Promise<void> {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
  const path = url.pathname
  const method = req.method ?? 'GET'
  const hosted = config.mode === 'hosted'
  const address = clientAddress(req, config.behindProxy)
  const body = (max = SMALL_BODY): Promise<unknown> => readJsonBody(req, max)

  if (method === 'OPTIONS') {
    res.writeHead(204, corsHeaders()).end()
    return
  }

  // --- No credentials needed -------------------------------------------------

  if (method === 'GET' && path === '/api/health') {
    json(res, 200, {
      ok: true,
      version: VERSION,
      mode: config.mode,
      uptime_seconds: Math.floor((Date.now() - startedAt) / 1000),
      agents: listAdapterNames(),
    })
    return
  }

  // What the dashboard needs to know before anyone has signed in.
  if (method === 'GET' && path === '/api/config') {
    json(res, 200, { version: VERSION, mode: config.mode, auth: config.auth, ...dashboardConfig(config) })
    return
  }

  const isApi = path.startsWith('/api/') || path.startsWith('/hooks/') || path.startsWith('/hooksRaw/') || path === '/ws'
  if ((method === 'GET' || method === 'HEAD') && !isApi) {
    if (serveDashboard(path, res, method === 'HEAD')) return
    json(res, 404, { error: 'not_found' })
    return
  }

  // A device asking to be paired, and asking whether it has been.
  if (method === 'POST' && path === '/api/pair/start') {
    if (!hosted) throw new HttpError(404, 'not_available_in_local_mode')
    if (!allow(`pair:${address}`, 0.1, 10)) throw new HttpError(429, 'rate_limited')
    const b = (await body()) as { kind?: unknown; model?: unknown; name?: unknown }
    const started = startPairing({
      kind: isDeviceKind(b.kind) ? b.kind : 'robot',
      model: typeof b.model === 'string' ? b.model.slice(0, 60) : undefined,
      name: typeof b.name === 'string' ? cleanName(b.name, '') || undefined : undefined,
    })
    if (!started) throw new HttpError(503, 'too_many_pairings')
    json(res, 200, started)
    return
  }

  if (method === 'POST' && path === '/api/pair/poll') {
    if (!hosted) throw new HttpError(404, 'not_available_in_local_mode')
    if (!allow(`poll:${address}`, 2, 20)) throw new HttpError(429, 'rate_limited')
    const b = (await body()) as { pairing_id?: unknown }
    const result = pollPairing(b.pairing_id)
    if (result === 'unknown') json(res, 410, { status: 'expired' })
    else if (result === 'pending') json(res, 202, { status: 'pending' })
    else json(res, 200, { status: 'claimed', ...result })
    return
  }

  // --- Everything else needs a credential ------------------------------------

  let principal = await auth.authenticate(extractTokenFromHeaders(req))
  // Local mode only: hook POSTs from this machine need no token.
  if (!principal && !hosted && method === 'POST' && path.startsWith('/hooks/') && isTrustedLocalHook(req)) {
    principal = LOCAL_PRINCIPAL
  }
  if (!principal) {
    if (hosted && !allow(`authfail:${address}`, 0.5, 20)) throw new HttpError(429, 'rate_limited')
    json(res, 401, { error: 'unauthorized' })
    return
  }
  const who: Principal = principal

  /** The bus this request names; an error if it names none or one that isn't there. */
  const requireBus = async (): Promise<Bus> => {
    const id = url.searchParams.get('bus')
    if (hosted && !id) throw new HttpError(400, 'bus_required')
    const bus = await resolveBus(auth, who, id)
    if (!bus) throw new HttpError(404, 'bus_not_found')
    return bus
  }
  /** Only a signed-in person (or, locally, the token's holder) may manage. */
  const requireManage = (): void => {
    if (!who.manage) throw new HttpError(403, 'sign_in_required')
  }
  /** Buses and devices only exist as records on a hosted bridge. */
  const requireStore = () => {
    if (!auth.store) throw new HttpError(400, 'not_available_in_local_mode')
    return auth.store
  }

  if (method === 'GET' && path === '/api/me') {
    const device =
      who.device_id && auth.store ? await auth.store.getDevice(who.account, who.device_id) : null
    json(res, 200, {
      mode: config.mode,
      account: who.account,
      kind: who.kind,
      manage: who.manage,
      ...(who.device_id ? { device_id: who.device_id } : {}),
      ...(device ? { device } : {}),
    })
    return
  }

  // --- Publishing ------------------------------------------------------------

  // /hooks/:agent — an agent's native hook, to be parsed here.
  if (method === 'POST' && path.startsWith('/hooks/')) {
    if (hosted && !allow(`pub:${who.account}`, 200, 400)) throw new HttpError(429, 'rate_limited')
    const bus = await requireBus()
    const agent = decodeURIComponent(path.slice('/hooks/'.length))
    const hook = repairMojibakeDeep(await body(config.limits.maxHookBytes)) as Record<string, unknown>
    // Two shapes: the forwarder scripts wrap the hook as { hook_type, payload };
    // Claude Code's HTTP hooks (the sultana plugin) send the raw hook JSON,
    // which names itself in hook_event_name.
    let hookType: string
    let payload: unknown
    if (typeof hook.hook_type === 'string' && hook.hook_type.length > 0) {
      hookType = hook.hook_type
      payload = hook.payload
    } else if (typeof hook.hook_event_name === 'string' && hook.hook_event_name.length > 0) {
      hookType = hook.hook_event_name
      payload = hook
    } else {
      json(res, 400, { error: 'hook_type_required' })
      return
    }
    // Reading the transcript means opening a path named in the request, which
    // only a local bridge, on the agent's own machine, may do.
    if (!hosted && agent === 'claude') payload = enrichWithTranscriptText(hookType, payload)
    const parser = getParser(agent)
    const parsed: ParsedEvent[] = parser?.parse({ hook_type: hookType, payload, scope: bus.key }) ?? []
    const session_id = sessionIdOf(payload)

    if (!hosted) recordTurnHook(agent, hookType, payload ?? null, parsed)
    touchDevice(auth, who, bus.id)
    publishEvents(bus, (parser?.name ?? agent) as AgentName, parsed, { session_id, device_id: who.device_id })

    // Keep the session alive even when the hook parsed to nothing.
    if (session_id) {
      const isEnd = /session[._]?end/i.test(hookType) || /session\.deleted/i.test(hookType)
      const changed = isEnd ? bus.state.endSession(session_id) : bus.state.trackSession(session_id)
      if (changed) announceSessions(bus)
    }

    // A local bridge offers every raw payload to whoever subscribed for them.
    // A hosted one passes a payload on only when the sender asked it to.
    if (!hosted || url.searchParams.get('raw') === '1') {
      publishRawHook(
        bus,
        { agent, hook_type: hookType, session_id, payload: payload ?? null, device_id: who.device_id },
        config.limits.maxRawBytes,
      )
    }
    res.writeHead(204, corsHeaders()).end()
    return
  }

  // /hooksRaw/:agent — events that are already in the shared vocabulary.
  if (method === 'POST' && path.startsWith('/hooksRaw/')) {
    if (hosted && !allow(`pub:${who.account}`, 200, 400)) throw new HttpError(429, 'rate_limited')
    const bus = await requireBus()
    const agent = decodeURIComponent(path.slice('/hooksRaw/'.length))
    const parsed = repairMojibakeDeep(await body(config.limits.maxHookBytes)) as { events?: ParsedEvent[] }
    touchDevice(auth, who, bus.id)
    publishEvents(bus, agent as AgentName, Array.isArray(parsed.events) ? parsed.events : [], {
      placeholder_session_id: 'debug',
      device_id: who.device_id,
    })
    res.writeHead(204, corsHeaders()).end()
    return
  }

  // --- Reading a bus ---------------------------------------------------------

  if (method === 'POST' && path === '/api/messages') {
    const bus = await requireBus()
    const b = (await body()) as { content?: unknown; chat_id?: unknown; meta?: unknown }
    if (typeof b.content !== 'string' || b.content.length === 0) {
      json(res, 400, { error: 'content_required' })
      return
    }
    const chat_id = typeof b.chat_id === 'string' && b.chat_id ? b.chat_id : `chat_${randomUUID()}`
    const meta = isPlainStringRecord(b.meta) ? sanitizeMetaKeys(b.meta) : undefined
    const client_id = `http_${randomUUID()}`
    bus.state.appendMessage(chat_id, { direction: 'inbound', content: b.content, ts: Date.now(), client_id })
    bus.emitter.emit('inbound_message', { content: b.content, chat_id, client_id, meta })
    json(res, 200, { chat_id, status: 'forwarded' })
    return
  }

  if (method === 'GET' && path.startsWith('/api/messages/')) {
    const bus = await requireBus()
    const chat_id = decodeURIComponent(path.slice('/api/messages/'.length))
    json(res, 200, { chat_id, messages: bus.state.getChat(chat_id) ?? [] })
    return
  }

  if (method === 'GET' && path === '/api/state') {
    const bus = await requireBus()
    json(res, 200, {
      chats: bus.state.listChats(),
      pending_permissions: bus.state.listPendingPermissions(),
      uptime_seconds: Math.floor((Date.now() - startedAt) / 1000),
    })
    return
  }

  if (method === 'GET' && path === '/api/permissions') {
    json(res, 200, (await requireBus()).state.listPendingPermissions())
    return
  }

  if (method === 'GET' && path === '/api/sessions') {
    json(res, 200, { session_ids: (await requireBus()).state.listActiveSessions() })
    return
  }

  // Connections on one bus, or, on a hosted bridge with no bus named, every
  // connection of the account (including those following no bus).
  if (method === 'GET' && path === '/api/clients') {
    if (hosted && !url.searchParams.get('bus')) {
      json(res, 200, { clients: listAccountClients(who.account) })
      return
    }
    json(res, 200, { clients: listClients(await requireBus()) })
    return
  }

  if (method === 'POST' && path.startsWith('/api/permissions/')) {
    const bus = await requireBus()
    const request_id = decodeURIComponent(path.slice('/api/permissions/'.length))
    const b = (await body()) as { behavior?: unknown }
    if (b.behavior !== 'allow' && b.behavior !== 'deny') {
      json(res, 400, { error: 'behavior_must_be_allow_or_deny' })
      return
    }
    // Verdicts can't reach the agent CLI from here — they only resolve our
    // local pending entry and notify WS clients. Surface this via
    // `applied: false` whenever we've stopped tracking the request.
    const wasPending = bus.state.getPendingPermission(request_id) !== undefined
    if (wasPending) {
      bus.state.resolvePendingPermission(request_id)
      bus.emitter.emit('permission_resolved', { request_id, behavior: b.behavior, by: 'remote' })
    }
    bus.emitter.emit('permission_verdict', { request_id, behavior: b.behavior, client_id: 'http' })
    json(res, 200, {
      request_id,
      behavior: b.behavior,
      applied: wasPending,
      note: 'verdict broadcast only; agent CLI still owns the prompt',
    })
    return
  }

  // --- Commands --------------------------------------------------------------

  if (path.startsWith('/api/raw/')) {
    // The catalog describes the routes; only the commands need a bus.
    const bus = path === '/api/raw/capabilities' ? null : await requireBus()
    const handled = await handleRawRoute({
      method,
      path,
      body: () => body(),
      emit: (payload) => {
        if (!bus) return
        logger.info(`raw_ws_broadcast bus=${bus.id} type=${typeof payload.type === 'string' ? payload.type : '(none)'}`)
        bus.emitter.emit('raw_client_broadcast', payload)
      },
      reply: (status, payload) => json(res, status, payload),
    })
    if (handled) return
  }

  // One message to one connected client, by client ID or device ID.
  const sendMatch = /^\/api\/clients\/([^/]+)\/send$/.exec(path)
  if (method === 'POST' && sendMatch) {
    const message = await body()
    if (
      typeof message !== 'object' ||
      message === null ||
      Array.isArray(message) ||
      typeof (message as { type?: unknown }).type !== 'string'
    ) {
      json(res, 400, { error: 'body_must_be_an_object_with_a_type' })
      return
    }
    const delivered = sendToClient(who.account, decodeURIComponent(sendMatch[1]!), message as Record<string, unknown>)
    if (delivered === 0) json(res, 409, { error: 'offline' })
    else json(res, 200, { ok: true, delivered })
    return
  }

  // --- Buses -----------------------------------------------------------------

  if (method === 'GET' && path === '/api/buses') {
    if (!auth.store) {
      json(res, 200, { buses: [{ id: LOCAL_BUS_ID, name: 'This bridge', created_at: startedAt }] })
      return
    }
    // A person's first visit makes their account, with a bus to start on.
    if (who.kind === 'user' && (await auth.store.ensureAccount(who.account))) {
      await auth.store.createBus(who.account, 'Main')
    }
    json(res, 200, { buses: await auth.store.listBuses(who.account) })
    return
  }

  if (method === 'POST' && path === '/api/buses') {
    const store = requireStore()
    requireManage()
    await store.ensureAccount(who.account)
    if ((await store.listBuses(who.account)).length >= config.limits.maxBuses) {
      throw new HttpError(409, 'too_many_buses')
    }
    const b = (await body()) as { name?: unknown }
    json(res, 200, { bus: await store.createBus(who.account, cleanName(b.name, 'Untitled bus')) })
    return
  }

  const busMatch = /^\/api\/buses\/([^/]+)$/.exec(path)
  if (busMatch && (method === 'PATCH' || method === 'DELETE')) {
    const store = requireStore()
    requireManage()
    const id = decodeURIComponent(busMatch[1]!)
    if (method === 'PATCH') {
      const b = (await body()) as { name?: unknown }
      const bus = await store.renameBus(who.account, id, cleanName(b.name, 'Untitled bus'))
      if (!bus) throw new HttpError(404, 'bus_not_found')
      json(res, 200, { bus })
      return
    }
    if (!(await store.deleteBus(who.account, id))) throw new HttpError(404, 'bus_not_found')
    const live = peekBus(who.account, id)
    if (live) {
      detachBus(live)
      dropBus(who.account, id)
    }
    json(res, 200, { ok: true })
    return
  }

  // --- Devices ---------------------------------------------------------------

  if (method === 'GET' && path === '/api/devices') {
    const store = requireStore()
    requireManage()
    const online = listAccountClients(who.account)
    const devices = (await store.listDevices(who.account)).map((device: DeviceRecord) => {
      // A device may hold more than one connection; the newest speaks for it.
      const conns = online.filter((c) => c.device_id === device.id).sort((a, b) => b.connected_at - a.connected_at)
      const withState = conns.find((c) => c.state)
      return {
        ...device,
        online: conns.length > 0,
        bus: conns.find((c) => c.bus)?.bus ?? null,
        ...(conns[0] ? { client_id: conns[0].client_id, address: conns[0].address } : {}),
        ...(withState ? { state: withState.state } : {}),
      }
    })
    json(res, 200, { devices })
    return
  }

  // A device for something that can be handed its key: another machine's
  // agent, or a tool. The key is shown this once and never again.
  if (method === 'POST' && path === '/api/devices') {
    const store = requireStore()
    requireManage()
    await store.ensureAccount(who.account)
    if ((await store.listDevices(who.account)).length >= config.limits.maxDevices) {
      throw new HttpError(409, 'too_many_devices')
    }
    const b = (await body()) as { name?: unknown; kind?: unknown; model?: unknown }
    const key = newDeviceKey()
    const device = await store.createDevice(
      who.account,
      {
        name: cleanName(b.name, 'Unnamed device'),
        kind: isDeviceKind(b.kind) ? b.kind : 'agent',
        model: typeof b.model === 'string' ? b.model.slice(0, 60) : undefined,
      },
      hashKey(key),
    )
    json(res, 200, { device, key })
    return
  }

  const deviceMatch = /^\/api\/devices\/([^/]+)$/.exec(path)
  if (deviceMatch && (method === 'PATCH' || method === 'DELETE')) {
    const store = requireStore()
    requireManage()
    const id = decodeURIComponent(deviceMatch[1]!)
    if (method === 'PATCH') {
      const b = (await body()) as { name?: unknown; preset?: unknown }
      // `preset` alone changes which face preset the device is given; a body
      // without it is a rename, as it always was.
      const patch: DevicePatch = {}
      if (b.name !== undefined || b.preset === undefined) patch.name = cleanName(b.name, 'Unnamed device')
      if (b.preset !== undefined) {
        // Whatever it refused was the preset it had; this is another.
        patch.preset_error = null
        if (b.preset === null || b.preset === BUILTIN_PRESET_ID) {
          patch.preset = null
        } else if (typeof b.preset === 'string' && (await store.getPreset(who.account, b.preset))) {
          patch.preset = b.preset
        } else {
          throw new HttpError(404, 'preset_not_found')
        }
      }
      const device = await store.updateDevice(who.account, id, patch)
      if (!device) throw new HttpError(404, 'device_not_found')
      // The device asks again what it should be running.
      if (b.preset !== undefined) nudgeDevices(who.account, [id])
      json(res, 200, { device })
      return
    }
    // Revoke: the key stops working now, and anything it has open is closed.
    if (!(await store.deleteDevice(who.account, id))) throw new HttpError(404, 'device_not_found')
    auth.forgetDevice(who.account, id)
    disconnectDevice(who.account, id)
    json(res, 200, { ok: true })
    return
  }

  // The person's half of pairing: the code a device is showing becomes a
  // device on their account.
  if (method === 'POST' && path === '/api/pair/claim') {
    const store = requireStore()
    requireManage()
    if (!allow(`claim:${who.account}`, 0.2, 10)) throw new HttpError(429, 'rate_limited')
    const b = (await body()) as { user_code?: unknown; name?: unknown; bus?: unknown }
    const code = normalizeCode(b.user_code)
    const waiting = findPairing(code)
    if (!waiting) throw new HttpError(404, 'code_not_found')
    await store.ensureAccount(who.account)
    if ((await store.listDevices(who.account)).length >= config.limits.maxDevices) {
      throw new HttpError(409, 'too_many_devices')
    }
    const busId = typeof b.bus === 'string' && b.bus ? b.bus : null
    if (busId && !(await store.getBus(who.account, busId))) throw new HttpError(404, 'bus_not_found')
    const key = newDeviceKey()
    const fallback = waiting.name ?? (waiting.kind === 'robot' ? 'Robot' : 'Device')
    const device = await store.createDevice(
      who.account,
      { name: cleanName(b.name, fallback), kind: waiting.kind, model: waiting.model },
      hashKey(key),
    )
    if (!completePairing(code, { device_id: device.id, key, bus: busId, name: device.name })) {
      await store.deleteDevice(who.account, device.id)
      throw new HttpError(404, 'code_not_found')
    }
    json(res, 200, { device, bus: busId })
    return
  }

  // What is waiting behind a code, so the dashboard can say what it is about
  // to add before the person confirms.
  if (method === 'GET' && path === '/api/pair/lookup') {
    requireStore()
    requireManage()
    if (!allow(`claim:${who.account}`, 0.2, 10)) throw new HttpError(429, 'rate_limited')
    const waiting = findPairing(normalizeCode(url.searchParams.get('code')))
    if (!waiting) throw new HttpError(404, 'code_not_found')
    json(res, 200, waiting)
    return
  }

  if (method === 'POST' && path === '/api/ws-ticket') {
    json(res, 200, auth.issueTicket(who))
    return
  }

  // Face presets, and a device asking which it should run. Hosted only: a
  // local bridge keeps none, and its devices run the built-in.
  if (path === '/api/presets' || path.startsWith('/api/presets/') || path.startsWith('/api/device/preset/')) {
    if (!hosted || !auth.store) throw new HttpError(404, 'not_available_in_local_mode')
    const handled = await handlePresetRoute({
      method,
      path,
      url,
      who,
      store: auth.store,
      limits: config.limits,
      body,
      json: (status, payload) => json(res, status, payload),
      bytes: (status, payload, headers) => {
        res.writeHead(status, {
          ...corsHeaders(),
          'Content-Type': 'application/octet-stream',
          'Content-Length': payload.length,
          'Cache-Control': 'no-store',
          ...headers,
        })
        res.end(payload)
      },
    })
    if (handled) return
  }

  // Where this bridge's relay stands, for the app that runs it.
  if (method === 'GET' && path === '/api/relay') {
    json(res, 200, relayStatus())
    return
  }

  json(res, 404, { error: 'not_found' })
}

/** What /api/config adds for the dashboard, by how people sign in. */
function dashboardConfig(config: BridgeConfig): Record<string, unknown> {
  if (config.auth !== 'firebase') return {}
  const web = firebaseWebConfig()
  return web ? { firebase: web } : {}
}
