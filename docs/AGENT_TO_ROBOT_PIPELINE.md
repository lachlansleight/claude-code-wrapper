# Agent → Robot Pipeline

End-to-end tour of how a single keystroke inside Claude Code (or Codex /
Cursor / OpenCode) eventually moves an arm and changes a face on the robot's
round screen, and the same face in the Sultana Mac app. Read this first if
you want a single mental model of the whole system; the per-layer docs go
deeper on each stage.

```
   ┌──────────────┐  Claude Code: plugin HTTP hook ┌──────────────────┐
   │  Agent CLI   │ ─────────────────────────────► │   local bridge   │
   │ (Claude/...) │  others: forwarder or plugin   │  (Node HTTP+WS,  │
   └──────────────┘ ─────────────────────────────► │  inside the app) │
                       POST /hooks/<agent>         └────────┬─────────┘
                                                   parse → AgentEvent
                                                            │
                                                  publish onto its bus
                                          ┌─────────────────┴──────────────┐
                                          ▼                                ▼
                                        ws.ts                          relay.ts
                                 (clients on this network)     (optional: up to a bus
                                          │                     on the hosted bridge)
                                          │                                │
                                          │                     ┌──────────▼─────────┐
                                          │                     │   hosted bridge    │
                                          │                     │ (accounts, buses;  │
                                          │                     │ sultanabridge.     │
                                          │                     │ of.glass)          │
                                          │                     └──────────┬─────────┘
                                          │        WS frames               │
                          ┌───────────────┴────────────────┬───────────────┘
                          ▼                                ▼
   ┌─────────────────────────────────────┐   ┌──────────────────────────┐
   │ Robot (ESP32-S3)                    │   │ Sultana app (macOS)      │
   │ robot/sultana-bot-v4, sultana-bot-v3│   │ SultanaCore: the same    │
   │                                     │   │ firmware code, built for │
   │ boot: find the bridge on this       │   │ the desktop              │
   │ network, or connect to the hosted   │   └──────────────────────────┘
   │ one with its key                    │
   │                                     │
   │ BridgeClient ──► EventRouter        │
   │   1) raw behaviour commands         │
   │   2) AgentEvents (agent_event)      │
   │   3) BridgeControl (mode/motors/    │
   │      arm)                           │
   │                                     │
   │ VerbSystem          EmotionSystem   │
   │      └──► SceneContextFill ◄──┘     │
   │         (effective Expression)      │
   │                                     │
   │ MotionBehaviors     FrameController │
   │ Motion (arm)        Display         │
   └─────────────────────────────────────┘
```

A robot or the app listens to one bridge: the local one, when it is on the
same network as the agent, or the hosted one, from anywhere. An agent's
hooks always go to a bridge on its own machine first (or straight to the
hosted bridge through a forwarder); only that local bridge reads Claude's
transcript.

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
[`bridge-server/forwarders/`](../bridge-server/forwarders/README.md):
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

`bridge-server/src/http.ts` receives the POST. The agent name in
the URL selects a parser from `bridge-server/src/adapters/`:

```
http.ts  →  getParser(agent).parse({ hook_type, payload })  →  ParsedEvent[]
```

Claude's hooks don't carry the text Claude writes between tool calls, so
for `/hooks/claude` a local bridge first reads it from the session
transcript (`transcript_path`, `transcript.ts`) on `PostToolUse` and `Stop`,
and attaches whatever was written since the last read. (A hosted bridge
never opens a path a request names; there the forwarder does the reading.) The adapter turns it
into `thinking` events and, on `Stop`, the final `message.assistant`.

Each parser is a thin translation layer that turns the agent-native hook
into zero, one, or several entries from a single shared vocabulary —
the **AgentEvent** discriminated union defined in
`bridge-server/src/agent-event.ts`. Kinds include:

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
`mcp.call`, …) via `bridge-server/src/activity-classify.ts`. A
`PreToolUse{ tool_name: "Read" }` from Claude and a
`tool.execute.before{ tool: "read" }` from OpenCode both become the same
`{ kind: 'activity.started', activity: { kind: 'file.read', tool: ..., summary: ... } }`.

