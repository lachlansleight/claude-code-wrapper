# Agent Bridge

A standalone Node service that ingests lifecycle hooks from agentic
coding tools (Claude Code, OpenAI Codex, Cursor, OpenCode), classifies
them into a shared event vocabulary, and broadcasts the result over
WebSocket as a single typed `agent_event` stream.

The bridge has **no opinion about presentation**. It does not derive
"thinking" / "idle" / "blocked" states. Those decisions live in the
consumer — the ESP32 firmware in [`robot/sultana-bot-v3/`](robot/sultana-bot-v3/), a dashboard,
or anything else that subscribes.

For the full picture in one place, read
[`docs/AGENT_TO_ROBOT_PIPELINE.md`](docs/AGENT_TO_ROBOT_PIPELINE.md).
The full doc index is [`docs/README.md`](docs/README.md). The event
vocabulary spec is
[`docs/bridge/OBJECT_INTERFACE.md`](docs/bridge/OBJECT_INTERFACE.md).

## Architecture

```
   ┌──────────────┐  POST /hooks/<agent>     ┌──────────────────────────┐
   │  Claude Code │ ───────────────────────► │                          │
   │  Codex       │                          │     agent-bridge         │
   │  Cursor      │                          │  (this Node service)     │
   │  OpenCode    │                          │                          │
   └──────────────┘                          │   parse → AgentEvent     │
                                             │   broadcast envelopes    │
                                             └─────────────┬────────────┘
                                                           │ WS
                                                           ▼
                                                ┌────────────────────┐
                                                │  robot, dashboard, │
                                                │  any subscriber    │
                                                └────────────────────┘
```

The Claude Code plugin in this repo *only* registers hooks; the actual
server runs separately: inside [the Sultana app](sultana-app/macos/README.md) on a
Mac, or on its own (`node sultana-app/common/bridge/dist/index.js`).

**Just want Sultana on your Mac?** See [`docs/INSTALL.md`](docs/INSTALL.md).

## Repo layout

```
sultana-app/
  common/
    bridge/                    # this service
      src/
        index.ts               # entry — HTTP + WS + Firebase
        http.ts                # /hooks/:agent + /api/* surface
        ws.ts                  # WebSocket hub
        bus.ts                 # in-process event bus
        state.ts               # in-memory chat / permission / session store
        agent-event.ts         # canonical AgentEvent type vocabulary
        activity-classify.ts   # tool name → ActivityKind table
        activity-summary.ts    # ActivityRef.summary builder
        adapters/              # per-agent parsers (claude/codex/cursor/opencode)
        transcript.ts          # assistant text from Claude's session transcript
        auth.ts, logger.ts, firebase.ts, types.ts
      forwarders/              # hook forwarders for Codex / Cursor / OpenCode (and Claude Code with a remote bridge)
      scripts/                 # bundle.mjs (for the app), record-ws.mjs (record a session)
    claude-plugin/             # the Claude Code plugin (HTTP hooks)
  macos/                       # the Sultana Mac app
robot/                         # firmware (sultana-bot-v3, sultana-bot-v4) and the body's CAD
face-editor/                   # face editor; its Save generates the firmware's face data
.claude-plugin/marketplace.json
docs/                          # everything else (start at docs/README.md)
```

## Run the bridge

```bash
cd sultana-app/common/bridge
npm install
npm run build
BRIDGE_TOKEN="$(openssl rand -hex 32)" \
BRIDGE_HOST=0.0.0.0 \
BRIDGE_PORT=8787 \
node dist/index.js
```

For local development, copy `sultana-app/common/bridge/src/.env.example` to
`sultana-app/common/bridge/src/.env` (gitignored) and fill in your values:

```bash
cp sultana-app/common/bridge/src/.env.example sultana-app/common/bridge/src/.env
cd sultana-app/common/bridge && npm run dev
```

Both `npm run dev` and `npm start` auto-load that file. Real shell
exports always override values from the file.

`BRIDGE_TOKEN` is required — the bridge refuses to start without one.
`BRIDGE_HOST` defaults to `127.0.0.1`. Set it to `0.0.0.0` if a LAN device
(like the ESP32) needs to reach it.

Command-line options win over the environment (`node dist/index.js --help`):

| Option | Purpose |
|---|---|
| `--host <address>` | Bind address, as `BRIDGE_HOST`. |
| `--port <n>` | Port, as `BRIDGE_PORT`. |
| `--data-dir <dir>` | Where turn logs go (`<dir>/logs/`); default the working directory. |
| `--turn-logs` | Write turn logs even with `--managed`. |
| `--managed` | For an app running the bridge as a child process: ignore `.env`, no turn logs, print `{"event":"listening",…}` on stdout once listening, exit when stdin closes. |

The token only comes from `BRIDGE_TOKEN`, never the command line, so it
doesn't show up in `ps`. The bridge refuses to start (exit status 3) if
something already answers on its port over loopback: macOS would otherwise
let it bind `127.0.0.1` over another bridge's `0.0.0.0` and take that
bridge's local traffic.

