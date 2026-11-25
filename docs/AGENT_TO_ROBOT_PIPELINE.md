# Agent → Robot Pipeline

End-to-end tour of how a single keystroke inside Claude Code (or Codex /
Cursor / OpenCode) eventually moves a servo and changes a face on the
240×240 GC9A01 panel, and the same face in the Sultana Mac app. Read this
first if you want a single mental model of the whole system; the per-layer
docs go deeper on each stage.

```
   ┌──────────────┐  Claude Code: plugin HTTP hook ┌──────────────────┐
   │  Agent CLI   │ ─────────────────────────────► │      bridge      │
   │ (Claude/...) │  others: forwarder or plugin   │  (Node HTTP+WS)  │
   └──────────────┘ ─────────────────────────────► └────────┬─────────┘
                       POST /hooks/<agent>                   │
                                                    parse → AgentEvent
                                                             │
                                                         bus.emit
                                                  ┌──────────┴──────────┐
                                                  ▼                     ▼
                                                ws.ts              firebase.ts
                                             (broadcast)        (RTDB mirror, opt)
                                                  │
                                              WS frames
                          ┌───────────────────────┴───────────────┐
                          │                                       ▼
                          │                         ┌──────────────────────────┐
                          │                         │ Sultana app (macOS)      │
                          │                         │ SultanaCore: the same    │
                          │                         │ firmware code, built for │
                          │                         │ the desktop              │
                          │                         └──────────────────────────┘
                          ▼
   ┌────────────────────────────────────────────────────────────┐
   │ ESP32-S3 (robot/sultana-bot-v3/)                           │
   │                                                            │
   │ boot: BridgeDiscovery finds the bridge                     │
   │                                                            │
   │ BridgeClient ──► EventRouter::onBridgeMessage              │
   │                                                            │
   │   dispatch ordering:                                       │
   │     1) raw behaviour commands                              │
   │     2) AgentEvents (semantic agent_event)                  │
   │     3) BridgeControl (palette/mode/servo)                  │
   │                                                            │
   │ ┌─────────────── behaviour ───────────────┐                │
   │ ▼                                         ▼                │
   │ VerbSystem                            EmotionSystem        │
   │ │                                         │                │
   │ └──────────────► SceneContextFill ◄───────┘                │
   │                 (effective Expression)                     │
   │                                                            │
   │ ┌──────────────── outputs ────────────────┐                │
   │ ▼                                         ▼                │
   │ MotionBehaviors(Expression)   Face::FrameController(ctx)   │
   │ │                                         │                │
   │ Motion (servo)               Display (TFT sprite + DMA)    │
   └────────────────────────────────────────────────────────────┘
```

---

## Stage 1 — Agent CLI fires a hook

Each agent CLI exposes a lifecycle hook system that runs something for
events like "tool about to execute", "user submitted a prompt", "session
ended". The bridge does **not** integrate with any agent's native API; it
only consumes hooks. That's deliberate — anything that can fire a hook can
drive the robot.

| Agent       | Hook mechanism                          | Wiring                                   |
|-------------|-----------------------------------------|------------------------------------------|
| Claude Code | HTTP hooks in the `sultana` plugin ([`hooks.json`](../sultana-app/common/claude-plugin/hooks/hooks.json)); `SessionStart` can't be an HTTP hook, so it runs `curl` in the background | installed from the Sultana app, or Claude Code's plugin marketplace ([CLAUDE_CODE.md](getting-started/CLAUDE_CODE.md)) |
| Codex CLI   | `~/.codex/hooks.json` — `command` per event | [CODEX.md](getting-started/CODEX.md) |
| Cursor      | `~/.cursor/hooks.json` — `command` per event | [CURSOR.md](getting-started/CURSOR.md) |
| OpenCode    | JS plugin in `~/.config/opencode/plugins/` | [OPENCODE.md](getting-started/OPENCODE.md) |

## Stage 2 — The hook reaches the bridge