The full per-agent translation table is
[`bridge/HOOK_MAPPING.md`](bridge/HOOK_MAPPING.md). The vocabulary spec is
[`bridge/OBJECT_INTERFACE.md`](bridge/OBJECT_INTERFACE.md).

## Stage 4 — Onto a bus

`publishEvents` (`publish.ts`) wraps each ParsedEvent into an
`AgentEventEnvelope`:

```ts
{
  type: 'agent_event',
  agent: 'claude' | 'cursor' | 'codex' | 'opencode' | 'simulator',
  ts: <ms since epoch>,
  session_id?: string,
  turn_id?: string,
  device_id?: string,   // hosted: the device that published it
  event: AgentEvent,
}
```

…and emits it on the request's **bus** (`buses.ts`). A bus is one stream
with its own subscribers and memory. A local bridge has one; a hosted bridge
has one per account and bus ID, named by `?bus=` on each request. Two things
listen:

- **`ws.ts`** sends the envelope to every WebSocket client following that
  bus, with long text shortened for clients that asked (`max_text`).
- **`relay.ts`**, on a local bridge started with `--upstream`, sends it up
  to a bus on a hosted bridge. This is what the Mac app's "Share this Mac's
  agents" turns on.

`publishEvents` also keeps the bus's memory (`BusState` in `buses.ts`),
which is behind the `/api/*` endpoints: every hook marks its session active
(a change goes out as an `active_sessions` frame), and permission events add
or remove pending entries and go out as separate `permission_request` /
`permission_resolved` frames as well as the `agent_event`. A local bridge
also appends each hook to a turn log, unless it runs `--managed` without
`--turn-logs`.

## Stage 5 — WebSocket frames to the consumers