`npm run bundle` builds `dist/bundle/bridge.mjs`, the bridge and its
dependencies in one file that runs on a bare Node 20+. The Sultana app embeds
it (see [`sultana-app/macos/README.md`](sultana-app/macos/README.md#the-built-in-bridge)).

| Variable                   | Default                  | Purpose                                                |
|----------------------------|--------------------------|--------------------------------------------------------|
| `BRIDGE_TOKEN`             | *(required)*             | Shared secret. Server will not start without it.       |
| `BRIDGE_PORT`              | `8787`                   | HTTP + WS port.                                         |
| `BRIDGE_HOST`              | `127.0.0.1`              | Bind address. `0.0.0.0` for LAN access.                |
| `BRIDGE_LOG_FILE`          | *(unset)*                | Mirror stderr logs to this file.                        |
| `BRIDGE_DATABASE_URL`      | *(unset)*                | Firebase RTDB URL. Enables Firebase sync.               |
| `BRIDGE_AGENT_ID`          | *(unset)*                | Agent key under `<db>/agents/`. Required with the URL.  |
| `BRIDGE_URL`               | `http://127.0.0.1:8787`  | Where forwarder scripts POST hook events.               |
| `BRIDGE_HOOK_TIMEOUT_MS`   | `500`                    | Per-hook POST timeout. Never blocks an agent turn.      |

## Wire up your agent

Each agent posts hook events to `POST /hooks/<agent>`, either wrapped as
`{ "hook_type": "...", "payload": <agent-native-payload> }` (the forwarder
scripts) or as the agent's raw hook JSON naming itself in `hook_event_name`
(Claude Code's HTTP hooks, used by the `sultana` plugin in
[`sultana-app/common/claude-plugin/`](sultana-app/common/claude-plugin/README.md)). See the per-agent guides:

- [Claude Code](docs/getting-started/CLAUDE_CODE.md)
- [Codex CLI](docs/getting-started/CODEX.md)
- [Cursor 1.7+](docs/getting-started/CURSOR.md)
- [OpenCode](docs/getting-started/OPENCODE.md)

## HTTP API

All endpoints except `/api/health` require
`Authorization: Bearer $BRIDGE_TOKEN` (or `X-Bridge-Token: $BRIDGE_TOKEN`),
with one exception: `POST /hooks/<agent>` from this machine is accepted
without a token if it is JSON and has no `Origin` header (so Claude Code's
HTTP hooks need no shell setup, and web pages can't forge hooks).

| Method | Path                        | Purpose                                                   |
|--------|-----------------------------|-----------------------------------------------------------|
| GET    | `/api/health`               | Liveness; lists registered agent adapters.                |
| POST   | `/hooks/:agent`             | Ingest a lifecycle hook from a named agent.               |
| POST   | `/api/messages`             | Inject a message (WS broadcast only; not delivered into the agent session).|
| GET    | `/api/messages/:chat_id`    | Read message log for a chat.                              |
| GET    | `/api/state`                | Bridge state (chats, pending permissions, uptime).        |
| GET    | `/api/sessions`             | Active session ids (last 10 minutes of activity).         |
| GET    | `/api/clients`              | Connected WebSocket clients: id, address, User-Agent (a robot's is `arduino-WebSocket-Client`), when they connected. |
| GET    | `/api/permissions`          | Currently-pending permission requests.                    |
| POST   | `/api/permissions/:id`      | Resolve a pending permission locally + broadcast.         |
| GET    | `/api/firebaseData`         | Proxy the agent's Firebase RTDB record.                   |
| GET    | `/api/raw/capabilities`     | Discover raw control endpoints (broadcast to WS clients). |
| POST   | `/api/raw/*`                | Raw verb/emotion/config controls (broadcast to WS clients).|

Curl recipes for each: [`docs/bridge/CURL_RECIPES.md`](docs/bridge/CURL_RECIPES.md).

### Note on permission verdicts

The bridge has no path to push verdicts into the agent CLI, so
`POST /api/permissions/:id` **cannot actually approve or deny a tool call**
in the agent. It only clears the local pending entry and broadcasts a
`permission_resolved` event. The agent's own terminal prompt still has to
be answered.

## WebSocket API

Endpoint: `ws://127.0.0.1:8787/ws?token=$BRIDGE_TOKEN`. Bad token → close
code `4401`.

**Server → client** (all JSON, all have `type`):

| `type`                | Notes                                                              |
|-----------------------|--------------------------------------------------------------------|
| `hello`               | First frame: `{ client_id, server_version }`                       |
| `active_sessions`     | Current session id list                                            |
| `agent_event`         | Classified `AgentEventEnvelope` — see [OBJECT_INTERFACE.md](docs/bridge/OBJECT_INTERFACE.md) |
| `inbound_message`     | Echo of `POST /api/messages`                                       |
| `permission_request`  | Pending-permission state mirror (also surfaces as `agent_event`)   |
| `permission_resolved` | Best-effort verdict broadcast                                      |
| `pong`                | Reply to client `ping`                                             |
| `error`               | Malformed input                                                    |

**Client → server:**

```ts
{ type: "send_message", content, chat_id?, meta? }
{ type: "permission_verdict", request_id, behavior: "allow"|"deny" }
{ type: "set_servo_position", position, duration_ms? }       // -90..+90
{ type: "setColor", key, color: { r, g, b } }                // mood-ring palette
{ type: "config_change", display_mode: "face"|"text" }
{ type: "emit_agent_event", agent?, session_id?, turn_id?, event }   // simulator path
{ type: "startVerb", verb }
{ type: "clearVerb" }
{ type: "setOverlay", verb, duration_ms? }
{ type: "emotion.command", action, params? }
{ type: "request_sessions" }
{ type: "ping" }
```

Each `agent_event` envelope looks like:

```ts
{
  type: 'agent_event',
  agent: 'claude' | 'cursor' | 'codex' | 'opencode',
  ts: number,
  session_id?: string,
  turn_id?: string,
  event: AgentEvent,             // discriminated union — see spec
}
```

## Smoke test

1. Start the bridge: `BRIDGE_TOKEN=test BRIDGE_HOST=127.0.0.1 node dist/index.js`.
2. Open `examples/ws-client.html`, paste `test`, click Connect.
3. Hand-fire a hook:
   ```bash
   curl -X POST "http://127.0.0.1:8787/hooks/claude" \
     -H "Authorization: Bearer test" \
     -H "Content-Type: application/json" \
     -d '{"hook_type":"UserPromptSubmit","payload":{"session_id":"sess1","prompt":"hello"}}'
   ```
   The browser should receive an `agent_event` with `event.kind:
   "turn.started"` followed by `event.kind: "message.user"`.
4. Repeat with `PreToolUse` + `tool_name: "Read"` →
   `event.kind: "activity.started"` with `activity.kind: "file.read"`.
5. `Stop` → `event.kind: "turn.ended"`.

## Firebase sync (optional)

If `BRIDGE_DATABASE_URL` and `BRIDGE_AGENT_ID` are set, the bridge mirrors
key state to `<db>/agents/<id>/`:

- `lastAwake` — bridge startup timestamp
- `working` — true while a turn is in progress
- `lastMessage` — `{ summary, blocks }` from the final assistant reply
- `preToolUse` / `postToolUse` — `{ tool, kind, summary }` from the most
  recent activity
- `permissionRequest` — current pending request, `null` on resolve

`GET /api/firebaseData` proxies the agent's record so low-powered LAN
clients don't need to pin Firebase's TLS cert.

## ESP32 firmware

[`robot/sultana-bot-v3/`](robot/sultana-bot-v3/) is the firmware client. Behaviour mapping lives
there — the bridge only emits lifecycle events plus optional direct
control frames.

Start here:

- [`docs/firmware/OVERVIEW.md`](docs/firmware/OVERVIEW.md)
- [`docs/firmware/BEHAVIOUR.md`](docs/firmware/BEHAVIOUR.md)
- [`docs/bridge/CONTROL.md`](docs/bridge/CONTROL.md)

## Security

- **Bind address.** Default `127.0.0.1`. Anyone who can reach the port
  AND knows the token can drive your robot — only expose to LAN with
  intent.
- **Don't expose to the internet directly.** Tunnel via SSH / WireGuard /
  Tailscale, or front it with a TLS-terminating reverse proxy.
- **Token rotation.** Restart the bridge.

## Troubleshooting

- **No hook events arriving.** Confirm the bridge is running
  (`curl http://127.0.0.1:8787/api/health`). Then check `BRIDGE_LOG_FILE`
  for the agent's POSTs. The Claude side logs hook failures to stderr,
  visible in `~/.claude/debug/*.txt`.
- **Plugin install fails with `plugins.0.source: Invalid input`.** The
  marketplace `source` must be a relative path like `./plugin`. Plain
  `.` is rejected.
- **Marketplace add tries to clone via git.** You passed a Git-Bash-style
  path (`/c/...`). Use a Windows absolute path with forward slashes
  (`C:/Users/.../claude-code-wrapper`).

## Further reading

- [`docs/README.md`](docs/README.md) — full documentation index.
- [`docs/AGENT_TO_ROBOT_PIPELINE.md`](docs/AGENT_TO_ROBOT_PIPELINE.md) —
  end-to-end pipeline tour.
- [`docs/bridge/OBJECT_INTERFACE.md`](docs/bridge/OBJECT_INTERFACE.md) —
  canonical event vocabulary spec.
- [`CLAUDE.md`](CLAUDE.md) — orientation notes for Claude Code sessions
  working on this repo.
