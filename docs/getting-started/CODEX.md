# Getting started — Codex CLI

Wire OpenAI Codex CLI's lifecycle hooks into the bridge, with a small
forwarder script that Codex runs for each hook.

**With the Sultana app running, there's no token or bridge to set up**: its
built-in bridge listens on `127.0.0.1:8787`, which is where the forwarder
posts by default, and it accepts hooks from this machine without a token.
Do step 1, then skip to step 3.

## Prerequisites

- Node.js 20+ (the forwarder is a Node script)
- A clone of this repo, for the forwarder:
  `git clone https://github.com/lachlansleight/claude-code-wrapper`
- Codex CLI with hooks support (configurable via `~/.codex/hooks.json` —
  hooks are stable as of recent Codex builds; older builds may need the
  `[features] codex_hooks = true` flag in `~/.codex/config.toml`)

## 1. Drop in `hooks.json`

Codex reads from any of these (highest priority first):

- **Project**: `<repo>/.codex/hooks.json`
- **User**: `~/.codex/hooks.json`

User-level catches every Codex session. Save this as `~/.codex/hooks.json`,
replacing `<clone>` with the absolute path to your clone:

```json
{
  "hooks": {
    "SessionStart": [
      { "hooks": [{ "type": "command", "command": "node <clone>/sultana-app/common/bridge/forwarders/codex-hook-forward.mjs", "timeout": 5 }] }
    ],
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "command": "node <clone>/sultana-app/common/bridge/forwarders/codex-hook-forward.mjs", "timeout": 5 }] }
    ],
    "PreToolUse": [
      { "matcher": ".*", "hooks": [{ "type": "command", "command": "node <clone>/sultana-app/common/bridge/forwarders/codex-hook-forward.mjs", "timeout": 5 }] }
    ],
    "PostToolUse": [
      { "matcher": ".*", "hooks": [{ "type": "command", "command": "node <clone>/sultana-app/common/bridge/forwarders/codex-hook-forward.mjs", "timeout": 5 }] }
    ],
    "PermissionRequest": [
      { "matcher": ".*", "hooks": [{ "type": "command", "command": "node <clone>/sultana-app/common/bridge/forwarders/codex-hook-forward.mjs", "timeout": 5 }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "node <clone>/sultana-app/common/bridge/forwarders/codex-hook-forward.mjs", "timeout": 5 }] }
    ]
  }
}
```

The forwarder reads Codex's stdin payload, pulls `hook_event_name`, and
POSTs `{ hook_type, payload }` to `/hooks/codex`. It exits 0 with no
stdout, which Codex treats as "no opinion, proceed normally."

If your Codex build needs the feature flag, also create
`~/.codex/config.toml`:

```toml
[features]
codex_hooks = true
```

## 2. Without the Sultana app: start a bridge

Run the standalone bridge as in the
[bridge README](../../sultana-app/common/bridge/README.md#run-the-bridge).
On this machine and port 8787, the forwarder needs nothing more.

For a bridge elsewhere, give the forwarder its address and token, in your
shell profile (then restart the terminal so Codex inherits them):

```bash
export BRIDGE_URL="http://192.168.1.20:8787"
export BRIDGE_TOKEN="the-bridge-token"
```

or in the command itself:

```json
{ "type": "command", "command": "BRIDGE_URL=http://192.168.1.20:8787 BRIDGE_TOKEN=xxx node <clone>/sultana-app/common/bridge/forwarders/codex-hook-forward.mjs" }
```

All the forwarder's settings are in the
[forwarders README](../../sultana-app/common/bridge/forwarders/README.md).

## 3. Verify

With the Sultana app, run `codex` and ask it to do anything: the face
starts working.

To see the events, watch the bridge's stream on the face editor's Bridge
control page ([`face-editor/README.md`](../../face-editor/README.md),
http://localhost:3999/control) or record it with
`BRIDGE_TOKEN=<token> node sultana-app/common/bridge/scripts/record-ws.mjs /tmp/codex.jsonl`
(Node 22+). You should see `agent_event` frames with `agent: "codex"` and
a sequence of `event.kind` values: `turn.started` → `message.user` →
`activity.started` / `activity.finished` for each tool call →
`message.assistant` → `turn.ended`.

If nothing arrives:

- Check the bridge is up: `curl http://127.0.0.1:8787/api/health`.
- Codex prints hook execution logs to its TUI debug panel — check there.
- The forwarder's stderr surfaces as hook output in Codex: a failed post
  shows as `[bridge:codex] post failed: …` or `post timeout`.
- Manual test (no token needed from this machine):
  ```bash
  curl -X POST http://127.0.0.1:8787/hooks/codex \
    -H "Content-Type: application/json" \
    -d '{"hook_type":"PreToolUse","payload":{"session_id":"test","tool_name":"Bash","tool_input":{"command":"ls"}}}'
  ```

## Notes

- The forwarder is **observe-only**. It returns no `hookSpecificOutput`,
  so Codex will not block, redirect, or mutate any tool call. If you
  want guardrails (deny destructive commands, etc.), write a separate
  hook that returns a Codex-compatible decision JSON — don't try to
  extend this forwarder.
- The forwarder gives up on a post after 500 ms
  (`BRIDGE_HOOK_TIMEOUT_MS`), so a down bridge never holds up the agent.
  The `"timeout": 5` in the JSON is a defensive cap on top of that.
- What each Codex hook becomes, and how its tools (`Bash`, `apply_patch`,
  `Subagent`, `mcp__*`, …) are classified, is in
  [`HOOK_MAPPING.md`](../bridge/HOOK_MAPPING.md#codex). Add new tool names
  to `sultana-app/common/bridge/src/activity-classify.ts` if Codex
  introduces one the bridge can't classify yet.