**Claude Code** posts the hook's own JSON straight to
`http://127.0.0.1:8787/hooks/claude`; the JSON names the hook in
`hook_event_name`. There's no token and no script: the bridge accepts hooks
from this machine without a token if they're JSON with no `Origin` header
(`isTrustedLocalHook` in `auth.ts`), which browsers can't forge. Each hook
has a 2 s timeout, and if the bridge isn't running the connection is
refused at once and Claude carries on.

**Codex, Cursor and OpenCode** go through the forwarders in
[`sultana-app/common/bridge/forwarders/`](../sultana-app/common/bridge/forwarders/README.md):
two small Node scripts that read the hook from stdin, and a plugin that
runs inside OpenCode. Each wraps the hook as `{ hook_type, payload }` and
POSTs it to `/hooks/<agent>`, adding `Authorization: Bearer $BRIDGE_TOKEN`
only when a token is set, which only a bridge on another machine needs.
They're **fire-and-forget** with a 500 ms abort
(`BRIDGE_HOOK_TIMEOUT_MS`), so a down or slow bridge never holds up the
agent's turn.

The fourth forwarder, `claude-hook-forward.mjs`, is for Claude Code with
the bridge on another machine, which the plugin can't reach.

## Stage 3 — Bridge parses the hook into an AgentEvent

`sultana-app/common/bridge/src/http.ts` receives the POST. The agent name in
the URL selects a parser from `sultana-app/common/bridge/src/adapters/`:

```
http.ts  →  getParser(agent).parse({ hook_type, payload })  →  ParsedEvent[]
```

Claude's hooks don't carry the text Claude writes between tool calls, so
for `/hooks/claude` the bridge first reads it from the session transcript
(`transcript_path`, `transcript.ts`) on `PostToolUse` and `Stop`, and
attaches whatever was written since the last read. The adapter turns it
into `thinking` events and, on `Stop`, the final `message.assistant`.

Each parser is a thin translation layer that turns the agent-native hook
into zero, one, or several entries from a single shared vocabulary —
the **AgentEvent** discriminated union defined in
`sultana-app/common/bridge/src/agent-event.ts`. Kinds include:

```
session.started / session.ended
turn.started   / turn.ended
message.user   / message.assistant   / thinking
activity.started / activity.finished / activity.failed
permission.requested / permission.resolved
todo.updated
subagent.started / subagent.finished
agent.question
context.compacting
notification
unknown
```

Tool calls collapse onto a small `ActivityKind` enum
(`file.read`, `file.write`, `shell.exec`, `search.code`, `web.fetch`,
`mcp.call`, …) via `sultana-app/common/bridge/src/activity-classify.ts`. A
`PreToolUse{ tool_name: "Read" }` from Claude and a
`tool.execute.before{ tool: "read" }` from OpenCode both become the same
`{ kind: 'activity.started', activity: { kind: 'file.read', tool: ..., summary: ... } }`.

The full per-agent translation table is
[`bridge/HOOK_MAPPING.md`](bridge/HOOK_MAPPING.md). The vocabulary spec is
[`bridge/OBJECT_INTERFACE.md`](bridge/OBJECT_INTERFACE.md).

## Stage 4 — Envelope onto the in-process bus

http.ts wraps each ParsedEvent into an `AgentEventEnvelope`:

```ts
{
  type: 'agent_event',
  agent: 'claude' | 'cursor' | 'codex' | 'opencode' | 'simulator',
  ts: <ms since epoch>,
  session_id?: string,
  turn_id?: string,
  event: AgentEvent,
}
```

…and emits it on the in-process bus (`sultana-app/common/bridge/src/bus.ts`).
Two subscribers are attached at startup:

- **`ws.ts`** — broadcasts the envelope verbatim to every connected
  WebSocket client.
- **`firebase.ts`** — optional RTDB mirror. Off unless `BRIDGE_DATABASE_URL`
  + `BRIDGE_AGENT_ID` are set.

