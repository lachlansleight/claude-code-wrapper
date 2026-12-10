# curl examples

Examples for the bridge's HTTP API. The full route list, with request and
response shapes, is in the
[bridge README](../../bridge-server/README.md#http-api).

Set the address and token first. With the Sultana app's built-in bridge,
the token is in the app's Settings ▸ Setup ▸ Robot; for a bridge you run
yourself it's the `BRIDGE_TOKEN` you started it with.

```bash
export BRIDGE_TOKEN="your-token-here"
export BRIDGE_URL="http://127.0.0.1:8787"
```

These are written for a local bridge. On a hosted bridge, use a device key
as the token and add `?bus=<id>` to every request below except the health
check and `/api/raw/capabilities`; hooks always need the key there. The
routes for buses, devices and pairing are in the
[bridge README](../../bridge-server/README.md#hosted-mode).

## Health check (no token)

```bash
curl "$BRIDGE_URL/api/health"
# {"ok":true,"version":"0.4.0","mode":"local","uptime_seconds":16,"agents":["claude","codex","cursor","opencode","simulator"]}
```

## Fire a hook

From this machine, a JSON hook needs no token:

```bash
curl -X POST "$BRIDGE_URL/hooks/claude" \
  -H "Content-Type: application/json" \
  -d '{"hook_type":"UserPromptSubmit","payload":{"session_id":"sess1","prompt":"hello"}}'
```

From another machine, add `-H "Authorization: Bearer $BRIDGE_TOKEN"`.

To send events that are already classified (no parser involved), use
`/hooksRaw/<agent>`, which always needs the token:

```bash
curl -X POST "$BRIDGE_URL/hooksRaw/simulator" \
  -H "Authorization: Bearer $BRIDGE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"events":[{"session_id":"s1","event":{"kind":"turn.started"}}]}'
```

## Raw behaviour controls (broadcast to WS clients)

These endpoints exercise the robot's behaviour without any agent events.
Each broadcasts one JSON frame to every connected WebSocket client; what
the robot does with it is in [`CONTROL.md`](CONTROL.md).

Discover the full catalogue:

```bash
curl -H "Authorization: Bearer $BRIDGE_TOKEN" \
  "$BRIDGE_URL/api/raw/capabilities"
```

Set valence (V) and arousal (A), separately or together:

```bash
curl -X POST "$BRIDGE_URL/api/raw/emotion/set-valence" \
  -H "Authorization: Bearer $BRIDGE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"v": 0.35}'

curl -X POST "$BRIDGE_URL/api/raw/emotion/set-arousal" \
  -H "Authorization: Bearer $BRIDGE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"a": 0.25}'

curl -X POST "$BRIDGE_URL/api/raw/emotion/set-both" \
  -H "Authorization: Bearer $BRIDGE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"v": -0.4, "a": 0.6}'
```

Hold valence at a target (as an open permission prompt does), then let go:

```bash
curl -X POST "$BRIDGE_URL/api/raw/emotion/held-target" \
  -H "Authorization: Bearer $BRIDGE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"driver_id": 1, "target_v": -0.6}'

curl -X POST "$BRIDGE_URL/api/raw/emotion/release-held" \
  -H "Authorization: Bearer $BRIDGE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"driver_id": 1}'
```

Start a verb, fire an overlay, clear the verb:

```bash
curl -X POST "$BRIDGE_URL/api/raw/verb/start" \
  -H "Authorization: Bearer $BRIDGE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"verb":"reading"}'

curl -X POST "$BRIDGE_URL/api/raw/verb/overlay" \
  -H "Authorization: Bearer $BRIDGE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"verb":"attracting_attention","duration_ms":1200}'

curl -X POST "$BRIDGE_URL/api/raw/verb/clear" \
  -H "Authorization: Bearer $BRIDGE_TOKEN"
```

Switch the robot's display mode (`face` / `text` / `debug`):

```bash
curl -X POST "$BRIDGE_URL/api/raw/config/display-mode" \
  -H "Authorization: Bearer $BRIDGE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"display_mode":"face"}'
```

Disable / re-enable arm movement (`true` holds the servo centred; persisted on
the device, so it survives reboot):

```bash
curl -X POST "$BRIDGE_URL/api/raw/config/motors-disabled" \
  -H "Authorization: Bearer $BRIDGE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"motors_disabled":true}'
```

Set the speaker's volume (0 to 100) and mute; either field or both, and the
robot remembers them:

```bash
curl -X POST "$BRIDGE_URL/api/raw/config/sound" \
  -H "Authorization: Bearer $BRIDGE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"sound_volume":40,"sound_muted":false}'
```

Hold the arm at an angle (−90 to 90) for a while:

```bash
curl -X POST "$BRIDGE_URL/api/raw/servo/hold" \
  -H "Authorization: Bearer $BRIDGE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"angle": 30, "duration_ms": 3000}'
```

Set a palette colour by index:

```bash
curl -X POST "$BRIDGE_URL/api/raw/config/set-color" \
  -H "Authorization: Bearer $BRIDGE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"color": 0, "r": 20, "g": 20, "b": 40}'
```

Send an arbitrary WS frame verbatim:

```bash
curl -X POST "$BRIDGE_URL/api/raw/broadcast" \
  -H "Authorization: Bearer $BRIDGE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"type":"emotion.command","action":"modifyValence","params":{"delta_v":0.1}}'
```

## Post a chat message (broadcast only)

```bash
curl -X POST "$BRIDGE_URL/api/messages" \
  -H "Authorization: Bearer $BRIDGE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"content": "What files are in this directory?"}'
```

Response:

```json
{ "chat_id": "chat_<uuid>", "status": "forwarded" }
```

The message is appended to the bridge's chat log and broadcast to
WebSocket clients as `inbound_message`. It does **not** reach the agent:
nothing delivers it into a Claude Code (or any other) session.

Pass an explicit `chat_id` to add to an existing log:

```bash
curl -X POST "$BRIDGE_URL/api/messages" \
  -H "Authorization: Bearer $BRIDGE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"content": "And now the subdirectories?", "chat_id": "chat_abc"}'
```

## Read the chat log

```bash
curl -H "Authorization: Bearer $BRIDGE_TOKEN" \
  "$BRIDGE_URL/api/messages/chat_abc"
```

## Inspect bridge state

```bash
curl -H "Authorization: Bearer $BRIDGE_TOKEN" "$BRIDGE_URL/api/state"
curl -H "Authorization: Bearer $BRIDGE_TOKEN" "$BRIDGE_URL/api/sessions"
```

## See who's connected (robots, apps, browsers)

```bash
curl -H "Authorization: Bearer $BRIDGE_TOKEN" "$BRIDGE_URL/api/clients"
# {"clients":[{"client_id":"ws_…","address":"192.168.1.42","user_agent":"arduino-WebSocket-Client","connected_at":1792834766375,"bus":"local","state":{…}}]}
```

A robot's User-Agent is `arduino-WebSocket-Client`.

## List currently-pending permission requests

```bash
curl -H "Authorization: Bearer $BRIDGE_TOKEN" "$BRIDGE_URL/api/permissions"
# [{"request_id":"perm_f4213ade-…","activity":{"id":"act_…","kind":"shell.exec","tool":"Bash","summary":"ls"},"description":"ls","opened_at":1795611888047}]
```

## Resolve a permission request

Take the `request_id` from the list above. Claude Code's are minted by the
bridge (`perm_<uuid>`); Codex and OpenCode use their own ids.

```bash
curl -X POST "$BRIDGE_URL/api/permissions/perm_f4213ade-d6c1-41e5-abf4-09ad144d48dd" \
  -H "Authorization: Bearer $BRIDGE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"behavior": "allow"}'
```

Response:

```json
{
  "request_id": "perm_f4213ade-d6c1-41e5-abf4-09ad144d48dd",
  "behavior": "allow",
  "applied": true,
  "note": "verdict broadcast only; agent CLI still owns the prompt"
}
```

This doesn't answer the agent's prompt; that still happens in the agent.
It clears the bridge's pending entry and broadcasts `permission_resolved`.
`applied: false` means the bridge had no pending request with that id
(already resolved, or never seen). See the
[bridge README](../../bridge-server/README.md#note-on-permission-verdicts)
for what the robot does (and doesn't do) with it.
