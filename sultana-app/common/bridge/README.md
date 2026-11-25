# Agent bridge

A Node service that takes lifecycle hooks from coding agents (Claude Code,
Codex, Cursor, OpenCode), turns each into one or more events from a shared
vocabulary (`AgentEvent`), and broadcasts them over WebSocket. The robot and
the Sultana app listen to that stream; so can anything else.

The bridge has no opinion about presentation: it reports what happened (a
turn started, a tool ran, a permission prompt opened), never what the face
should do. That's decided by the consumer.

On a Mac, [the Sultana app](../../macos/README.md#the-built-in-bridge) runs
a bundled copy of this bridge for you. This page is for running it yourself
or working on it.

Related docs:

- [`docs/bridge/OBJECT_INTERFACE.md`](../../../docs/bridge/OBJECT_INTERFACE.md):
  the `AgentEvent` vocabulary.
- [`docs/bridge/HOOK_MAPPING.md`](../../../docs/bridge/HOOK_MAPPING.md): how
  each agent's hooks and tools map onto it.
- [`docs/bridge/CONTROL.md`](../../../docs/bridge/CONTROL.md): driving the
  robot without an agent.
- [`docs/bridge/CURL_RECIPES.md`](../../../docs/bridge/CURL_RECIPES.md):
  curl examples for the HTTP API.
- [`docs/AGENT_TO_ROBOT_PIPELINE.md`](../../../docs/AGENT_TO_ROBOT_PIPELINE.md):
  the whole path from a hook to the face.

## Source layout

```
src/
  index.ts               # entry: command line, config, starts HTTP + WS + Firebase
  http.ts                # /hooks/*, /hooksRaw/*, /api/*; turn logs
  ws.ts                  # WebSocket hub at /ws
  auth.ts                # token checks; local hooks without a token
  dotenv.ts              # loads the .env beside the running file
  bus.ts                 # in-process event bus
  state.ts               # chats, pending permissions, active sessions (in memory)
  agent-event.ts         # the AgentEvent vocabulary
  activity-classify.ts   # tool name → ActivityKind, per agent
  activity-summary.ts    # ActivityRef.summary ("ls -la", "index.ts", ...)
  adapters/              # one parser per agent: claude, codex, cursor, opencode
  transcript.ts          # Claude's mid-turn assistant text, read from its transcript
  firebase.ts            # optional Firebase RTDB mirror
  mojibake.ts            # repairs mis-decoded UTF-8 in hook payloads
  logger.ts, types.ts
forwarders/              # hook forwarders for Codex, Cursor, OpenCode (see forwarders/README.md)
scripts/
  bundle.mjs             # the bridge as one file, for the Sultana app
  record-ws.mjs          # record the WebSocket stream as JSONL
```

## Run the bridge

```bash
cd sultana-app/common/bridge
npm install
npm run build
BRIDGE_TOKEN="$(openssl rand -hex 32)" node dist/index.js
```

It listens on `127.0.0.1:8787`. Set `BRIDGE_HOST=0.0.0.0` (or
`--host 0.0.0.0`) if a robot on your network needs to reach it.

`BRIDGE_TOKEN` is required: without it the bridge exits with status 1. It
guards everything except the health check and hooks posted from this
machine (see [HTTP API](#http-api)).

`npm run dev` runs `src/index.ts` with `tsx watch`, restarting on every
source change.

### The `.env` file

`dotenv.ts` loads a `.env` from the folder of the file that's running, and
never overrides variables already in the environment:

| How you run it | Reads |
|---|---|
| `npm run dev` | `src/.env` |
| `npm start`, `node dist/index.js` | `dist/.env`, which the build doesn't create |
| `node dist/bundle/bridge.mjs` | `dist/bundle/.env` |
| any of them with `--managed` | nothing |

For development, copy the template and use `npm run dev`:

```bash
cp src/.env.example src/.env      # gitignored
npm run dev
```

To use the same file with `npm start`, copy it to `dist/.env`, or export the
variables in your shell. The bridge logs `loaded env from <path>` when it
finds one.

### Command line

Command-line options win over the environment (`node dist/index.js --help`):

| Option | Purpose |
|---|---|
| `--host <address>` | Bind address, as `BRIDGE_HOST`. |
| `--port <n>` | Port, as `BRIDGE_PORT`. |
| `--data-dir <dir>` | Where turn logs go (`<dir>/logs/`); default the working directory. |
| `--turn-logs` | Write turn logs even with `--managed`. |
| `--managed` | For an app running the bridge as a child process: ignore `.env`, no turn logs, print `{"event":"listening",…}` on stdout once listening, exit when stdin closes. |

The token only comes from `BRIDGE_TOKEN`, never the command line, so it
doesn't show up in `ps`.

Exit statuses: 0 on SIGINT, SIGTERM or (with `--managed`) stdin closing; 1
for a missing token or a bad port; 2 for bad options; 3 if the port is in
use. The bridge checks for that before binding: if something already answers
on its port over loopback it exits with 3, because macOS would otherwise let
it bind `127.0.0.1` over another bridge's `0.0.0.0` and take that bridge's
local traffic.

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `BRIDGE_TOKEN` | *(required)* | Shared secret for the API and WebSocket. |
| `BRIDGE_PORT` | `8787` | HTTP and WebSocket port. |
| `BRIDGE_HOST` | `127.0.0.1` | Bind address. `0.0.0.0` for LAN access. |
| `BRIDGE_LOG_FILE` | *(unset)* | Also append the log (normally stderr only) to this file. |
| `BRIDGE_DATABASE_URL` | *(unset)* | Firebase RTDB URL; turns on [Firebase sync](#firebase-sync-optional). |
| `BRIDGE_AGENT_ID` | *(unset)* | Key under `<db>/agents/`. Needed with the URL. |

The forwarders have their own (`BRIDGE_URL`, `BRIDGE_TOKEN`,
`BRIDGE_HOOK_TIMEOUT_MS`): see [`forwarders/README.md`](forwarders/README.md).

### Turn logs

Unless `--managed`, every hook is appended to a turn log under
`<data-dir>/logs/<agent>/`, one JSON line per hook:
`{ ts, delta_ms, agent, hook_type, payload, parsed }`. A new file starts at
each `turn.started`, and the file is renamed as it grows, e.g.
`claude_2026-11-25_14-03_42i-87s.log` (42 hooks over 87 s). The face
editor's Logs tab reads and replays these from
`sultana-app/common/bridge/logs/`, where `npm run dev` puts them.

### The bundle

`npm run bundle` builds `dist/bundle/bridge.mjs`: the bridge and its
dependencies in one file that runs on a bare Node 20+, with the bundled
packages' licences in `dist/bundle/licenses/`. The Sultana app embeds it.

## Wire up your agent

Each agent posts its hooks to `POST /hooks/<agent>`, where `<agent>` picks
the parser: `claude`, `codex`, `cursor`, `opencode` (or `simulator`, which
parses nothing). The body is either:

- `{ "hook_type": "...", "payload": { ... } }`, as the forwarder scripts send,
  or
- the agent's raw hook JSON, naming itself in `hook_event_name`, as Claude
  Code's HTTP hooks send.

| Agent | How it posts | Guide |
|---|---|---|
| Claude Code | the `sultana` plugin's HTTP hooks ([`../claude-plugin/`](../claude-plugin/README.md)) | [CLAUDE_CODE.md](../../../docs/getting-started/CLAUDE_CODE.md) |
| Codex CLI | `forwarders/codex-hook-forward.mjs` | [CODEX.md](../../../docs/getting-started/CODEX.md) |
| Cursor | `forwarders/cursor-hook-forward.mjs` | [CURSOR.md](../../../docs/getting-started/CURSOR.md) |
| OpenCode | `forwarders/opencode-bridge-plugin.js` | [OPENCODE.md](../../../docs/getting-started/OPENCODE.md) |

Claude Code's hooks don't carry the text Claude writes between tool calls.
For `/hooks/claude`, the bridge reads it from the session transcript
(`transcript_path`) on `PostToolUse` and `Stop` (`transcript.ts`). That only
works with the bridge on the same machine as Claude Code; for a bridge
elsewhere, `forwarders/claude-hook-forward.mjs` reads the transcript on
Claude's side instead.

An agent name the bridge doesn't know is accepted (`204`) and its session is
tracked, but nothing is broadcast.

## HTTP API

Every endpoint except `GET /api/health` needs the token, as
`Authorization: Bearer <token>` or `X-Bridge-Token: <token>`, with one
exception: `POST /hooks/<agent>` from this machine is accepted without a
token if it is `Content-Type: application/json` and has no `Origin` header
(`isTrustedLocalHook` in `auth.ts`). So hooks from Claude Code's plugin and
the forwarders need no setup, and web pages open in a browser can't forge
hooks. `/hooksRaw/*` always needs the token.

Responses carry `Access-Control-Allow-Origin: *` so local control pages on
other origins can call the API with the token. A missing or wrong token gets
`401 {"error":"unauthorized"}`; an unknown route `404 {"error":"not_found"}`.
Request bodies are limited to 16 MB.

| Method | Path | Body → response |
|---|---|---|
| GET | `/api/health` | `{ ok, version, uptime_seconds, agents }`. No token. |
| POST | `/hooks/:agent` | A hook, in either shape above → `204`. `400 hook_type_required` if it has neither `hook_type` nor `hook_event_name`. |
| POST | `/hooksRaw/:agent` | Already-classified events, `{ events: [{ event, session_id?, turn_id? }] }` → `204`. Each is broadcast as an `agent_event` from `:agent` (`session_id` defaults to `debug`), with sessions and pending permissions tracked as for real hooks. The face editor's Bridge control page and Logs replay use it. |
| POST | `/api/messages` | `{ content, chat_id?, meta? }` → `{ chat_id, status: "forwarded" }`. Appended to the chat log and broadcast as `inbound_message`. Nothing delivers it to an agent. |
| GET | `/api/messages/:chat_id` | `{ chat_id, messages }` |
| GET | `/api/state` | `{ chats, pending_permissions, uptime_seconds }` |
| GET | `/api/sessions` | `{ session_ids }`: sessions with a hook in the last 10 minutes and no session end since. |
| GET | `/api/clients` | `{ clients: [{ client_id, address, user_agent, connected_at }] }`: who's connected over WebSocket. A robot's User-Agent is `arduino-WebSocket-Client`. |
| GET | `/api/permissions` | Pending permission requests: `[{ request_id, activity?, description?, opened_at }]` |
| POST | `/api/permissions/:id` | `{ behavior: "allow" \| "deny" }` → `{ request_id, behavior, applied, note }`. See [below](#note-on-permission-verdicts). |
| GET | `/api/firebaseData` | The agent's Firebase record, trimmed to `{ working, lastMessage: { summary }, starting }`. `503` if Firebase isn't configured. |
| GET | `/api/raw/capabilities` | A catalogue of the `/api/raw/*` routes with example bodies. |
| POST | `/api/raw/*` | Behaviour and config commands, broadcast to every WebSocket client (table below) → `{ ok: true }`. |

### Raw commands

These send one frame to every WebSocket client and do nothing else in the
bridge. They are the only way to send verb and emotion commands: the
WebSocket rejects them from clients ([below](#client--server)). What the
robot does with each is in [`docs/bridge/CONTROL.md`](../../../docs/bridge/CONTROL.md).

| Path | Body | Frame broadcast |
|---|---|---|
| `/api/raw/broadcast` | any JSON object | the object, verbatim |
| `/api/raw/verb/start` | `{ verb }` | `{ type: "startVerb", verb }` |
| `/api/raw/verb/clear` | `{}` | `{ type: "clearVerb" }` |
| `/api/raw/verb/overlay` | `{ verb, duration_ms? }` (≤ 120 000) | `{ type: "setOverlay", verb, duration_ms? }` |
| `/api/raw/emotion.command` | `{ action, params? }` | `{ type: "emotion.command", action, params? }` |
| `/api/raw/emotion/modify-valence` | `{ delta_v }` or `{ delta }` | `emotion.command` `modifyValence` |
| `/api/raw/emotion/modify-arousal` | `{ delta_a }` or `{ delta }` | `emotion.command` `modifyArousal` |
| `/api/raw/emotion/set-valence` | `{ v }` or `{ value }` | `emotion.command` `setValence` |
| `/api/raw/emotion/set-arousal` | `{ a }` or `{ value }` | `emotion.command` `setArousal` |
| `/api/raw/emotion/set-both` | `{ v, a }` | `setArousal`, then `setValence` |
| `/api/raw/emotion/held-target` | `{ driver_id, target_v }` | `emotion.command` `setHeldValenceTarget` |
| `/api/raw/emotion/release-held` | `{ driver_id }` | `emotion.command` `releaseHeldValenceTarget` |
| `/api/raw/config/display-mode` | `{ display_mode: "face" \| "text" \| "debug" }` | `{ type: "config_change", display_mode }` |
| `/api/raw/config/motors-disabled` | `{ motors_disabled: boolean }` | `{ type: "config_change", motors_disabled }` |
| `/api/raw/config/set-color` | `{ color, r, g, b }` (`color` a palette index) | `{ type: "setColor", color, r, g, b }` |
| `/api/raw/servo/hold` | `{ angle, duration_ms? }` (−90…90; default 1000, ≤ 60 000) | `{ type: "set_servo_position", angle, duration_ms }` |

A bad body gets `400` with an error code naming what's missing (for example
`verb_required_string`).

### Note on permission verdicts

The bridge has no way to send a verdict back into the agent, so
`POST /api/permissions/:id` **cannot approve or deny a tool call**. The
agent's own prompt still has to be answered. What it does:

- removes the pending entry from the bridge's state, and broadcasts a
  `permission_resolved` frame, if the bridge was tracking that id
  (`applied: true`); `applied: false` means it wasn't (already resolved, or
  an unknown id);
- nothing else. In particular it doesn't broadcast a `permission.resolved`
  `agent_event`, which is what the robot and the Sultana app act on: they
  ignore `permission_resolved` frames, so the face keeps its pending
  permission until the agent's next hook resolves it or the turn ends.

## WebSocket API

Endpoint: `ws://127.0.0.1:8787/ws`, with the token as `?token=<token>`, or
in an `Authorization: Bearer` or `X-Bridge-Token` header. A wrong token is
refused at the upgrade with `HTTP 401` (no WebSocket is opened); any other
path drops the connection.

### Server → client

All frames are JSON objects with a `type`:

| `type` | Notes |
|---|---|
| `hello` | First frame: `{ client_id, server_version }`. |
| `active_sessions` | `{ session_ids }`: sent on connect, whenever the list changes, and in reply to `request_sessions`. |
| `agent_event` | An `AgentEventEnvelope` (below). |
| `permission_request` | `{ request_id, activity?, description?, opened_at }`, alongside the `permission.requested` `agent_event`. |
| `permission_resolved` | `{ request_id, behavior, by: "remote" }`, alongside a `permission.resolved` `agent_event`, or on its own from `POST /api/permissions/:id`. |
| `inbound_message` | `{ content, chat_id, client_id, meta? }`, from `POST /api/messages` or `send_message`. |
| `pong` | Reply to `ping`. |
| `error` | `{ message }`: `invalid_json`, `missing_type`, `unknown_type:<type>`, or the request's own error (`invalid_servo_position`, …). |
| `config_change`, `setColor`, `set_servo_position` | Relayed from a client (with `by` and `ts` added), or sent by `/api/raw/*`. |
| `startVerb`, `clearVerb`, `setOverlay`, `emotion.command` | From `/api/raw/*`. |
| anything | From `/api/raw/broadcast`. |

Each `agent_event` looks like:

```ts
{
  type: 'agent_event',
  agent: 'claude' | 'cursor' | 'codex' | 'opencode' | 'simulator',
  ts: number,          // bridge clock, ms since epoch
  session_id?: string,
  turn_id?: string,
  event: AgentEvent,   // see docs/bridge/OBJECT_INTERFACE.md
}
```

### Client → server

These are the only types the bridge accepts; anything else gets
`unknown_type:<type>`:

```ts
{ type: "ping" }
{ type: "request_sessions" }
{ type: "send_message", content, chat_id?, meta? }       // → inbound_message to everyone
{ type: "emit_agent_event", agent?, session_id?, turn_id?, event }   // simulator path
{ type: "config_change", display_mode?: "face"|"text"|"debug", motors_disabled?: boolean }
{ type: "setColor", key, r, g, b }                        // or color: { r, g, b }
{ type: "set_servo_position", position, duration_ms? }    // see known bugs
{ type: "permission_verdict", request_id, behavior: "allow"|"deny" }   // see known bugs
```

- `emit_agent_event` broadcasts `event` as an `agent_event` (any `agent`
  other than the five names becomes `simulator`) and tracks its session.
  Unlike `/hooksRaw`, it doesn't track pending permissions.
- `config_change` takes either field or both, and is relayed as given.
- `setColor` needs a palette name in `key` (or `name`), such as
  `background` or `foreground`. To set a colour by index, use
  `POST /api/raw/config/set-color`.
- Verb and emotion commands (`startVerb`, `clearVerb`, `setOverlay`,
  `emotion.command`) are rejected as `unknown_type`; send them with
  `POST /api/raw/*`.

Known bugs:

- **`permission_verdict` has no effect.** The bridge accepts it and puts it
  on its internal bus, but nothing listens: no state changes and nothing is
  broadcast. Use `POST /api/permissions/:id`.
- **`set_servo_position` loses the angle.** The bridge relays it as
  `{ position, duration_ms }` (duration default 5000 ms), but the firmware
  reads `angle`, so the arm goes to centre whatever you send. Use
  `POST /api/raw/servo/hold`, which sends `angle`.

## Smoke test

1. Start a bridge on a spare port (the Sultana app's bridge usually holds
   8787):
   ```bash
   cd sultana-app/common/bridge
   npm run build
   BRIDGE_TOKEN=test node dist/index.js --port 8797
   ```
2. Watch the stream. Either record it (needs Node 22+):
   ```bash
   BRIDGE_TOKEN=test node scripts/record-ws.mjs /tmp/smoke.jsonl --url ws://127.0.0.1:8797/ws
   tail -f /tmp/smoke.jsonl     # in another terminal
   ```
   or open the face editor's Bridge control page
   ([`face-editor/README.md`](../../../face-editor/README.md), `npm run dev`,
   http://localhost:3999/control) with `NEXT_PUBLIC_BRIDGE_TOKEN=test`, and
   set its bridge address to port 8797.
3. Fire a hook (no token needed from this machine):
   ```bash
   curl -X POST http://127.0.0.1:8797/hooks/claude \
     -H "Content-Type: application/json" \
     -d '{"hook_type":"UserPromptSubmit","payload":{"session_id":"sess1","prompt":"hello"}}'
   ```
   You should get `agent_event` frames with `event.kind` `turn.started`, then
   `message.user`.
4. The same with
   `{"hook_type":"PreToolUse","payload":{"session_id":"sess1","tool_name":"Read","tool_input":{"file_path":"/tmp/a.ts"}}}`
   gives `activity.started` with `activity.kind: "file.read"` and
   `summary: "a.ts"`.
5. `{"hook_type":"Stop","payload":{"session_id":"sess1","last_assistant_message":"done"}}`
   gives `message.assistant`, then `turn.ended`.

Stop the bridge with Ctrl-C.

## Firebase sync (optional)

With `BRIDGE_DATABASE_URL` and `BRIDGE_AGENT_ID` set, the bridge mirrors
some state to `<db>/agents/<id>/` (`firebase.ts`):

- `lastAwake`: when the bridge started
- `starting`: true from `session.started` until the first `turn.started`
- `working`: true while a turn is in progress
- `lastMessage`: `{ summary, blocks }` from the final assistant reply
- `preToolUse` / `postToolUse`: `{ tool, kind, summary }` of the latest
  activity
- `permissionRequest`: the pending request, `null` once resolved

`GET /api/firebaseData` proxies the record so low-powered LAN clients don't
need to talk to Firebase over TLS.

## Security

- **Bind address.** The default `127.0.0.1` keeps the bridge to this
  machine. With `0.0.0.0`, anyone who can reach the port and has the token
  can read the event stream and drive the robot, so only do it on a network
  you trust.
- **Local hooks.** Any process on this machine can post hooks without the
  token (JSON, no `Origin`). Browsers can't: they send `Origin` on
  cross-origin posts and can't send JSON cross-origin without a preflight.
- **Don't expose it to the internet.** Use SSH, WireGuard or Tailscale, or a
  TLS-terminating reverse proxy.
- **Changing the token.** Restart the bridge with the new one, and give it
  to every client (robots keep theirs from their setup portal).

## Troubleshooting

- **No hook events.** Check the bridge is up
  (`curl http://127.0.0.1:8787/api/health`), then watch its log (stderr, or
  `BRIDGE_LOG_FILE`) and the turn logs for the agent's posts. Claude Code
  reports failing hooks in its debug output (`claude --debug`).
- **Exits with status 3.** Something already answers on the port, often the
  Sultana app's built-in bridge on 8787. Use `--port`, or switch the app to
  an external bridge (Settings ▸ Bridge).
- **Hooks get `401`.** They came from another machine, without
  `Content-Type: application/json`, or with an `Origin` header. Send the
  token.
- **The robot doesn't connect.** Bind `0.0.0.0`, and check the robot has
  this bridge's port and token. The robot looks for the bridge only at boot
  (its last known host, then a sweep of its /24), so restart it after
  starting the bridge.