http.ts also keeps `state.ts`, the in-memory store behind the `/api/*`
endpoints, up to date as it goes: every hook marks its session active
(a change goes out as an `active_sessions` frame), and permission events
add or remove pending entries and go out as separate `permission_request`
/ `permission_resolved` frames as well as the `agent_event`. Each hook is
also appended to a turn log, unless the bridge runs `--managed`.

## Stage 5 — WebSocket frames to the consumers

ws.ts hosts a token-authed WebSocket at `ws://<host>:<port>/ws?token=...`.
On every `agent_event` bus message it sends the envelope JSON to every
client. The robot is one client and the Sultana app another; the face
editor's Bridge control page (`/control`) shows the live feed, and
`sultana-app/common/bridge/scripts/record-ws.mjs` records it as JSONL for
replay.

Clients can also send messages **back** to the bridge:

- `emit_agent_event` — broadcast as an `agent_event` (the simulator path).
- `config_change` / `setColor` / `set_servo_position` — relayed to all
  clients. `set_servo_position` arrives with `position` where the
  firmware reads `angle`, so use `POST /api/raw/servo/hold` instead.
- `send_message` — appended to a chat log; broadcast as `inbound_message`.
- `permission_verdict` — accepted, but nothing acts on it. See
  "Permission verdicts" below.

