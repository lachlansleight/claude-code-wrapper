// OpenCode → Sultana bridge plugin.
//
// Drop this file at one of:
//   ~/.config/opencode/plugins/sultana-bridge.js   (global, recommended)
//   <project>/.opencode/plugins/sultana-bridge.js  (project-local)
//
// OpenCode auto-loads .js / .ts files from those paths at startup.
//
// Env vars (read at plugin init):
//   BRIDGE_URL    default http://127.0.0.1:8787
//   BRIDGE_TOKEN  only for a bridge on another machine; one on this machine
//                 (such as the Sultana app's) takes local hooks without it
//   BRIDGE_BUS    the bus to publish to, on a hosted bridge
//   BRIDGE_HOOK_TIMEOUT_MS  default 500
//
// All POSTs are fire-and-forget with a short timeout; the plugin never
// blocks tool execution.

const BRIDGE_URL = process.env.BRIDGE_URL || 'http://127.0.0.1:8787'
// A hosted bridge has many buses: BRIDGE_BUS says which one.
const HOOK_URL =
  `${BRIDGE_URL.replace(/\/+$/, '')}/hooks/opencode` +
  (process.env.BRIDGE_BUS ? `?bus=${encodeURIComponent(process.env.BRIDGE_BUS)}` : '')
const BRIDGE_TOKEN = process.env.BRIDGE_TOKEN
const TIMEOUT_MS = Number.parseInt(process.env.BRIDGE_HOOK_TIMEOUT_MS || '500', 10)

async function send(hook_type, payload) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    await fetch(HOOK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(BRIDGE_TOKEN ? { Authorization: `Bearer ${BRIDGE_TOKEN}` } : {}),
      },
      body: JSON.stringify({ hook_type, payload }),
      signal: ctrl.signal,
    })
  } catch {
    // Swallow: a down bridge must never break the agent.
  } finally {
    clearTimeout(timer)
  }
}

export const AgentBridgePlugin = async () => {
  console.log(`[sultana-bridge] forwarding to ${BRIDGE_URL}`)

  const seenUserMessages = new Set()

  return {
    'session.created':  async (input) => send('session.created',  input),
    'session.deleted':  async (input) => send('session.deleted',  input),
    'session.idle':     async (input) => send('session.idle',     input),

    'tool.execute.before': async (input) => send('tool.execute.before', input),
    'tool.execute.after':  async (input) => send('tool.execute.after',  input),

    'permission.asked':   async (input) => send('permission.asked',   input),
    'permission.replied': async (input) => send('permission.replied', input),

    // Fire user_prompt-style hook on first sighting of a user-role
    // message. message.updated fires often; dedupe by message id.
    'message.updated': async (input) => {
      const msg = input?.info ?? input?.message ?? input
      const role = msg?.role
      const id = msg?.id
      if (role !== 'user' || !id) return
      if (seenUserMessages.has(id)) return
      seenUserMessages.add(id)
      await send('message.updated', input)
    },
  }
}
