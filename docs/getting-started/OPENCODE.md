# Getting started — OpenCode

Wire OpenCode's plugin event system into the bridge. Unlike Claude /
Codex / Cursor, OpenCode hooks are **JavaScript plugins**, not stdin
commands, so the wiring is "drop a `.js` file in the right directory."

**With the Sultana app running, there's no token or bridge to set up**: its
built-in bridge listens on `127.0.0.1:8787`, which is where the plugin
posts by default, and it accepts hooks from this machine without a token.
Do step 1, then skip to step 3.

## Prerequisites

- OpenCode with the plugin system (`hooks` returned from a plugin's async
  function). It runs plugins on Bun, so `fetch` is available globally
  inside the plugin.
- A clone of this repo, for the plugin:
  `git clone https://github.com/lachlansleight/claude-code-wrapper`

## 1. Install the bridge plugin

OpenCode auto-loads any `.js` / `.ts` file in:

- **Global**: `~/.config/opencode/plugins/`
- **Project**: `<repo>/.opencode/plugins/`

Copy (or symlink) the plugin into the global directory, from your clone:

```bash
mkdir -p ~/.config/opencode/plugins
cp sultana-app/common/bridge/forwarders/opencode-bridge-plugin.js ~/.config/opencode/plugins/agent-bridge.js
# or symlink so future updates apply:
# ln -s "$PWD/sultana-app/common/bridge/forwarders/opencode-bridge-plugin.js" ~/.config/opencode/plugins/agent-bridge.js
```

## 2. Without the Sultana app: start a bridge

Run the standalone bridge as in the
[bridge README](../../sultana-app/common/bridge/README.md#run-the-bridge).
On this machine and port 8787, the plugin needs nothing more.

For a bridge elsewhere, export its address and token before starting
OpenCode (your shell profile is the easiest place):

```bash
export BRIDGE_URL="http://192.168.1.20:8787"
export BRIDGE_TOKEN="the-bridge-token"
```

OpenCode passes the host environment to plugins, and the plugin reads
these when it loads. All its settings are in the
[forwarders README](../../sultana-app/common/bridge/forwarders/README.md).

## 3. Verify

Start OpenCode normally. You should see in its log:

```
[agent-bridge] forwarding to http://127.0.0.1:8787
```

With the Sultana app, send any prompt: the face starts working.

To see the events, watch the bridge's stream on the face editor's Bridge
control page ([`face-editor/README.md`](../../face-editor/README.md),
http://localhost:3999/control) or record it with
`BRIDGE_TOKEN=<token> node sultana-app/common/bridge/scripts/record-ws.mjs /tmp/opencode.jsonl`
(Node 22+). You should see `agent_event` frames with `agent: "opencode"`
and a sequence of `event.kind` values: `turn.started` → `message.user` →
`activity.started` / `activity.finished` for each tool call →
`turn.ended`.

If nothing arrives:

- Check the bridge is up: `curl http://127.0.0.1:8787/api/health`.
- OpenCode logs plugin errors via its built-in logger; check the TUI
  log panel or the OpenCode log file. The plugin swallows failed posts,
  so a down bridge is silent.
- Manual test (no token needed from this machine):
  ```bash
  curl -X POST http://127.0.0.1:8787/hooks/opencode \
    -H "Content-Type: application/json" \
    -d '{"hook_type":"session.created","payload":{"sessionID":"test"}}'
  ```

## What the plugin forwards

`session.created`, `session.deleted`, `session.idle`,
`tool.execute.before`, `tool.execute.after`, `permission.asked`,
`permission.replied`, and `message.updated` for user messages (each
message once, so repeated updates don't start new turns). What each
becomes is in [`HOOK_MAPPING.md`](../bridge/HOOK_MAPPING.md#opencode).

The bridge's OpenCode adapter also understands `session.compacted`,
`todo.updated`, `message.part.updated`, and assistant `message.updated`,
but the plugin doesn't forward them yet, so OpenCode currently gives no
`message.assistant`, `thinking` or `context.compacting` events.

## Notes

- The plugin is **observe-only** — none of the hooks return a value, so
  OpenCode treats them as listeners rather than gates. It will never
  block tool execution or rewrite messages.
- Each post is fire-and-forget with a 500 ms abort
  (`BRIDGE_HOOK_TIMEOUT_MS`). A down bridge never holds up the agent loop.
- If you also use the npm-package style of plugin loading (the `plugin`
  array in `opencode.json`), this drop-in file approach is independent
  and they coexist fine.
