# Bridge control guide

This document explains how to **control the robot via the bridge**, both:

- **Semantically** (by emitting `agent_event` lifecycle events), and
- **Directly** (by sending raw behaviour commands that drive `VerbSystem` /
  `EmotionSystem` without any agent).

The bridge is presentation-agnostic: it does not decide how the robot should
feel. It only forwards inputs to WebSocket clients.

Everything here reaches the Sultana app too: it runs the same firmware code
and listens to the same stream.

## Transport: WebSocket broadcast model

The bridge hosts a token-authenticated WebSocket at:

`ws://<host>:<port>/ws?token=<BRIDGE_TOKEN>`

(or with the token in an `Authorization: Bearer` header). A wrong token is
refused with `HTTP 401` at the upgrade.

Every connected client (ESP32 firmware, the Sultana app, control panels)
receives the same broadcast stream. The frames clients may send, and the
full HTTP API, are in the
[bridge README](../../bridge-server/README.md#websocket-api).

On a hosted bridge "every connected client" means every client following
the same **bus**: add `?bus=<id>` to each request below, use a device key in
place of the token, and `wss://`. A bridge on your own machine has one bus
and needs none of that. Either way, everything on this page is bus-wide.
To send a frame to one robot only, post it to
`POST /api/clients/<client or device id>/send`, which is how the bridge's
dashboard sets a robot's display mode, arm movement and sound.

## Controlling via semantic agent events

The bridge emits the canonical `agent_event` stream as:

```json
{
  "type": "agent_event",
  "agent": "claude",
  "ts": 1710000000000,
  "session_id": "sess_123",
  "turn_id": "turn_1",
  "event": { "kind": "turn.started" }
}
```

The full vocabulary is in [`OBJECT_INTERFACE.md`](OBJECT_INTERFACE.md).

### Simulator path (no agent required)

Any WebSocket client may inject synthetic lifecycle events using:

```json
{ "type": "emit_agent_event", "agent": "simulator", "session_id": "s1", "turn_id": "t1",
  "event": { "kind": "turn.started" } }
```

Over HTTP, `POST /hooksRaw/<agent>` with
`{ "events": [{ "event": { "kind": "turn.started" }, "session_id": "s1", "turn_id": "t1" }] }`
does the same. Either way the bridge tracks sessions and pending
permissions as it does for real hooks. The face
editor's **Control** page (`/control`, see
[`face-editor/README.md`](../../face-editor/README.md)) uses it to drive a
simulated agent, and shows the bridge's live WebSocket feed.

The robot follows one session at a time (the latest to start a turn), so a
simulated session takes over from a real one, and the other way round.

## Controlling behaviour directly (verb / emotion)

To test behaviour independent of agent parsing, send **raw control
commands**. You send them over HTTP, to the bridge's `/api/raw/*` routes,
and the bridge broadcasts each as a JSON frame to every WebSocket client.
The bridge does **not** accept these frames from a WebSocket client (it
answers `unknown_type`). `sultana-bot-v3` handles them in
`EventRouter::dispatchRawCommand()`.

The frames below are what the robot receives; the route in each comment
sends it. Curl examples are in [`CURL_RECIPES.md`](CURL_RECIPES.md), and
`POST /api/raw/broadcast` sends any frame verbatim.

### Verb commands

```json
{ "type": "startVerb", "verb": "reading" }                    // POST /api/raw/verb/start   { verb }
{ "type": "clearVerb" }                                       // POST /api/raw/verb/clear
{ "type": "setOverlay", "verb": "waking", "duration_ms": 1000 }  // POST /api/raw/verb/overlay { verb, duration_ms?, after_verb? }
```

Valid verbs are the slugs in the robot's face preset. In the built-in
preset: `none`, `thinking`, `reading`, `writing`, `executing`,
`straining`, `sleeping`, `waking`, `attracting_attention`, `celebrating`
(case-insensitive). An overlay lasts `duration_ms` (default 1500), then
returns to the previous verb, or goes to `after_verb` if one is given.

A verb started by name behaves as the situation the preset plays it for
(its trigger; see
[`docs/firmware/VERB_SYSTEM.md`](../firmware/VERB_SYSTEM.md#triggers-and-verbs)).
With the built-in preset, `sleeping` puts the robot to sleep, `reading`
and `writing` show the code streams, and `executing` turns into
`straining` after 5 s.

### Emotion commands

The wrapper is:

```json
{ "type": "emotion.command", "action": "modifyValence", "params": { "delta_v": 0.1 } }
```

sent by `POST /api/raw/emotion.command` with `{ action, params }`. The
actions, and the shorthand route for each:

| Action | Params | Shorthand route |
|---|---|---|
| `modifyValence` | `delta_v` (or `delta`) | `/api/raw/emotion/modify-valence` |
| `modifyArousal` | `delta_a` (or `delta`) | `/api/raw/emotion/modify-arousal` |
| `setValence` | `v` (or `value`) | `/api/raw/emotion/set-valence` |
| `setArousal` | `a` (or `value`) | `/api/raw/emotion/set-arousal` |
| `setHeldValenceTarget` | `driver_id`, `target_v` | `/api/raw/emotion/held-target` |
| `releaseHeldValenceTarget` | `driver_id` | `/api/raw/emotion/release-held` |

`/api/raw/emotion/set-both` with `{ v, a }` sends `setArousal` then
`setValence`.

### Other useful controls

These are not behaviour, but are helpful for debugging. The robot
handles them in `BridgeControl::dispatch()`. Unlike verb and emotion
commands, clients may also send these over the WebSocket, and the bridge
relays them.

```json
{ "type": "config_change", "display_mode": "face" }   // or "text" / "debug"
{ "type": "config_change", "motors_disabled": true }  // hold arm servo centred; false re-enables (persisted in device NVS)
{ "type": "config_change", "sound_volume": 50, "sound_muted": false }  // speaker volume 0..100 and mute; either or both (persisted; a robot with no speaker ignores it)
{ "type": "set_servo_position", "angle": 0, "duration_ms": 2000 }     // hold the arm at -90..90
```

How to send each:

- **`config_change`**: `POST /api/raw/config/display-mode`,
  `/api/raw/config/motors-disabled` or `/api/raw/config/sound`, or over the
  WebSocket as shown. To set one robot and not every client on the bus, use
  the dashboard's device page (`POST /api/clients/:id/send`).
- **`set_servo_position`**: `POST /api/raw/servo/hold` with
  `{ angle, duration_ms? }`, or over the WebSocket as shown. The angle is in
  degrees and may be fractional; sultana-bot-v3 rounds it for its servo.

The face's colours are not set this way. Background and foreground belong
to the face preset compiled into the firmware, not to a robot's settings:
changing them means editing `colours` in the face editor's config and
regenerating (see
[`face-editor/EDITOR_OUTPUT.md`](../../face-editor/EDITOR_OUTPUT.md)).
