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

## 1. Build and start the bridge (without the Sultana app)

```bash
git clone https://github.com/lachlansleight/claude-code-wrapper
cd claude-code-wrapper/plugin
npm install
npm run build
BRIDGE_TOKEN="$(openssl rand -hex 32)" node dist/index.js
```

`BRIDGE_TOKEN` protects everything that comes over the network (the robot,
the face editor, other machines). Hooks from Claude Code on this machine
don't need it. Set `BRIDGE_HOST=0.0.0.0` if a robot on your WiFi needs to
reach the bridge.

Sanity check from another terminal:

```bash
curl http://127.0.0.1:8787/api/health
# {"ok":true,"version":"0.3.0",...,"agents":["claude","codex","cursor","opencode"]}
```

## 2. Install the plugin

With the Sultana app, open Settings ▸ Claude Code and click **Install Plugin**
(Settings opens by itself the first time you launch the app). Then start a
new Claude Code session, or run `/reload-plugins` in one that's open.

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

Working from a local checkout instead, add the marketplace by path. On
Windows use a Windows-style absolute path with forward slashes
(`C:/Users/...`); Git-Bash paths (`/c/...`) are treated as git remotes and
fail.

If you installed the older `claude-code-bridge` plugin, uninstall it
(`/plugin uninstall claude-code-bridge@claude-code-bridge-local`) and remove
its marketplace: with both on, every hook arrives twice. It has been removed
from this repo.

## 3. Verify

With the Sultana app, type anything in Claude: the face in the Dock starts
working. Otherwise, open `examples/ws-client.html` in a browser, paste your
token, click **Connect**. Type anything in Claude. You should see:

- `agent_event` with `agent: "claude"` and `event.kind: "turn.started"`
- followed by `event.kind: "message.user"` carrying the prompt text
- as Claude works, `activity.started` / `activity.finished` for each tool
  call, and `thinking` for text Claude writes between tool calls (the bridge
  reads it from the session transcript)
- on completion, `event.kind: "turn.ended"` (with optional
  `last_assistant_text`)

If nothing arrives: check the bridge is listening on 8787 on the same
machine (the Sultana app's Settings show the bridge's status, with Show Log),
and that the plugin loaded (`/plugin`, or `claude plugin list`). If the
bridge isn't running, Claude carries on; each hook fails instantly.

## Updating

Marketplaces Anthropic doesn't run don't auto-update by default. Update with
`/plugin marketplace update sultana` (or turn on auto-update for it in
`/plugin` ▸ Marketplaces), then `/reload-plugins`.

## A bridge on another machine

The plugin only reaches a bridge on `127.0.0.1`, and the bridge reads
Claude's session transcript itself, which it can't do from another machine.
For a remote bridge, skip the plugin and run
[`sultana-app/common/bridge/forwarders/claude-hook-forward.mjs`](../../sultana-app/common/bridge/forwarders/claude-hook-forward.mjs)
as a command hook instead. It reads the transcript on Claude's side and posts
each hook to `BRIDGE_URL` with `BRIDGE_TOKEN`. In `~/.claude/settings.json`,
add one entry per event, each passing the event name:

```json
{
  "env": { "BRIDGE_URL": "http://192.168.1.20:8787", "BRIDGE_TOKEN": "the-bridge-token" },
  "hooks": {
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "node /path/to/claude-hook-forward.mjs UserPromptSubmit" }] }],
    "PreToolUse": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "node /path/to/claude-hook-forward.mjs PreToolUse" }] }]
  }
}
```

The events the Claude adapter handles are the ones the plugin registers, in
[`sultana-app/common/claude-plugin/hooks/hooks.json`](../../sultana-app/common/claude-plugin/hooks/hooks.json).
