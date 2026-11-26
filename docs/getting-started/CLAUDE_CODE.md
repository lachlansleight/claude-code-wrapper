# Getting started — Claude Code

Wire Claude Code's lifecycle hooks into the bridge so Sultana (the robot,
the Sultana app, or any WebSocket subscriber) can react to Claude's activity.

The **sultana plugin** does this with Claude Code's HTTP hooks: no Node
script per hook and nothing to set in your shell. It needs the bridge on the
**same machine** as Claude Code, on port **8787**.

On a Mac, [the Sultana app](../../sultana-app/macos/README.md) runs the bridge for
you: open the app and skip to step 2. Otherwise, run the standalone bridge.

## Prerequisites

- The Sultana app, or Node.js 20+ for the standalone bridge
- Claude Code with HTTP hooks (2.1.116 is known to work)

## 1. Start the bridge (without the Sultana app)

Build and run the bridge from a clone of this repo, as in the
[bridge README](../../bridge-server/README.md#run-the-bridge).
Keep the default port, 8787. Its `BRIDGE_TOKEN` protects everything that
comes over the network (the robot, the face editor, other machines); hooks
from Claude Code on this machine don't need it. Set `BRIDGE_HOST=0.0.0.0`
if a robot on your WiFi needs to reach the bridge.

Sanity check:

```bash
curl http://127.0.0.1:8787/api/health
# {"ok":true,"version":"0.4.0","mode":"local",...,"agents":["claude","codex","cursor","opencode","simulator"]}
```

## 2. Install the plugin

With the Sultana app, open Settings ▸ Setup ▸ Claude Code and click
**Install Plugin** (Settings opens on Setup the first time you launch the
app). Then start a new Claude Code session, or run `/reload-plugins` in one
that's open.

Without it, in Claude Code:

```
/plugin marketplace add lachlansleight/claude-code-wrapper
/plugin install sultana@sultana
/reload-plugins
```

or from a terminal:

```bash
claude plugin marketplace add lachlansleight/claude-code-wrapper --sparse .claude-plugin sultana-app/common/claude-plugin
claude plugin install sultana@sultana
```

Working from a local checkout instead, add the marketplace by its absolute
path (`/plugin marketplace add /path/to/claude-code-wrapper`).

## 3. Verify

With the Sultana app, type anything in Claude: the face in the Dock starts
working.

To see the events themselves, watch the bridge's WebSocket stream, either
in the bridge's own dashboard (Sultana ▸ Open Dashboard in the app, or the
bridge's address in a browser), on the face editor's Control page
([`face-editor/README.md`](../../face-editor/README.md): `npm run dev`, then
http://localhost:3999/control, with the bridge's token in the header's Key
field or `face-editor/.env`), or by recording it (Node 22+):

```bash
BRIDGE_TOKEN=<token> node bridge-server/scripts/record-ws.mjs /tmp/claude.jsonl
tail -f /tmp/claude.jsonl
```

With the Sultana app's bridge, the token is in Settings ▸ Setup ▸ Robot.
Type anything in Claude. You should see:

- `agent_event` with `agent: "claude"` and `event.kind: "turn.started"`
- followed by `event.kind: "message.user"` carrying the prompt text
- as Claude works, `activity.started` / `activity.finished` for each tool
  call, and `thinking` for text Claude writes between tool calls (the bridge
  reads it from the session transcript)
- on completion, `message.assistant` with the final reply, then
  `event.kind: "turn.ended"`

If nothing arrives: check the bridge is listening on 8787 on the same
machine (the Sultana app's Settings ▸ Bridge shows its status, with Show
Log), and that the plugin loaded (`/plugin`, or `claude plugin list`). If
the bridge isn't running, Claude carries on; each hook fails instantly.

## Updating

Marketplaces Anthropic doesn't run don't auto-update by default. Update with
`/plugin marketplace update sultana` (or turn on auto-update for it in
`/plugin` ▸ Marketplaces), then `/reload-plugins`. With the Sultana app, use
Update Plugin in Settings ▸ Setup ▸ Claude Code after updating the app.

## A bridge on another machine

If the point is a robot on another network, you don't need this: keep the
plugin and the bridge on this machine, and have that bridge relay to a
hosted one. See [`CLOUD.md`](CLOUD.md).

The plugin only reaches a bridge on `127.0.0.1`, and the bridge reads
Claude's session transcript itself, which it can't do from another machine.
For a remote bridge, skip the plugin and run
[`claude-hook-forward.mjs`](../../bridge-server/forwarders/claude-hook-forward.mjs)
as a command hook instead (see the
[forwarders README](../../bridge-server/forwarders/README.md)).
It reads the transcript on Claude's side and posts each hook to
`BRIDGE_URL` with `BRIDGE_TOKEN`, which a remote bridge needs. In
`~/.claude/settings.json`, add one entry per event, each passing the event
name:

```json
{
  "env": { "BRIDGE_URL": "http://192.168.1.20:8787", "BRIDGE_TOKEN": "the-bridge-token" },
  "hooks": {
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "node /path/to/claude-hook-forward.mjs UserPromptSubmit" }] }],
    "PreToolUse": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "node /path/to/claude-hook-forward.mjs PreToolUse" }] }]
  }
}
```

For a hosted bridge, the same forwarder posts straight to a bus: set
`BRIDGE_URL` to the hosted bridge's address, `BRIDGE_TOKEN` to a device key
and `BRIDGE_BUS` to the bus ID (see
[`CLOUD.md`](CLOUD.md#an-agent-on-another-machine)).

The events the Claude adapter handles are the ones the plugin registers, in
[`sultana-app/common/claude-plugin/hooks/hooks.json`](../../sultana-app/common/claude-plugin/hooks/hooks.json);
what each becomes is in [`HOOK_MAPPING.md`](../bridge/HOOK_MAPPING.md#claude).
