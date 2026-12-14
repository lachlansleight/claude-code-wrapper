# Bridge server

A Node service that takes lifecycle hooks from coding agents (Claude Code,
Codex, Cursor, OpenCode), turns each into one or more events from a shared
vocabulary (`AgentEvent`), and broadcasts them over WebSocket. The robot and
the Sultana app listen to that stream; so can anything else.

It runs in one of two modes:

- **Local** (the default): one person's bridge, on their own machine. One
  bus, one shared token (`BRIDGE_TOKEN`), and hooks from the same machine need
  no token at all. This is what the Sultana app runs. A local bridge can
  **relay** what it receives up to a hosted one.
- **Hosted** (`--mode hosted`): a shared server on the internet, so a robot
  doesn't have to be on the agent's network. People sign in and own **buses**
  (named streams of events) and **devices** (robots, Macs, other machines,
  each with its own key). See [Hosted mode](#hosted-mode).

Both serve a web [dashboard](#the-dashboard) at `/`.

The bridge has no opinion about presentation: it reports what happened (a
turn started, a tool ran, a permission prompt opened), never what the face
should do. That's decided by the consumer.

On a Mac, [the Sultana app](../sultana-app/macos/README.md#the-built-in-bridge) runs
a bundled copy of this bridge for you. This page is for running it yourself
or working on it. Using the hosted bridge at `sultanabridge.of.glass` is in
[`docs/getting-started/CLOUD.md`](../docs/getting-started/CLOUD.md); standing
up your own, step by step, is in [`docs/HOSTING.md`](../docs/HOSTING.md).

Related docs:

- [`docs/bridge/OBJECT_INTERFACE.md`](../docs/bridge/OBJECT_INTERFACE.md):
  the `AgentEvent` vocabulary.
- [`docs/bridge/HOOK_MAPPING.md`](../docs/bridge/HOOK_MAPPING.md): how
  each agent's hooks and tools map onto it.
- [`docs/bridge/CONTROL.md`](../docs/bridge/CONTROL.md): driving the
  robot without an agent.
- [`docs/bridge/CURL_RECIPES.md`](../docs/bridge/CURL_RECIPES.md):
  curl examples for the HTTP API.
- [`docs/AGENT_TO_ROBOT_PIPELINE.md`](../docs/AGENT_TO_ROBOT_PIPELINE.md):
  the whole path from a hook to the face.

## Source layout

```
src/
  index.ts               # entry: command line, config, starts everything
  http.ts                # /hooks/*, /hooksRaw/*, /api/*
  raw-routes.ts          # /api/raw/*: commands broadcast to a bus
  preset-routes.ts       # /api/presets/*, /api/device/preset/*: face presets (hosted mode)
  http-error.ts          # a refusal with a status and a code
  ws.ts                  # WebSocket hub at /ws
  buses.ts               # a bus: its event emitter and memory (sessions, permissions)
  publish.ts             # the one way an event gets onto a bus; text trimming
  access.ts              # which bus a request is asking for
  auth.ts                # tokens, device keys, sign-in tokens, WebSocket tickets
  store.ts               # accounts, buses and devices: the interface, and a JSON file
  firebase.ts            # the same in Firestore, and Firebase sign-in (hosted mode)
  pairing.ts             # giving a device its key from a code it shows
  relay.ts               # passing a local bridge's events up to a hosted one
  limits.ts              # per-mode limits and rate limiting
  static.ts              # serves the dashboard
  turn-logs.ts           # per-turn hook logs (local mode)
  transcript.ts          # Claude's mid-turn assistant text, read from its transcript (local mode)
  env-json.ts            # JSON in environment variables (the Firebase settings)
  agent-event.ts         # the AgentEvent vocabulary
  activity-classify.ts   # tool name → ActivityKind, per agent
  activity-summary.ts    # ActivityRef.summary ("ls -la", "index.ts", ...)
  adapters/              # one parser per agent: claude, codex, cursor, opencode
  presets/               # face presets: the document, its validator, the compiler to a blob, the built-in and its firmware header
  dotenv.ts, mojibake.ts, logger.ts, types.ts
dashboard/               # the site (React, Tailwind), built into dist/dashboard; src/face-engine is the face in TypeScript, src/editor the Face Editor
forwarders/              # hook forwarders for Codex, Cursor, OpenCode, and Claude Code with the bridge elsewhere (see forwarders/README.md)
presets/builtin.json     # the built-in face preset: the source the firmware's copy is written from
scripts/
  build-dashboard.mjs    # builds the dashboard
  bundle.mjs             # the bridge as one file plus the dashboard, for the Sultana app
  dev-bridges.mjs        # a throwaway hosted + local pair for trying things
  fake-robot.mjs         # stands in for a robot
  record-ws.mjs          # record the WebSocket stream as JSONL
  compile-preset.mjs     # a preset document to a blob, for trying one on the firmware's host build
  builtin-preset.mjs     # npm run builtin: the firmware's built-in header from presets/builtin.json
test/                    # node --test; most tests run real bridges on free ports
firestore.rules          # deny-all rules for the hosted bridge's database
firebase.json            # where the rules are, and the emulators' ports for test:firebase
```

## Run the bridge

```bash
cd bridge-server
npm install
npm run build
BRIDGE_TOKEN="$(openssl rand -hex 32)" node dist/index.js
```

It listens on `127.0.0.1:8787`. Set `BRIDGE_HOST=0.0.0.0` (or
`--host 0.0.0.0`) if a robot on your network needs to reach it.

In local mode `BRIDGE_TOKEN` is required: without it the bridge exits with
status 1. It guards everything except the health check, the dashboard's own
files and hooks posted from this machine (see [HTTP API](#http-api)).

`npm run build` compiles the server and builds the dashboard;
`npm run build:server` does only the first. `npm test` builds the server and
runs the tests.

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
| `--managed` | For an app running the bridge as a child process: ignore `.env`, no turn logs, print JSON status lines on stdout (`{"event":"listening",…}` once listening, `{"event":"relay","state":…}` when the relay's state changes), exit when stdin closes. |
| `--upstream <url>` | Relay to this hosted bridge, as `BRIDGE_UPSTREAM_URL`. See [Relaying](#relaying-to-a-hosted-bridge). |
| `--upstream-bus <id>` | The bus there to publish to, as `BRIDGE_UPSTREAM_BUS`. |
| `--upstream-raw` | Relay raw hook payloads too, as `BRIDGE_UPSTREAM_RAW=1`. |
| `--mode hosted` | Run as a hosted bridge, as `BRIDGE_MODE`. |
| `--auth firebase\|file` | Hosted mode: where accounts come from, as `BRIDGE_AUTH` (default `firebase`). |
| `--accounts-file <path>` | Hosted mode with `--auth file`: the accounts file, as `BRIDGE_ACCOUNTS_FILE`. |
| `--behind-proxy` | A reverse proxy is in front: take client addresses from `X-Forwarded-For`, as `BRIDGE_BEHIND_PROXY=1`. |

Secrets only come from the environment (`BRIDGE_TOKEN`,
`BRIDGE_UPSTREAM_KEY`), never the command line, so they don't show up in `ps`.

Exit statuses: 0 on SIGINT, SIGTERM or (with `--managed`) stdin closing; 1
for a configuration error (a missing token, a bad port, mode, auth or
upstream) or a failure at start-up; 2 for bad options; 3 if the port is in
use. The bridge checks for that before binding: if something already answers
on its port over loopback it exits with 3, because macOS would otherwise let
it bind `127.0.0.1` over another bridge's `0.0.0.0` and take that bridge's
local traffic.

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `BRIDGE_TOKEN` | *(required in local mode)* | Shared secret for the API and WebSocket. |
| `BRIDGE_PORT` | `PORT`, else `8787` | HTTP and WebSocket port. |
| `BRIDGE_HOST` | `127.0.0.1`; `0.0.0.0` hosted | Bind address. `0.0.0.0` for LAN access. |
| `BRIDGE_LOG_FILE` | *(unset)* | Also append the log (normally stderr only) to this file. |
| `BRIDGE_UPSTREAM_URL`, `_BUS`, `_RAW` | *(unset)* | As the `--upstream` options. |
| `BRIDGE_UPSTREAM_KEY` | *(unset)* | This device's key on the hosted bridge. Required with an upstream. |
| `BRIDGE_MODE`, `BRIDGE_AUTH`, `BRIDGE_ACCOUNTS_FILE`, `BRIDGE_BEHIND_PROXY` | | As the hosted-mode options. |
| `FIREBASE_SERVICE_ACCOUNT`, `GOOGLE_APPLICATION_CREDENTIALS`, `FIREBASE_PROJECT_ID`, `FIREBASE_WEB_CONFIG` | *(unset)* | Hosted mode with Firebase: see [Accounts](#accounts). |

The forwarders have their own (`BRIDGE_URL`, `BRIDGE_TOKEN`, `BRIDGE_BUS`,
`BRIDGE_RAW`, `BRIDGE_HOOK_TIMEOUT_MS`): see
[`forwarders/README.md`](forwarders/README.md).

### Turn logs

In local mode, unless `--managed`, every hook is appended to a turn log under
`<data-dir>/logs/<agent>/`, one JSON line per hook:
`{ ts, delta_ms, agent, hook_type, payload, parsed }`. A new file starts at
each `turn.started`, and the file is renamed as it grows, e.g.
`claude_2026-11-25_14-03_42i-87s.log` (42 hooks over 87 s). The face
editor's Logs tab reads and replays these from
`bridge-server/logs/`, where `npm run dev` puts them.

### The bundle

`npm run bundle` builds `dist/bundle/bridge.mjs`: the bridge and its
dependencies in one file that runs on a bare Node 20+, the dashboard in
`dist/bundle/dashboard/`, and the bundled packages' licences in
`dist/bundle/licenses/`. The Sultana app embeds it. The bundle is for local
mode: it leaves out `firebase-admin` and the dashboard's Firebase sign-in
code, which only a hosted bridge uses. It does carry the face preset routes
and compiler, which a local bridge never runs, but not
`presets/builtin.json`.

## Buses

A **bus** is one stream of events with its own subscribers and its own
memory: active sessions and pending permissions. Publishing to a bus reaches
only the clients following that bus.

A local bridge has exactly one bus, called `local`. Requests needn't name
it, and a `?bus=` on one is ignored, so the same client works against either
kind of bridge.

A hosted bridge has one per account and bus ID. Bus-scoped HTTP routes must
name one (`?bus=<id>`, else `400 bus_required`; `404 bus_not_found` if the
account has no such bus). A WebSocket that names no bus, or one that isn't
there, still connects but follows nothing until it sends `subscribe`. One
WebSocket follows one bus at a time. Buses live in memory, so a hosted bridge
must be a single process, and a restart forgets sessions and pending
permissions. So does ten minutes with no client following a hosted bus and
nothing published to it: the bus's memory is dropped until it is next used
(the bus itself, a record in the account, stays).

Everything published goes through `publishEvents` in `publish.ts`, whichever
door it came in by, so sessions and permissions are tracked the same way for
hooks, `/hooksRaw` and WebSocket clients.

## Relaying to a hosted bridge

```bash
BRIDGE_TOKEN=... BRIDGE_UPSTREAM_KEY=sdk_... \
  node dist/index.js --upstream https://sultanabridge.of.glass --upstream-bus bus_abc123
```

A local bridge started like this keeps a WebSocket open to the hosted bridge
and sends up every agent event it publishes (as `emit_agent_event`), so robots
following that bus anywhere see this machine's agents. It is still the local
bridge that receives the hooks: agents are set up exactly as without a relay.

- Only agent events go up, plus raw hook payloads with `--upstream-raw`.
  Commands posted to the local bridge (`/api/raw/*`) stay local.
- Nothing comes back down, and nothing is queued: events that happen while
  the connection is down are dropped.
- `GET /api/relay` reports `{ state, url, bus, raw, error?, sent }`, where
  `state` is `off`, `connecting`, `connected`, `unauthorized` (bad key),
  `bus_not_found` or `waiting` (retrying).

The Sultana app does this for you: Settings ▸ Bridge ▸ Sultana cloud.

## Raw hook payloads

A subscriber that asks for them (`?raw=1` on `/ws`, or `raw: true` in
`subscribe`) is also sent each hook's whole payload as a `raw_hook` frame.
They hold prompts, file contents and command output, and can be megabytes.

- A local bridge offers every payload it receives to such subscribers.
- A relay sends them up only with `--upstream-raw`.
- A hosted bridge passes one on only when the sender asked: a relay with
  `--upstream-raw`, or a hook POST with `?raw=1`. It stores nothing.
- A hosted bridge caps a payload at 1 MB. A larger one arrives with `payload`
  left out and `truncated_bytes` set.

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
| Claude Code | the `sultana` plugin's HTTP hooks ([`sultana-app/common/claude-plugin/`](../sultana-app/common/claude-plugin/README.md)) | [CLAUDE_CODE.md](../docs/getting-started/CLAUDE_CODE.md) |
| Codex CLI | `forwarders/codex-hook-forward.mjs` | [CODEX.md](../docs/getting-started/CODEX.md) |
| Cursor | `forwarders/cursor-hook-forward.mjs` | [CURSOR.md](../docs/getting-started/CURSOR.md) |
| OpenCode | `forwarders/opencode-bridge-plugin.js` | [OPENCODE.md](../docs/getting-started/OPENCODE.md) |

Claude Code's hooks don't carry the text Claude writes between tool calls.
For `/hooks/claude`, a local bridge reads it from the session transcript
(`transcript_path`) on `PostToolUse` and `Stop` (`transcript.ts`). That only
works with the bridge on the same machine as Claude Code, and a hosted
bridge never does it; for a bridge elsewhere,
`forwarders/claude-hook-forward.mjs` reads the transcript on Claude's side
instead.

An agent name the bridge doesn't know is accepted (`204`) and its session is
tracked, but it produces no `agent_event`.

## HTTP API

Every endpoint except `GET /api/health`, `GET /api/config`, the dashboard's
files and (hosted) the device's half of pairing needs a credential, as
`Authorization: Bearer <credential>` or `X-Bridge-Token: <credential>`:

| Credential | Where | What it allows |
|---|---|---|
| `BRIDGE_TOKEN` | local mode | Everything. |
| A device key (`sdk_…`) | hosted mode | Publish, subscribe and send commands on any bus in its account; list buses. Not manage them. |
| A person's sign-in token | hosted mode | All of that, and create, rename and delete buses and devices. |

One exception, **in local mode only**: `POST /hooks/<agent>` from this
machine is accepted without a token if it is `Content-Type: application/json`
and has no `Origin` header (`isTrustedLocalHook` in `auth.ts`). So hooks from
Claude Code's plugin and the forwarders need no setup, and web pages open in
a browser can't forge hooks. `/hooksRaw/*` always needs the token.

Responses carry `Access-Control-Allow-Origin: *` so pages on other origins
can call the API with a credential. That is safe only because credentials
are sent in a header by the caller's own code; nothing trusts a cookie. A
missing or wrong credential gets `401 {"error":"unauthorized"}`; an unknown
route `404 {"error":"not_found"}`. Hook bodies are limited to 16 MB (4 MB
hosted); other bodies to 256 KB.

Routes marked **bus** act on one bus: see [Buses](#buses).

| Method | Path | Body → response |
|---|---|---|
| GET | `/api/health` | `{ ok, version, mode, uptime_seconds, agents }`. No token. |
| GET | `/api/config` | `{ version, mode, auth, firebase? }`: what the dashboard needs before sign-in. No token. |
| GET | `/api/me` | Who the credential is: `{ mode, account, kind, manage, device_id?, device? }`. |
| POST | `/hooks/:agent` | **bus.** A hook, in either shape above → `204`. `400 hook_type_required` if it has neither `hook_type` nor `hook_event_name`. On a hosted bridge, `?raw=1` also passes the payload on as a `raw_hook`. |
| POST | `/hooksRaw/:agent` | **bus.** Already-classified events, `{ events: [{ event, session_id?, turn_id? }] }` → `204`. Each is broadcast as an `agent_event` from `:agent` (`session_id` defaults to `debug`), with sessions and pending permissions tracked as for real hooks. The pretend agent on a bus's page of the dashboard uses it. |
| POST | `/api/messages` | **bus.** `{ content, chat_id?, meta? }` → `{ chat_id, status: "forwarded" }`. Appended to the chat log and broadcast as `inbound_message`. Nothing delivers it to an agent. |
| GET | `/api/messages/:chat_id` | **bus.** `{ chat_id, messages }` |
| GET | `/api/state` | **bus.** `{ chats, pending_permissions, uptime_seconds }` |
| GET | `/api/sessions` | **bus.** `{ session_ids }`: sessions with a hook in the last 10 minutes and no session end since. |
| GET | `/api/clients` | **bus.** `{ clients: [{ client_id, device_id?, address, user_agent, connected_at, bus, state? }] }`: who's following the bus. A robot's User-Agent is `arduino-WebSocket-Client`; `state` is its last `device.state`. On a hosted bridge with no bus named: every connection of the account. |
| POST | `/api/clients/:id/send` | Any JSON object with a `type` → `{ ok, delivered }`: sent to that one client only. `:id` is a `client_id`, or on a hosted bridge a `device_id`. `409 offline` if it isn't connected. |
| GET | `/api/permissions` | **bus.** Pending permission requests: `[{ request_id, activity?, description?, opened_at }]` |
| POST | `/api/permissions/:id` | **bus.** `{ behavior: "allow" \| "deny" }` → `{ request_id, behavior, applied, note }`. See [below](#note-on-permission-verdicts). |
| GET | `/api/buses` | `{ buses: [{ id, name, created_at }] }`. A local bridge lists its one bus, `local`. On a hosted bridge, a person's first call makes their account, with a bus called Main. |
| POST | `/api/ws-ticket` | `{ ticket, expires_in }`: a single-use ticket for opening a WebSocket (`/ws?ticket=…`), so a browser needn't put its credential in an address. |
| GET | `/api/relay` | Where this bridge's relay stands: see [Relaying](#relaying-to-a-hosted-bridge). |
| GET | `/api/raw/capabilities` | A catalogue of the `/api/raw/*` routes with example bodies. |
| POST | `/api/raw/*` | **bus.** Behaviour and config commands, broadcast to every WebSocket client on the bus (table below) → `{ ok: true }`. |

Hosted mode adds routes for accounts: see [Hosted mode](#hosted-mode).

Errors are `{ error: "<code>" }`. Beyond those in the table: `401
unauthorized`; `400 invalid_json`; `413 payload_too_large`; on a hosted
bridge `400 bus_required`, `404 bus_not_found`, `403 sign_in_required` (a
device key on a route only a signed-in person may use), `409 too_many_buses`
/ `too_many_devices`, and `429 rate_limited`; on a local bridge
`404 not_available_in_local_mode` for the pairing routes.

### Raw commands

These send one frame to every WebSocket client and do nothing else in the
bridge. They are the only way to broadcast verb and emotion commands: the
WebSocket rejects them from clients ([below](#client--server)). To send one
to a single client instead, use `POST /api/clients/:id/send`. What the
robot does with each is in [`docs/bridge/CONTROL.md`](../docs/bridge/CONTROL.md).

| Path | Body | Frame broadcast |
|---|---|---|
| `/api/raw/broadcast` | any JSON object | the object, verbatim |
| `/api/raw/verb/start` | `{ verb }` | `{ type: "startVerb", verb }` |
| `/api/raw/verb/clear` | `{}` | `{ type: "clearVerb" }` |
| `/api/raw/verb/overlay` | `{ verb, duration_ms?, after_verb? }` (≤ 120 000) | `{ type: "setOverlay", verb, duration_ms?, after_verb? }` |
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
| `/api/raw/config/sound` | `{ sound_volume?: 0…100, sound_muted?: boolean }` (at least one) | `{ type: "config_change", sound_volume?, sound_muted? }` |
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

Endpoint: `ws://127.0.0.1:8787/ws` (`wss://` on a hosted bridge), with the
credential in an `Authorization: Bearer` or `X-Bridge-Token` header, or as
`?token=<credential>`, or as a single-use `?ticket=` from
`POST /api/ws-ticket`. A wrong credential is refused at the upgrade with
`HTTP 401` (no WebSocket is opened); a hosted bridge answers `429` instead
when the account already has its limit of connections open, or after
repeated wrong credentials from one address. Any other path drops the
connection.

Query parameters:

| Parameter | Purpose |
|---|---|
| `bus=<id>` | The bus to follow. Ignored by a local bridge. |
| `raw=1` | Also send `raw_hook` frames. |
| `max_text=<n>` | Shorten every string in an `agent_event` to at most `n` characters. The robot asks for 1500: its WebSocket library drops the connection on a frame over 15 KB. |
| `listen=0` | Send this client none of the bus's traffic: it only publishes (the relay). |

The bridge pings every 30 s and drops a client that doesn't answer.

### Server → client

All frames are JSON objects with a `type`:

| `type` | Notes |
|---|---|
| `hello` | First frame: `{ client_id, server_version, mode, bus, device_id?, limits? }`. `bus` is `null` when the client follows nothing. |
| `subscribed` | `{ bus, raw, max_text }`: the reply to `subscribe`, and sent with `bus: null` if the bus is deleted. |
| `raw_hook` | `{ agent, ts, session_id?, hook_type, payload?, truncated_bytes?, device_id? }`: to clients that asked for raw payloads. |
| `device.set_bus` | `{ bus }`: sent to one device (through `POST /api/clients/:id/send`) to tell it which bus to follow. |
| `device.preset_changed` | Nothing else in it. Sent to a device when the [face preset](#face-presets) it was given is saved or deleted, or it is given another: it should ask again which to run. Hosted mode. |
| `active_sessions` | `{ session_ids }`: sent on connect, whenever the list changes, and in reply to `request_sessions`. |
| `agent_event` | An `AgentEventEnvelope` (below). |
| `permission_request` | `{ request_id, activity?, description?, opened_at }`, alongside the `permission.requested` `agent_event`. |
| `permission_resolved` | `{ request_id, behavior, by: "remote" }`, alongside a `permission.resolved` `agent_event`, or on its own from `POST /api/permissions/:id`. |
| `inbound_message` | `{ content, chat_id, client_id, meta? }`, from `POST /api/messages` or `send_message`. |
| `pong` | Reply to `ping`. |
| `error` | `{ message }`: `invalid_json`, `missing_type`, `unknown_type:<type>`, or the request's own error (`invalid_servo_position`, …). |
| `config_change`, `set_servo_position` | Relayed from a client (with `by` and `ts` added), or sent by `/api/raw/*`. |
| `startVerb`, `clearVerb`, `setOverlay`, `emotion.command` | From `/api/raw/*`. |
| anything | From `/api/raw/broadcast`. |

Each `agent_event` looks like:

```ts
{
  type: 'agent_event',
  agent: 'claude' | 'cursor' | 'codex' | 'opencode' | 'simulator',
  ts: number,          // ms since epoch: this bridge's clock, or the publisher's when it sent one (a relay)
  session_id?: string,
  turn_id?: string,
  event: AgentEvent,   // see docs/bridge/OBJECT_INTERFACE.md
  device_id?: string,  // hosted mode: the device that published it
}
```

### Client → server

These are the only types the bridge accepts; anything else gets
`unknown_type:<type>`:

```ts
{ type: "ping" }
{ type: "subscribe", bus?, raw?, max_text? }             // follow another bus; change what is sent
{ type: "device.state", ...anything }                    // a device describing itself (≤ 8 KB)
{ type: "request_sessions" }
{ type: "send_message", content, chat_id?, meta? }       // → inbound_message to everyone
{ type: "emit_agent_event", agent?, session_id?, turn_id?, ts?, event }   // the simulator, and relays
{ type: "emit_raw_hook", agent?, hook_type, session_id?, ts?, payload? }  // relays
{ type: "config_change", display_mode?: "face"|"text"|"debug", motors_disabled?: boolean,
  sound_volume?: 0..100, sound_muted?: boolean }
{ type: "set_servo_position", angle, duration_ms? }       // degrees, fractional; default 5000 ms
{ type: "permission_verdict", request_id, behavior: "allow"|"deny" }   // see known bugs
```

- `subscribe` moves the connection to another bus without reconnecting
  (`error` `bus_not_found` if it isn't there) and replies `subscribed`, then
  `active_sessions`.
- `device.state` is kept on the connection and shown by `GET /api/clients`
  and the dashboard. The robot sends `{ name, kind: "robot", model, fw, bus,
  display_mode, motors_disabled }`, and with a speaker
  `sound_volume` and `sound_muted`.
- A client following no bus may only send `ping`, `subscribe` and
  `device.state`; anything else gets `error` `no_bus`.
- `emit_agent_event` broadcasts `event` as an `agent_event` (any `agent`
  other than the five names becomes `simulator`), tracking its session and
  pending permissions exactly as a hook does. A `ts` within five minutes of
  the bridge's clock is kept.
- `config_change` takes any of its fields, and is relayed as given (the
  volume rounded to a whole number).
- Verb and emotion commands (`startVerb`, `clearVerb`, `setOverlay`,
  `emotion.command`) are rejected as `unknown_type`; send them with
  `POST /api/raw/*`.

Known bugs:

- **`permission_verdict` has no effect.** The bridge accepts it and puts it
  on its internal bus, but nothing listens: no state changes and nothing is
  broadcast. Use `POST /api/permissions/:id`.

## Smoke test

1. Start a bridge on a spare port (the Sultana app's bridge usually holds
   8787):
   ```bash
   cd bridge-server
   npm run build
   BRIDGE_TOKEN=test node dist/index.js --port 8797
   ```
2. Watch the stream. Either record it (needs Node 22+):
   ```bash
   BRIDGE_TOKEN=test node scripts/record-ws.mjs /tmp/smoke.jsonl --url ws://127.0.0.1:8797/ws
   tail -f /tmp/smoke.jsonl     # in another terminal
   ```
   or open the bridge's own dashboard at
   `http://127.0.0.1:8797/#token=test` and look at **This bridge**.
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

## Tests and trying things

```bash
npm test
```

builds the server and runs `test/*.test.mjs`. Most start real bridges on
free ports with a clean environment and talk to them over HTTP and
WebSocket: buses kept apart, one account unable to reach another's, hosted
mode ignoring loopback trust and transcript paths, pairing, revoking, the
relay. They use the file-backed accounts.

```bash
npm run test:firebase
```

runs `test/firebase.test.mjs`, the same kind of test with the Firebase-backed
accounts, inside the Firebase Auth and Firestore emulators (ports in
`firebase.json`). It needs the `firebase` CLI and a Java runtime, touches no
real project, and is skipped by `npm test`.

`test/preset-routes.test.mjs` covers face presets on a hosted bridge: who
may reach one, versions, the limits, what a device is given and what it is
told.

`test/presets.test.mjs` starts no bridge. It checks the rules a face preset
must keep (`src/presets/validate.ts`) and the blob a preset compiles to
(`src/presets/blob.ts`), against the firmware's own files: the built-in
preset must compile to exactly
`robot/sultana-bot-v4/host/fixtures/builtin.blob`, and where the firmware's
host build is there (`make` in `robot/sultana-bot-v4/host`), 300 random
presets the validator accepts are each given to the firmware's loader. If
the first fails after the built-in preset changed, run `make golden` in both
robots' `host/` folders. It also checks that each robot's
`BuiltinPreset.generated.h` is what `presets/builtin.json` gives
(`src/presets/header.ts`): if that fails, run `npm run builtin`. The layout
is in [`docs/firmware/PRESET_BLOB.md`](../docs/firmware/PRESET_BLOB.md).

`test/editor-document.test.mjs` bundles the Face Editor's own rules
(`dashboard/src/preset-document/`, the engine's changes to a preset) and
runs them against the validator, the compiler and, where it is built, the
firmware's loader: what the editor saves, the bridge takes.

```bash
npm run build
node scripts/dev-bridges.mjs          # add --raw to relay raw payloads too
```

runs a throwaway pair that touches neither 8787 nor your settings: a hosted
bridge on 8798 with a made-up account (kept in `.dev/accounts.json`,
gitignored), and a local bridge on 8797 relaying to it. It prints the
sign-in token and device keys, and makes a face preset that it gives to the
robot. `.claude/launch.json` has it as `bridge-dev`. With `--lan`
(`bridge-dev-lan`) both listen on every interface, so that a real robot on
the same network can be pointed at the hosted one:
[`docs/firmware/STORED_PRESETS.md`](../docs/firmware/STORED_PRESETS.md#serial-commands)
says how, and how to put the robot back afterwards.

```bash
node scripts/fake-robot.mjs --url http://127.0.0.1:8798 --key sdk_dev_robot --bus bus_main
node scripts/fake-robot.mjs --url http://127.0.0.1:8798 --pair
```

stands in for a robot: it pairs from a code, follows a bus, reports its
settings and obeys the dashboard, printing what it receives. On a hosted
bridge it also asks which face preset to run, on connecting and whenever it
is told one changed, downloads it, checks the blob's length and checksum,
and reports what it runs. `--refuse-presets` makes it report every download
as one it could not use.

## The dashboard

The bridge's site: a static web app (`dashboard/`, React) that the bridge
serves at `/`. It needs a credential. On a local bridge that is the bridge
token: the Sultana app's Open Dashboard hands it over in the address's
fragment (`/#token=…`), which the page removes from the address at once; or
paste it. On a hosted bridge you sign in.

| Page | Path | What it is |
|---|---|---|
| Home | `/` | Sultana herself, on the built-in face: acting out a pretend turn, or mirroring a real one as soon as an agent publishes to the bus being watched (a local bridge's one bus; on a hosted bridge the bus last opened in that browser, else the first). |
| Buses | `/buses`, `/bus/:id` | Hosted. The list, and each bus: its live events, what is connected, the sessions heard from, rename and delete. |
| This bridge | `/bridge` | Local. The same page for the one bus. |
| Devices | `/devices`, `/device/:id`, `/pair?code=` | Hosted: the list, adding a robot or a computer by its code, making a key for a machine or tool; and each device: the bus it follows, its face preset, a robot's settings, rename and remove. Local: `/device/:client` for a connected robot's settings. |
| Face Editor | `/face`, `/face/general`, `/face/emotions`, `/face/verbs`, `/face/triggers`, `/face/colours` | Hosted. The account's [face presets](#face-presets), and what is in each: see [The Face Editor](#the-face-editor). |

A bus's page can be driven by hand (**Drive this bus by hand…**): a pretend
agent that publishes a session, turns, activities and a permission request
(`POST /hooksRaw/simulator`), nudges and holds on the mood, and any JSON
message (`/api/raw/…`). These go to everything following the bus.

Robot settings are sent to that one robot (`POST /api/clients/:id/send`) and
stored on the robot. The page shows what the robot last reported in
`device.state`; firmware that doesn't report shows what was last set there.
A device's face preset is chosen on its page (`PATCH /api/devices/:id`); the
page shows what the device says it is running, and any version it refused.

### The Face Editor

The header's second row is the editor's: which preset is open, its pages,
and Save. One preset at a time is loaded into a face engine in the page
(`dashboard/src/editor/session.ts`), which every page shares, so an edit made
on one page is still there on the next. Nothing reaches the bridge or a
device until **Save**, which sends the whole document with the version the
edit began from (`PUT /api/presets/:id`); the bridge makes the next version
and tells the devices wearing the preset, which fetch it. The built-in can
be opened and changed but not saved over: its Save keeps the changes as a
new preset.

| Page | What it edits |
|---|---|
| Preset | Nothing in the preset: its name, which devices wear it, its versions (and going back to one), a copy, a JSON export, deleting it. |
| General | The resting emotion, how the mood moves and settles, which emotions breathe, frame timing, and each emotion's and verb's blinking, bobbing and gaze. |
| Emotions | Where each emotion sits on the mood map and its face and arm values. Add, rename, remove. |
| Verbs | Each verb's keyframes and notes. Add, rename, remove. |
| Triggers | Which verb the firmware's nine triggers each play (or none), the strain delay, and how long a verb played once lasts. |
| Colours | Background and foreground, and every emotion's ring colour side by side. |

Leaving the editor with unsaved changes asks first. If the preset was saved
somewhere else meanwhile, Save says so and keeps what is in the page; saving
again puts it on top as the next version, and the other save stays among
the versions. The Emotions and Verbs pages can also drive whatever follows a
bus (`/api/raw/…`) as their buttons are pressed: that moves the face a device
already has, and is not a preview of unsaved changes.

A preset's names are its own: the editor requires no particular emotion or
verb, only that the resting emotion exists and that each trigger's verb
does. What each page edits is described more fully in
[`docs/FACE_PRESETS.md`](../docs/FACE_PRESETS.md).

How it is built (`scripts/build-dashboard.mjs`):

- The pages are bundled by esbuild. The styles are Tailwind
  (`dashboard/tailwind.config.cjs`, `dashboard/src/site.css`): a dark theme
  whose colours are the `face.*` tokens. The
  pieces every page is made of are in `dashboard/src/ui.tsx`. The header has
  two rows: the second belongs to the page showing, which fills it with
  `<SubHeader>`.
- The font is Inter, bundled (`@fontsource-variable/inter`, latin only), so
  no page asks a font service for it.
- `dashboard/src/face-engine/` is the TypeScript port of the firmware's face
  code, which the home page and the Face Editor draw with (its README lists
  the files). It holds no face data of its own: an engine is made from a
  preset (`createFrameController`), the home page's from the bridge's
  `presets/builtin.json` and the editor's from the preset it opened.
- `dashboard/src/editor/` is the Face Editor's pages and panels, with their
  helpers in `editor/lib/`. `dashboard/src/preset-document/` turns a stored
  document into the state the editor changes and back, with the editor's
  own checks. `dashboard/public/verb-synth.worklet.js`, the robot's synth
  for the sound preview, is copied into the built site, where the page
  loads it by address.
- `--local` (the build the desktop apps carry) leaves out the Firebase
  sign-in code and the Face Editor, neither of which a local bridge uses.
- `npx tsc -p dashboard --noEmit` type-checks the site (`npm run build` does
  not).

## Hosted mode

```bash
BRIDGE_MODE=hosted BRIDGE_BEHIND_PROXY=1 PORT=8080 node dist/index.js
```

Run it as **one** long-lived process (buses are in memory) behind something
that terminates TLS and passes WebSockets through. It listens on `0.0.0.0`
and `PORT`. `GET /api/health` is the health check.

### Accounts

| `--auth` | People sign in with | Buses, devices and keys are kept in |
|---|---|---|
| `firebase` (default) | Firebase Auth (Google, or an emailed link) | Firestore |
| `file` | a token from the file | a JSON file |

**Firebase.** The server uses the admin SDK, with the first credential that
applies: `FIREBASE_SERVICE_ACCOUNT` (the service account key),
`GOOGLE_APPLICATION_CREDENTIALS` (a path to the key file), or on
Google Cloud the host's own identity. `FIREBASE_PROJECT_ID` names the project
when the credential doesn't. `FIREBASE_WEB_CONFIG` is the project's *web app*
config, which the server hands to the dashboard; it is not a secret.

Both JSON values are encoded for the environment, the service account key
in base64: the formats, a command that produces the key's, and the Firebase
console steps are in [`docs/HOSTING.md`](../docs/HOSTING.md#firebase). The
parsing is [`src/env-json.ts`](src/env-json.ts). Only the server
touches Firestore, so deploy [`firestore.rules`](firestore.rules), which
denies everything else. With `FIRESTORE_EMULATOR_HOST` and
`FIREBASE_AUTH_EMULATOR_HOST` set, the SDK uses the local emulators and needs
no credential.

```
accounts/{uid}                      created_at
accounts/{uid}/buses/{busId}        name, created_at
accounts/{uid}/devices/{deviceId}   name, kind, model, created_at, last_seen_at, last_bus, key_hash
device_keys/{sha256 of the key}     uid, device_id
```

**File.** For development, tests, and a server only you use:

```json
{ "accounts": { "me": {
    "user_tokens": ["a long random string"],
    "buses":   [{ "id": "bus_main", "name": "Main" }],
    "devices": [{ "id": "dev_robot", "name": "Robot", "kind": "robot", "key": "sdk_..." }]
} } }
```

A `user_tokens` entry stands in for a sign-in: paste it into the dashboard.
Changes made through the API are written back to the file, with every device
key replaced by its hash.

### Devices and keys

A **device** is anything that connects with a key: a robot, a Mac running
the Sultana app, another machine running an agent, a tool such as the face
editor. A key is `sdk_` and 48 hex digits, belongs to one device, and is
valid for every bus in the account: which bus a device uses is said per
request, not fixed by the key. Keys are stored only as SHA-256 hashes.
Removing a device stops its key at once and closes its connections (close
code 4001).

### Account routes

| Method | Path | Who | Body → response |
|---|---|---|---|
| POST | `/api/buses` | person | `{ name }` → `{ bus }` |
| PATCH | `/api/buses/:id` | person | `{ name }` → `{ bus }` |
| DELETE | `/api/buses/:id` | person | → `{ ok }`. Clients following it are sent `subscribed` with `bus: null`. |
| GET | `/api/devices` | person | `{ devices: [{ id, name, kind, model?, created_at, last_seen_at?, last_bus?, online, bus, client_id?, address?, state?, preset?, preset_running?, preset_error? }] }`. The last three are [face presets](#face-presets). |
| POST | `/api/devices` | person | `{ name, kind: "agent" \| "tool" \| "robot" \| "app" }` → `{ device, key }`. The key is shown this once. |
| PATCH | `/api/devices/:id` | person | `{ name }` → `{ device }`. Or `{ preset }`, to give it a face preset: a preset's ID, or `null` or `"builtin"` for the built-in (404 `preset_not_found` otherwise). The device is told. |
| DELETE | `/api/devices/:id` | person | → `{ ok }` |
| POST | `/api/pair/start` | no credential | `{ kind?, model?, name? }` → `{ pairing_id, user_code, expires_in, interval }` |
| POST | `/api/pair/poll` | no credential | `{ pairing_id }` → `202 { status: "pending" }`, `200 { status: "claimed", device_id, key, bus, name }` (once), or `410` |
| GET | `/api/pair/lookup?code=` | person | → `{ kind, model?, name? }` |
| POST | `/api/pair/claim` | person | `{ user_code, name?, bus? }` → `{ device, bus }` |

### Face presets

A **face preset** is everything the Face Editor produces: the emotions,
verbs, sounds, colours, tuning, and which verb each of the firmware's
triggers plays. An account keeps up to 20 (512 KB each) and gives one to each
device; a device given none runs the **built-in** preset compiled into its
firmware. What a preset holds, and how the built-in is changed, is in
[`docs/FACE_PRESETS.md`](../docs/FACE_PRESETS.md). Only a hosted
bridge keeps presets: on a local one every route here answers 404
`not_available_in_local_mode`.

A preset has an ID (`fp_` and ten characters), a name and a **version**
that starts at 1. Every save that changes something is the next version, and
every version is kept. Content is checked before it is stored
(`src/presets/validate.ts`): what the firmware's loader would refuse is
answered 400 `invalid_preset` with a `reason`.

For a signed-in person:

| Method | Path | Body → response |
|---|---|---|
| GET | `/api/presets` | → `{ presets: [{ id, name, version, content_hash, created_at, updated_at, devices }], builtin: { id: "builtin", name, version: 0, builtin: true, devices }, max }`. `devices` are the IDs of the devices given it. |
| POST | `/api/presets` | `{ name?, copy_of?, content? }` → `{ preset }`. The content given, else a copy of preset `copy_of`, else a copy of the built-in. 409 `too_many_presets` at the limit. |
| GET | `/api/presets/builtin` | → `{ preset, content }`: the built-in, which cannot be changed. |
| GET | `/api/presets/:id` | → `{ preset, content }` |
| PUT | `/api/presets/:id` | `{ base_version, content }` → `{ preset, changed, devices }`. `base_version` is the version the edit began from: if that is no longer the newest, 409 `{ error: "stale", preset }` and nothing is saved. Content equal to the newest version's saves nothing (`changed: false`). Otherwise the next version, and `devices` are the ones told. 413 over the size limit. |
| PATCH | `/api/presets/:id` | `{ name }` → `{ preset }`. A name is not a version. |
| DELETE | `/api/presets/:id` | → `{ ok, devices }`. Every version goes. The devices given it are back on the built-in, and told. |
| GET | `/api/presets/:id/versions` | → `{ versions: [{ version, saved_at }] }` |
| GET | `/api/presets/:id/versions/:n` | → `{ preset, version, content }` |
| POST | `/api/presets/:id/restore` | `{ version }` → as PUT: that version's content saved again as the newest. Versions only go up. |

For a device, with its key (a person's token is refused, 403
`device_key_required`):

| Method | Path | Body → response |
|---|---|---|
| POST | `/api/device/preset/check` | `{ format, running?: { id, version }, failed?: { id, version, reason } }` → `{ preset: null }` for the built-in, or `{ preset: { id, name, version, format, size, crc32 } }`. `format` is the [blob layout](../docs/firmware/PRESET_BLOB.md) the device reads. `running` and `failed` are kept on the device's record as `preset_running` and `preset_error` (each with `at`), for the person to see. An error is only ever about the preset the device is given: one reported about any other is not kept, and the error is cleared when the device is given something else, or next reports running what it was given with nothing refused. 409 `format_not_supported` if the bridge cannot write that layout, 409 `preset_invalid` if the stored preset no longer compiles: either way the device keeps what it has. |
| GET | `/api/device/preset/blob?format=N` | → the preset compiled for that layout (`application/octet-stream`, with `X-Preset-Id` and `X-Preset-Version`), exactly `size` bytes with the checksum `crc32` that the check gave. 404 `no_preset` on the built-in: that is already in the firmware. |

A device is never sent a preset. It asks when it starts, downloads if the
answer is a different preset from the one it runs or a newer version of it,
and reports with another check. A device that is connected when its preset
changes is sent `{ "type": "device.preset_changed" }`, which carries nothing
to trust: it answers by asking again.

```bash
API=http://127.0.0.1:8798; AUTH='Authorization: Bearer dev-user-token'
curl -s -H "$AUTH" $API/api/presets                                  # the list
curl -s -H "$AUTH" -X POST $API/api/presets -d '{"name":"Mine"}'     # a copy of the built-in
curl -s -H "$AUTH" -X PATCH $API/api/devices/dev_robot -d '{"preset":"fp_…"}'
curl -s -H 'Authorization: Bearer sdk_dev_robot' "$API/api/device/preset/blob?format=1" -o mine.blob
```

The built-in preset the bridge hands out is `presets/builtin.json`. It is
the source of the built-in: `npm run builtin` (`scripts/builtin-preset.mjs`)
writes the firmware's copy of it, `src/face/BuiltinPreset.generated.h` in
both robots, and given a preset exported from the Face Editor makes that the
built-in first
([`docs/FACE_PRESETS.md`](../docs/FACE_PRESETS.md#changing-the-built-in)).
It is read when first asked for, and is not part of
[the bundle](#the-bundle).

### Pairing

How a device with no keyboard gets its key without anyone typing one:

1. The device calls `/api/pair/start` and gets a `pairing_id`, which it keeps
   to itself, and a `user_code` such as `K7QX-4MXR`, which it shows.
2. A signed-in person enters the code in the dashboard (the Mac app opens
   `/pair?code=…` for them), names the device and picks a bus. The dashboard
   calls `/api/pair/claim`.
3. The device, polling `/api/pair/poll` every `interval` seconds, receives
   its device ID, key and bus, once.

A code lasts ten minutes. Pairings are kept in memory, so a restart loses
the ones under way.

### What hosted mode does differently

- **No trust for local requests.** Behind a reverse proxy every request
  arrives from `127.0.0.1`, so the local-hook exception would let anyone in.
  Hosted mode never applies it.
- **No transcript reading.** `transcript.ts` opens the path a hook names; on
  a hosted bridge whoever sent the request chose that path.
- **No turn logs**, and payloads never go in the server log.
- **Limits** (`limits.ts`): per account 10 buses, 20 devices, 20 face
  presets of 512 KB each and 20
  WebSocket connections; 50 messages a second per connection; 200 hook POSTs
  a second per account; 4 MB per hook POST; raw payloads over 1 MB passed on without their contents; pairing and
  failed sign-ins rate-limited by address.

## Security

Local mode:

- **Bind address.** The default `127.0.0.1` keeps the bridge to this
  machine. With `0.0.0.0`, anyone who can reach the port and has the token
  can read the event stream and drive the robot, so only do it on a network
  you trust.
- **Local hooks.** Any process on this machine can post hooks without the
  token (JSON, no `Origin`). Browsers can't: they send `Origin` on
  cross-origin posts and can't send JSON cross-origin without a preflight.
- **Don't expose a local-mode bridge to the internet.** Relay to a hosted
  bridge instead, or use SSH, WireGuard or Tailscale.
- **Changing the token.** Restart the bridge with the new one, and give it
  to every client (robots keep theirs from their setup portal).

Hosted mode:

- **A key opens the whole account.** Any device key can read and command
  every bus in its account. The model is one person per account; remove a
  lost device in the dashboard.
- **What passes through.** Agent events carry prompts, the agent's text and
  short summaries of tool calls. The server relays them and stores none of
  it. Raw hook payloads, which carry file contents and command output, go up
  only when the sender asks.
- **Always behind TLS**, with `--behind-proxy` so rate limits see real
  addresses.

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
  token. A hosted bridge always needs a device key.
- **`400 bus_required`.** A hosted bridge has many buses: add `?bus=<id>`
  (the forwarders take `BRIDGE_BUS`).
- **The relay says `unauthorized` or `bus_not_found`.** The key isn't one of
  the hosted bridge's device keys, or the bus isn't in that key's account.
- **The robot doesn't connect.** Bind `0.0.0.0`, and check the robot has
  this bridge's port and token. The robot looks for the bridge only at boot
  (its last known host, then a sweep of its /24), so restart it after
  starting the bridge.
