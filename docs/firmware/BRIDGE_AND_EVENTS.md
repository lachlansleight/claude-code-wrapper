# Bridge client, agent events, and event routing

The firmware is the consumer of an agent-agnostic WebSocket protocol
served by the Node bridge in
[`bridge-server/`](../../bridge-server/). This doc
describes the firmware-side pipeline: how frames arrive, get parsed
into structured state, and drive the verb and emotion systems. The
bridge end of the protocol is documented in
[`docs/bridge/OBJECT_INTERFACE.md`](../bridge/OBJECT_INTERFACE.md) and
[`docs/bridge/HOOK_MAPPING.md`](../bridge/HOOK_MAPPING.md). Read those
for the full event vocabulary and per-agent hook mappings — this doc
focuses on what the firmware does with them. The exact rules from event to
verb and emotion are in [`EVENT_RULES.md`](EVENT_RULES.md).

## Pipeline

```
   ws://host:port/ws?token=…        a bridge on this network, or
   wss://host/ws?bus=…              a hosted one, with the robot's key
            │
            ▼
   ┌────────────────────────┐  socket on its own task; frames queued,
   │  BridgeClient          │  parsed on the main loop; heartbeat,
   └─────────┬──────────────┘  reconnect
             │ JsonDocument
             ▼
   ┌────────────────────────┐  keeps device.set_bus and subscribed;
   │  CloudLink             │  reports device.state; passes the rest on
   └─────────┬──────────────┘
             ▼
   ┌────────────────────────┐  raw commands first,
   │  EventRouter::         │  then the two parsers
   │     onBridgeMessage()  │
   └─┬────────────────────┬─┘
     │                    │
     ▼                    ▼
   AgentEvents          BridgeControl
   (semantic)           (mode, motors, sound, servo)
     │                    │
     │                    ▼
     │            Settings / Motion / FaceMode
     ▼
   AgentState  ──► EventRouter::tick() applies derived
                   verbs + emotion drivers
```

## BridgeDiscovery

`src/bridge/BridgeDiscovery.{h,cpp}`. Blocking, boot-time search for the
bridge, run from `setup()` once WiFi is up. The host stored by
Provisioning is treated as the *last known good* address rather than
the truth, because the bridge machine's IP moves.

```cpp
namespace BridgeDiscovery {
    using ProgressHandler = void (*)(uint16_t scanned, uint16_t total);
    bool find(const char* lastKnownHost, uint16_t port, String& outHost,
              ProgressHandler onProgress);
}
```

- Probes `lastKnownHost` first (1.5 s connect timeout); on a hit no
  sweep happens.
- Otherwise sweeps `.1`–`.254` of the robot's own /24 (own address
  skipped), 8 non-blocking connects in flight, 500 ms timeout each —
  ~16 s for a subnet of dead addresses. The in-flight count stays below
  lwIP's `ARP_TABLE_SIZE` (10) so a pending probe's ARP entry is never
  recycled before its reply arrives.
- A host is the bridge only if it accepts the connection **and**
  answers `GET /api/health` (unauthenticated) with `"ok": true`.
- `onProgress` drives the `scanned/254` line on the search splash.

If nothing is found, `Bridge::begin()` is never called and the robot
runs offline in idle until reboot.

## BridgeClient

`src/bridge/BridgeClient.{h,cpp}`. A wrapper over `WebSocketsClient`
(`WebSocketsClient.h`, from Markus Sattler's WebSockets library,
links2004/arduinoWebSockets):

- A bridge on this network (`Bridge::begin`): connects to
  `ws://<host>:<port>/ws?token=<token>&max_text=1500`, host from
  `BridgeDiscovery`, port and token from the provisioning config.
- A hosted bridge (`Bridge::beginCloud`): connects to
  `wss://<host>/ws?max_text=1500&bus=<bus>` (no `bus` while the robot has
  none) with the robot's key in an `Authorization` header, checking the server's certificate against the CA
  bundle built into the ESP32 core.
- `max_text` asks the bridge to trim long text: the library drops the
  connection on any frame over 15 KB.
- Heartbeat: 15 s interval, 3 s ping timeout, 2 consecutive failures
  treated as dead → reconnect.
- Reconnects every 2 s while the connection is down.