Raw verb and emotion commands (`startVerb`, `emotion.command`, …) can't be
sent over the WebSocket; they go in over HTTP (`POST /api/raw/*`) and the
bridge broadcasts them. The full surface is in the
[bridge README](../sultana-app/common/bridge/README.md#websocket-api); how
to drive the robot with it is in [`bridge/CONTROL.md`](bridge/CONTROL.md).

## Stage 6 — Firmware finds the bridge and routes messages

The robot doesn't keep a fixed bridge address. At boot,
`BridgeDiscovery::find` probes the last host that worked, then sweeps
every address of its own /24 on the bridge port, and only counts a host
that answers `GET /api/health`. It remembers the address that answered.
If nothing answers, the robot runs offline and idle until it's restarted
(it never starts the WebSocket client, which would block the loop for
seconds per attempt).

`BridgeClient` is a thin wrapper over Markus Sattler's WebSocketsClient —
auto-reconnect, 15 s heartbeat. While no session is latched, `EventRouter`
asks the bridge for the active session list every 5 s. Every text frame is
parsed into an `ArduinoJson::JsonDocument` and handed to
`EventRouter::onBridgeMessage()`.

`EventRouter` applies three dispatch passes in deterministic order:

1. **Raw behaviour commands** (e.g. `emotion.command`, `startVerb`) are applied
   first so you can test behaviour independently of any agent.
2. **Semantic `agent_event`** frames are parsed into `AgentEvents::AgentState`
   (a side-effect-free store) and routed into tiny behaviour writes (Verb/Emotion).
3. **Bridge controls** (`config_change`, `setColor`, `set_servo_position`) are
   routed via `BridgeControl` into Settings / motion hold overrides.

Behaviour is split into `VerbSystem` + `EmotionSystem`, and composed into a
single effective `Face::Expression` by `SceneContextFill` each frame.

A **session latch** means only one agent session drives the robot at a
time, and it follows the **most recent** one. With nothing latched, the
first session to send an event (or the first in an `active_sessions`
list) is latched; after that, a `turn.started` or `session.started` from
another session takes the latch over, and other events from other
sessions are dropped. So with two terminals open, the one you last typed
in wins. The latch is released when its session ends, when it drops out
of the active-sessions list, or when the bridge disconnects. A disconnect
also clears any pending permission and the verb (unless asleep).

### The Sultana app: a second consumer

The Sultana app (`sultana-app/macos/`) runs the bridge itself (or uses one
you run) and listens to the same stream. Its face isn't a copy: it links
SultanaCore, the firmware's own behaviour and face code built for the
desktop (`robot/sultana-bot-v3/host/`), feeds it every frame in arrival
order, and draws the screen it renders into the Dock tile and the desktop
robot. Latching, verbs, emotions and the face behave exactly as on the
robot. See [`sultana-app/macos/README.md`](../sultana-app/macos/README.md).

## Stage 7 — Firmware composes behaviour into an expression

`sultana-bot-v3` does not use the old monolithic `Personality` module. Instead:

- `VerbSystem` holds a discrete “what it’s doing” verb (plus timed overlays).
- `EmotionSystem` holds continuous valence/arousal and snaps to a named emotion.
- `SceneContextFill` combines these into a single effective `Face::Expression`.

That single effective expression drives **both** motion and face rendering.

## Stage 8 — MotionBehaviors + FrameController react each tick

Two output systems consume the same effective `Face::Expression`:

- **`MotionBehaviors`** drives the base arm sweep from
  `Face::effectiveFaceParams()` (`arm_min_deg`, `arm_max_deg`,
  `arm_period_ms`, `arm_interval_ms`). Higher `Motion` layers
  (hold/jog/waggle) still exist for bridge tests. Body bob tracks
  `Motion::currentOffsetDeg()`, not arm period.

- **`Face::FrameController`** picks a target `FaceParams` row for the
  current expression, tweens between rows, and layers procedural
  modulators (blink, gaze, breath, body-bob, thinking tilt-flip). It
  dispatches to `Scene` (face mode) or `TextScene` (text mode), then
  pushes via `Display::pushFrame()`.

`Motion::tick()` still runs every loop to slew the servo PWM toward the latest
requested target.

---

## Permission verdicts: the asterisk

The bridge exposes `POST /api/permissions/:id` and a WS
`permission_verdict` message. **Neither of these can approve or deny a
tool call inside the agent CLI**, because the bridge has no back-channel to
the agent — it only consumes hooks, it can't reply to them. The user still
has to answer the prompt in the agent's own terminal.

What they do:

- `POST /api/permissions/:id` removes the bridge's pending entry
  (`applied: true` if there was one) and broadcasts a `permission_resolved`
  frame. The robot and the app ignore that frame: they clear a pending
  permission only on a `permission.resolved` `agent_event`.
- WS `permission_verdict` does nothing at all: the bridge accepts it, but
  nothing listens for it.

Codex and OpenCode have hook-based permission flows that *could* be wired
up to deliver verdicts but aren't today.

For Claude Code, which has no hook for the verdict, the bridge infers when
a prompt has been answered (the tool ran, was denied, or the turn ended;
see [`bridge/HOOK_MAPPING.md`](bridge/HOOK_MAPPING.md#claude)). As a
backstop the firmware clears any pending permission on `turn.started`,
`turn.ended`, `session.ended` and bridge disconnects.

## Where each layer's docs live

| Stage                         | Doc                                          |
|-------------------------------|----------------------------------------------|
| Per-agent setup               | [`getting-started/`](getting-started/CLAUDE_CODE.md) |
| Hook forwarders               | [`sultana-app/common/bridge/forwarders/README.md`](../sultana-app/common/bridge/forwarders/README.md) |
| Hook payloads → AgentEvent    | [`bridge/HOOK_MAPPING.md`](bridge/HOOK_MAPPING.md) |
| AgentEvent vocabulary         | [`bridge/OBJECT_INTERFACE.md`](bridge/OBJECT_INTERFACE.md) |
| Running the bridge; HTTP / WS surface | [`sultana-app/common/bridge/README.md`](../sultana-app/common/bridge/README.md) |
| Driving the robot without an agent | [`bridge/CONTROL.md`](bridge/CONTROL.md) |
| Firmware: modules, behaviour, face, display | [`firmware/README.md`](firmware/README.md) |
| The Sultana app               | [`sultana-app/macos/README.md`](../sultana-app/macos/README.md) |