`ws.ts` hosts the WebSocket at `/ws`. A client presents a credential (the
local bridge's token, or on a hosted bridge its device key) and, on a hosted
bridge, names the bus it follows. On every `agent_event` the bus emits, each
of its clients is sent the envelope as JSON. The robot is one client and the
Sultana app another; the bridge's own site shows the live feed on a bus's
page, and `bridge-server/scripts/record-ws.mjs` records it as JSONL for
replay.

Clients can also send messages back: simulated agent events, robot settings
and arm commands to relay, a robot's report of its own state. Raw verb and
emotion commands (`startVerb`, `emotion.command`, …) go in over HTTP
(`POST /api/raw/*`) and the bridge broadcasts them. The full surface is in
the [bridge README](../bridge-server/README.md#websocket-api); how to drive
the robot with it is in [`bridge/CONTROL.md`](bridge/CONTROL.md).

## Stage 6 — Firmware reaches a bridge and routes messages

The robot's setup page chooses how it reaches a bridge.

**On its own network**, it doesn't keep a fixed address. At boot,
`BridgeDiscovery::find` probes the last host that worked, then sweeps
every address of its own /24 on the bridge port, and only counts a host
that answers `GET /api/health`. It remembers the address that answered.
If nothing answers, the robot runs offline and idle until it's restarted.

**Through the hosted bridge** ("Sultana cloud"), it skips all that. It
pairs once by showing a code, which someone enters in the dashboard; from
then on it connects over TLS with its own device key and follows the bus it
was given, which the dashboard can change while it runs (`CloudLink`).

`BridgeClient` wraps Markus Sattler's WebSocketsClient (auto-reconnect,
15 s heartbeat) and runs the socket on its own task, so a slow connect
never stalls the face. While no session is latched, `EventRouter` asks the
bridge for the active session list every 5 s. Every text frame is parsed
into an `ArduinoJson::JsonDocument` on the main loop and handed, through
`CloudLink`, to `EventRouter::onBridgeMessage()`.

`EventRouter` applies three dispatch passes in deterministic order:

1. **Raw behaviour commands** (e.g. `emotion.command`, `startVerb`) are applied
   first so you can test behaviour independently of any agent.
2. **Semantic `agent_event`** frames are parsed into `AgentEvents::AgentState`
   (a side-effect-free store) and routed into tiny behaviour writes (Verb/Emotion).
3. **Bridge controls** (`config_change`, `set_servo_position`) are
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

The Sultana app (`sultana-app/macos/`) runs the local bridge itself (or
uses one you run) and listens to the same stream, or to a bus on the hosted
bridge. Its face isn't a copy: it links SultanaCore, the firmware's own
behaviour and face code built for the desktop
(`robot/sultana-bot-v4/host/`), feeds it every frame in arrival order, and
draws the screen it renders into the Dock tile and the desktop robot. Latching, verbs, emotions and the face behave exactly as on the
robot. See [`sultana-app/macos/README.md`](../sultana-app/macos/README.md).

## Stage 7 — Firmware composes behaviour into an expression

The firmware keeps behaviour in two systems and combines them:

- `VerbSystem` holds a discrete “what it’s doing” state (plus timed overlays):
  a **trigger**, one of nine situations the firmware recognises (Thinking,
  Reading, Asleep, …), and the verb that trigger plays.
- `EmotionSystem` holds continuous valence/arousal and snaps to a named emotion.
- `SceneContextFill` combines these into a single effective `Face::Expression`.

That single effective expression drives **both** motion and face rendering.

Which emotions and verbs exist, how each looks and sounds, which verb each
trigger plays and the face's two colours are data: the **face preset**. The
firmware names none of them and draws whatever preset is active: the one
compiled in, or one downloaded from a hosted bridge, where presets are made
in the Face Editor ([`FACE_PRESETS.md`](FACE_PRESETS.md)). See
[`firmware/OVERVIEW.md`](firmware/OVERVIEW.md#the-face-preset).

## Stage 8 — MotionBehaviors + FrameController react each tick

Two output systems consume the same effective `Face::Expression`:

- **`MotionBehaviors`** drives the base arm sweep from
  `Face::effectiveFaceParams()` (`arm_min_deg`, `arm_max_deg`,
  `arm_period_ms`, `arm_interval_ms`). Higher `Motion` layers
  (hold/jog/waggle) still exist for bridge tests. Body bob tracks
  `Motion::currentOffsetDeg()`, not arm period.

- **`Face::FrameController`** picks a target `FaceParams` row for the
  current expression, tweens between rows, and layers procedural
  modulators (blink, gaze, breath, body-bob). It
  dispatches to `Scene` (face mode) or `TextScene` (text mode), then
  pushes via `Display::pushFrame()`.

`Motion::tick()` runs every loop to move the arm (v3's servo, v4's stepper)
toward the latest requested target.

---

## Permission verdicts: the asterisk

The bridge only consumes hooks; it has no way to answer them. So nothing
sent to it can approve or deny a tool call: the person still answers the
prompt in the agent's own terminal. What `POST /api/permissions/:id` and the
WebSocket `permission_verdict` do and don't do is in the
[bridge README](../bridge-server/README.md#note-on-permission-verdicts).

For Claude Code, which has no hook for the verdict, the bridge infers when
a prompt has been answered (the tool ran, was denied, or the turn ended;
see [`bridge/HOOK_MAPPING.md`](bridge/HOOK_MAPPING.md#claude)). As a
backstop the firmware clears any pending permission on `turn.started`,
`turn.ended`, `session.ended` and bridge disconnects.

## Where each layer's docs live

| Stage                         | Doc                                          |
|-------------------------------|----------------------------------------------|
| Per-agent setup               | [`getting-started/`](getting-started/CLAUDE_CODE.md) |
| Robots and agents on different networks | [`getting-started/CLOUD.md`](getting-started/CLOUD.md) |
| Hook forwarders               | [`bridge-server/forwarders/README.md`](../bridge-server/forwarders/README.md) |
| Hook payloads → AgentEvent    | [`bridge/HOOK_MAPPING.md`](bridge/HOOK_MAPPING.md) |
| AgentEvent vocabulary         | [`bridge/OBJECT_INTERFACE.md`](bridge/OBJECT_INTERFACE.md) |
| Running the bridge; HTTP / WS surface | [`bridge-server/README.md`](../bridge-server/README.md) |
| Driving the robot without an agent | [`bridge/CONTROL.md`](bridge/CONTROL.md) |
| Firmware: modules, behaviour, face, display | [`firmware/README.md`](firmware/README.md) |
| The Sultana app               | [`sultana-app/macos/README.md`](../sultana-app/macos/README.md) |