The socket runs on its own FreeRTOS task (core 0), because connecting can
block for seconds: an unreachable host, a TLS handshake. Received frames
wait in a queue of 24, and `Bridge::tick()`, on the main loop, parses up to
6 a loop and calls the handlers. So the handlers and everything behind them
still run only on the main loop. Outgoing frames are queued the other way
(8). A frame that finds the incoming queue full is dropped.

Public surface:

```cpp
namespace Bridge {
    void begin(const char* host, uint16_t port, const char* token);
    void beginCloud(const char* host, uint16_t port, bool tls,
                    const char* key, const char* bus);
    void tick();
    bool isConnected();

    void onMessage(MessageHandler);     // single slot
    void onConnection(ConnectionHandler);

    bool sendRaw(const char* json);
    bool requestSessions();             // {"type":"request_sessions"}
}
```

Inbound text frames are parsed into an `ArduinoJson::JsonDocument` and
handed to the registered `MessageHandler`. There is one slot, which
`CloudLink` (below) takes; it passes what it doesn't handle to
`EventRouter`, which fans the document out to multiple parsers without
involving the transport layer.

The two robots' clients are the same code: waiting frames are kept in
PSRAM, or in internal RAM if a board has none.

## The hosted bridge: CloudConfig and CloudLink

A robot reaches its bridge one of two ways, chosen on its setup page (hold
BOOT at power-on): **On this WiFi network**, where it finds the bridge
itself, or **Sultana cloud**, where it connects out to a hosted bridge and
needs only WiFi, so it needn't be anywhere near the agent. Using it is in
[`docs/getting-started/CLOUD.md`](../getting-started/CLOUD.md); the hosted
bridge's side is in the [bridge README](../../bridge-server/README.md#hosted-mode).
Both robots have the same code for it.

What happens at boot in cloud mode (`startCloudBridge` in the sketch):

1. WiFi, as before. The LAN sweep (`BridgeDiscovery`) is skipped.
2. With TLS, the clock is set by NTP (`CloudLink::syncClock`). Certificate
   checks fail on a clock at 1970.
3. If the robot has a key, the hosted bridge is asked whether it still
   accepts it (`CloudLink::checkKey`). A robot removed in the dashboard gets
   a "no" and forgets the key.
4. With no key, the robot **pairs** (`CloudLink::pair`): it asks the hosted
   bridge for a code, shows it (`Display::drawPairingCode`), and polls until
   someone enters the code in the dashboard. It then stores its device ID,
   key and bus. A code lasts ten minutes; the robot asks for a new one when
   it runs out.
5. `Bridge::beginCloud` connects with the key in an `Authorization` header.
   The server's certificate is checked against the CA bundle built into the
   ESP32 core (the symbol `_binary_x509_crt_bundle_start`, in `libmbedtls`),
   so no certificate is stored in the sketch.

The parts:

| File | Does |
|---|---|
| `hal/CloudConfig` | The hosted bridge's address, and this robot's device ID, key and bus, in their own NVS namespace (`cloud_cfg`). Stored once, not per WiFi network. See [`CONFIG_AND_HAL.md`](CONFIG_AND_HAL.md#cloudconfig). |
| `bridge/BridgeClient` | The socket, on its own task, as above. A bridge on the LAN uses the same task. |
| `bridge/CloudLink` | Pairing. Sending `device.state` (name, model, firmware version, display mode, arm movement, bus, and on v4 the speaker's volume and mute) on every `hello`, to a local bridge too, and again when a setting changes, so the dashboard shows the robot's real settings. Obeying `device.set_bus` from the dashboard by storing the bus and sending `subscribe`, without reconnecting; when the bridge answers `subscribed`, it tells `EventRouter` the connection dropped and came back, so what the old bus's agent was doing is cleared. |

The key is valid for every bus in the account; which bus the robot follows
is only stored on the robot, and the dashboard can change it while the robot
is connected. `device.state` reports the stored arm-movement setting, not
whether a v3 was built with `DISABLE_MOTORS`.

`CloudLink` also says when to ask the hosted bridge which face preset the
robot should run: on every `hello`, and when a `device.preset_changed`
frame arrives. `bridge/PresetSync` does the asking and the download, and
`device.state` reports the preset that is running (`preset`,
`preset_version`). See [`STORED_PRESETS.md`](STORED_PRESETS.md).

The serial commands for all this (`/cloud`, `/set-cloud <url>`,
`/cloud-off`, `/cloud-forget`, `/set-cloud-key`) are in
[`CONFIG_AND_HAL.md`](CONFIG_AND_HAL.md#serial-commands). To try a robot
against a bridge without TLS first, run
`node bridge-server/scripts/dev-bridges.mjs --lan` and give the robot
`/set-cloud http://<this machine's IP>:8798`.

## AgentEvents — agent_event envelopes

`src/agents/AgentEvents.{h,cpp}` parses the bridge's `agent_event`
envelopes into a singleton `AgentState` that downstream code reads.

The envelope shape is fixed:

```json
{
  "type": "agent_event",
  "agent": "claude",
  "ts": 1736400000000,
  "session_id": "…",
  "turn_id": "…",
  "event": { "kind": "activity.started", "activity": { ... } }
}
```

The full enumeration of `event.kind` values and the `ActivityRef` /
permission shapes are documented in
[`docs/bridge/OBJECT_INTERFACE.md`](../bridge/OBJECT_INTERFACE.md).
`dispatch()` also handles `active_sessions` (for the latch), `pong` and
`error` frames. Every agent event that passes the latch reaches the
router through the single `onEvent` callback; there are separate
callbacks for permission requests and resolutions, which nothing
registers today.

### AgentState (singleton snapshot)

`AgentState` is the firmware's projection of "what is the agent doing
right now". Major fields:

| Field                                     | Purpose                                            |
|-------------------------------------------|----------------------------------------------------|
| `wifi_connected`, `ws_connected`          | Connection state                                   |
| `working`                                 | Turn in progress                                   |
| `agent`, `session_id`, `latched_session`  | Identity (with single-session latching)            |
| `current_tool`, `tool_detail`             | Active activity name + summary                     |
| `current_tool_end_ms`                     | 0 while running, set to `now` on finish/fail       |
| `status_line`                             | High-level status, e.g. "Thinking", "Done"         |
| `subtitle_tool`, `body_text`              | Strings for text-mode display                      |
| `latest_shell_command`                    | For diagnostic display                             |
| `latest_read_target`, `latest_write_target` | Most recent file paths                           |
| `read_tools_this_turn`, `write_tools_this_turn` | Counters for activity dot rings              |
| `pending_permission`                      | Request id, empty if none                          |
| `pending_tool`, `pending_detail`          | Permission target tool + summary                   |
| `text_tool_linger_until_ms`               | Hold the tool subtitle ~1 s past `activity.finished` |
| `render_mode`                             | Face / Text / Debug                                |
| `thinking_title_since_ms`, `turn_started_wall_ms`, `done_turn_elapsed_ms` | Time references for text mode |

### Session latching

The bridge can multiplex several agent sessions, but the robot has one
face. `latchFilter()` latches one session and drops events from others,
except that a `turn.started` or `session.started` from another session
takes the latch, so the most recent turn start wins. `session.ended`, an
`active_sessions` list without the latched session, or a disconnect
unlatches it. The full rules are in
[`EVENT_RULES.md`](EVENT_RULES.md#session-latch).

### Text-tool linger

When an `activity.finished` arrives, the subtitle would normally drop
back to "Thinking" instantly. To avoid strobing during a fast burst
of tools, `tick()` holds the subtitle for ~1 s after finish via
`text_tool_linger_until_ms`.

### Activity classification (firmware-side)

```cpp
enum ActivityAccess { ACTIVITY_READ, ACTIVITY_WRITE };
ActivityAccess classifyActivity(ActivityKind, tool, summary);
```

This is **separate** from the bridge's `activity-classify.ts`. The
bridge maps tool names → `ActivityKind` (file.read, shell.exec, …);
the firmware then maps `ActivityKind` plus shell-command shape → a
two-way READ/WRITE distinction used to pick the Reading or Writing
trigger (see [`VERB_SYSTEM.md`](VERB_SYSTEM.md)) and for the activity dot
rings. Don't unify them — they answer different questions.

### Public API

```cpp
namespace AgentEvents {
    const AgentState& state();
    void begin();
    void tick();                              // drive linger countdown
    void dispatch(JsonDocument&);             // entry point
    void notifyConnection(bool connected);    // clears per-turn state on disconnect

    void setWifiConnected(bool);
    void setWsConnected(bool);
    RenderMode renderMode();
    void setRenderMode(RenderMode);
    ActivityAccess classifyActivity(kind, tool, summary);

    // Callback registration (single slot each)
    void onPermissionRequest(PermissionRequestHandler);
    void onPermissionResolved(PermissionResolvedHandler);
    void onEvent(EventHandler);               // every agent_event that passes the latch
    void onRaw(RawHandler);                   // every frame, any type
    void onConnectionChange(ConnectionHandler);
}
```

## BridgeControl — non-semantic frames

`src/agents/BridgeControl.{h,cpp}` handles control frames that aren't
agent activity:

| Frame `type` | Payload | Effect |
|---|---|---|
| `config_change` | `{ display_mode?, motors_disabled?, sound_volume?, sound_muted?, face_mode_enabled? }`, at the top level or under `config` | Display mode (`face`, `text`, `debug`); motors on/off; speaker volume (0..100) and mute |
| `set_servo_position` | `{ angle, duration_ms }` (defaults 0 and 1000 ms) | Hold the arm at an angle |

There is no frame for colours: the face's background and foreground belong
to the face preset, not to the robot's settings (see
[`CONFIG_AND_HAL.md`](CONFIG_AND_HAL.md#settings)).

`EventRouter` registers handlers that:

- Apply display mode via `Settings::setFaceModeEnabled()` and
  `AgentEvents::setRenderMode()`.
- Apply motor enable via `Settings::setMotorsDisabled()` and
  `Motion::setEnabled()`.
- Apply servo override via `Motion::holdPosition()`.

Speaker volume and mute go to a handler that `VerbSound::begin()` registers
(v4 only; v3 has no speaker and registers none), which stores them with
`Settings::setSoundVolume()` / `setSoundMuted()` and applies them to
`hal/Sound`. They do not bump the settings version below.

Each of these that changes a stored setting bumps
`Settings::settingsVersion()`. When the version moves, `FrameController`
re-seeds the mood ring and resets the emotion-smoothing clock.

## Raw commands

Besides agent events, the firmware takes raw behaviour commands, so
behaviour can be tested without an agent. They are ordinary WebSocket
frames that the bridge broadcasts (how to send them is in
[`docs/bridge/CONTROL.md`](../bridge/CONTROL.md)), handled by
`EventRouter::dispatchRawCommand()`.

A command can be the frame's top-level `type`, with its parameters
alongside, or wrapped as
`{ "type": "emotion.command", "action": "<command>", "params": { … } }`.
The router unwraps the wrapper for every command, verb ones included.

| Command | Parameters | Calls |
|---|---|---|
| `startVerb` | `verb` | `VerbSystem::setVerb` |
| `stopVerb`, `clearVerb` | — | `VerbSystem::clearVerb` |
| `setOverlay` | `verb`, `duration_ms` (default 1500), optional `after_verb` or `post_verb` | `fireOverlay(verb, ms[, after])`; without an after verb it returns to the current one |
| `modifyValence` | `delta_v` or `delta` | `EmotionSystem::modifyValence` |
| `modifyArousal` | `delta_a` or `delta` | `EmotionSystem::modifyArousal` |
| `setValence` | `v` or `value` | `EmotionSystem::setValence` |
| `setArousal` | `a` or `value` | `EmotionSystem::setArousal` |
| `setHeldValenceTarget` | `driver_id`, `target_v` | `EmotionSystem::setHeldTarget` |
| `releaseHeldValenceTarget` | `driver_id` | `EmotionSystem::releaseHeldTarget` |

```json
{ "type": "startVerb", "verb": "reading" }
{ "type": "setOverlay", "verb": "celebrating", "duration_ms": 3000, "after_verb": "none" }
{ "type": "emotion.command", "action": "setHeldValenceTarget", "params": { "driver_id": 5, "target_v": -0.6 } }
```

Verb names are the active preset's slugs (in the built-in preset: `none`,
`thinking`, `reading`, `writing`, `executing`, `straining`, `sleeping`,
`waking`, `attracting_attention`, `celebrating`), matched
case-insensitively; `attractingattention` also works. Unknown names are
ignored. `startVerb` with `waking` or `celebrating` makes it the current
verb, which stays until something changes it; `setOverlay` plays it as an
overlay.

A verb started by name counts as the first trigger that plays it in the
active preset, and behaves as that trigger does. In the built-in preset,
`startVerb` with `sleeping` puts the robot to sleep as `session.ended`
does, `executing` turns into Straining after 5 s, and `reading` shows the
read stream. A verb no trigger plays is only drawn.

Raw commands skip the session latch and leave `AgentState` alone. Driver
ids 1 and 2 belong to the router's polled drivers, which can overwrite or
release them; use another id for tests.

### Ordering

`EventRouter::onBridgeMessage()` applies each frame in a fixed order: the
raw command, then `AgentEvents::dispatch` (agent events), then
`BridgeControl::dispatch` (display mode, motors, sound, servo). Frames
are applied in arrival order, and later writes win.

## EventRouter — composition root

`src/app/EventRouter.{h,cpp}` is where every callback is wired and
where triggers and emotion drivers are derived. It names triggers, never
verbs: which verb a trigger plays is the active preset's choice (see
[`VERB_SYSTEM.md`](VERB_SYSTEM.md#triggers-and-verbs)). Two
responsibilities:

1. **Set everything up in `begin()`** — start `AgentEvents`, the emotion
   system and the verb system, register the agent-event and
   bridge-control callbacks, and apply the stored render mode and motors
   setting. (`setup()` passes `onBridgeMessage` and `onBridgeConnection`
   to `CloudLink::begin()`, which takes the bridge client's slots.)
2. **Run `tick()` every loop iteration** in deterministic order:

```
1. AgentEvents::tick()        // text-tool linger countdown
2. Request the bridge's session list (every 5 s, only while connected with nothing latched)
3. VerbSystem::tick()         // overlays / linger / strain promotion
4. Hold or release the PendingPermission and Straining drivers
5. EmotionSystem::tick()      // goal / raw / snap update
```

### Event → verb/emotion mapping and held drivers

The event table, the two polled held drivers (PendingPermission and
Straining) and what a disconnect clears are in
[`EVENT_RULES.md`](EVENT_RULES.md). See
[`EMOTION_SYSTEM.md`](EMOTION_SYSTEM.md) for how drivers pull on the
goal value.

### Public API

```cpp
namespace EventRouter {
    void begin();
    void startIdle();                         // no bridge at boot: clear the boot Asleep trigger
    void tick();
    void onBridgeMessage(JsonDocument&);
    void onBridgeConnection(bool connected);
}
```

## SceneContextFill — world snapshot

`src/app/SceneContextFill.{h,cpp}` runs every loop iteration after the
router and produces a flat, immutable `Face::SceneContext` for the
face renderer. Think of it as the boundary between "live system state"
and "what the renderer sees".

Responsibilities:

1. **Compose the effective expression** from `VerbSystem::effective()`
   and `EmotionSystem::snapped()`:
   - If the effective verb (the overlay, else the current verb) isn't
     None → that verb's expression (`FaceConfig::expressionForVerb`).
   - Else → the snapped emotion's expression, which is always the resting
     emotion's today, Neutral in the built-in preset (see
     [`EMOTION_SYSTEM.md`](EMOTION_SYSTEM.md#snap-layer)).

   The trigger behind the effective verb (`VerbSystem::effectiveTrigger()`)
   goes into `effective_trigger`. It is `None` with no verb, or for a verb
   no trigger plays, and it can be set with no verb showing, when the
   preset gives the trigger none.
2. **Snapshot the emotion blend** output:
   `EmotionBlend::blendedFaceParams()` at the current raw point (32 fields,
   including arm min/max/period/interval).
3. **Copy the colours** as RGB888: foreground and background from the
   active preset; the accent from the verb's `baseTargets` row's `ring_*`
   (always (0, 0, 0), since those rows are empty) or, with no verb, from
   the blended emotion ring. Only the debug screen uses the accent.
4. **Sanitise all display strings** through `AsciiCopy::copy()` (or
   `copyPreserveNewlines()` for body text).
5. **Copy diagnostic state** — verb chain, the verb timeline playhead
   (`verb_time_in_current_ms`), snapped emotion name, pending snap state,
   held drivers — into the context.

The face reads this `SceneContext`, the effective row
`tickEffectiveParams` derives from it, and the arm's position (for body
bob), and nothing else. Anything that wants to influence the face must
change state that `SceneContextFill` reads.
