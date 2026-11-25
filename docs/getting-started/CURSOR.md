# Getting started — Cursor

Wire Cursor's agent hooks into the bridge. Cursor has no plugin
marketplace for hooks: you drop a `hooks.json` file that points at a
forwarder script, and Cursor picks it up.

**With the Sultana app running, there's no token or bridge to set up**: its
built-in bridge listens on `127.0.0.1:8787`, which is where the forwarder
posts by default, and it accepts hooks from this machine without a token.
Do step 1, then skip to step 3.

## Prerequisites

- Node.js 20+ (the forwarder is a Node script)
- A clone of this repo, for the forwarder:
  `git clone https://github.com/lachlansleight/claude-code-wrapper`
- Cursor **1.7 or newer** (older versions don't support hooks at all).
  Later releases added hooks (agent responses and thoughts, tool use,
  subagents), so use a current version to get all of them.

## 1. Drop in `hooks.json`

Cursor reads from any of these (highest priority first):

- **Project**: `<repo>/.cursor/hooks.json`
- **User**: `~/.cursor/hooks.json`

User-level catches everything you do in Cursor. Project-level scopes to
one repo. Pick whichever fits.

Save this as `~/.cursor/hooks.json`, replacing `<clone>` with the absolute
path to your clone:

```json
{
  "version": 1,
  "hooks": {
    "sessionStart":         [{ "command": "node <clone>/sultana-app/common/bridge/forwarders/cursor-hook-forward.mjs" }],
    "sessionEnd":           [{ "command": "node <clone>/sultana-app/common/bridge/forwarders/cursor-hook-forward.mjs" }],
    "beforeSubmitPrompt":   [{ "command": "node <clone>/sultana-app/common/bridge/forwarders/cursor-hook-forward.mjs" }],
    "afterAgentThought":    [{ "command": "node <clone>/sultana-app/common/bridge/forwarders/cursor-hook-forward.mjs" }],
    "afterAgentResponse":   [{ "command": "node <clone>/sultana-app/common/bridge/forwarders/cursor-hook-forward.mjs" }],
    "preToolUse":           [{ "command": "node <clone>/sultana-app/common/bridge/forwarders/cursor-hook-forward.mjs" }],
    "postToolUse":          [{ "command": "node <clone>/sultana-app/common/bridge/forwarders/cursor-hook-forward.mjs" }],
    "postToolUseFailure":   [{ "command": "node <clone>/sultana-app/common/bridge/forwarders/cursor-hook-forward.mjs" }],
    "beforeShellExecution": [{ "command": "node <clone>/sultana-app/common/bridge/forwarders/cursor-hook-forward.mjs" }],
    "afterShellExecution":  [{ "command": "node <clone>/sultana-app/common/bridge/forwarders/cursor-hook-forward.mjs" }],
    "beforeMCPExecution":   [{ "command": "node <clone>/sultana-app/common/bridge/forwarders/cursor-hook-forward.mjs" }],
    "afterMCPExecution":    [{ "command": "node <clone>/sultana-app/common/bridge/forwarders/cursor-hook-forward.mjs" }],
    "beforeReadFile":       [{ "command": "node <clone>/sultana-app/common/bridge/forwarders/cursor-hook-forward.mjs" }],
    "afterFileEdit":        [{ "command": "node <clone>/sultana-app/common/bridge/forwarders/cursor-hook-forward.mjs" }],
    "subagentStart":        [{ "command": "node <clone>/sultana-app/common/bridge/forwarders/cursor-hook-forward.mjs" }],
    "subagentStop":         [{ "command": "node <clone>/sultana-app/common/bridge/forwarders/cursor-hook-forward.mjs" }],
    "preCompact":           [{ "command": "node <clone>/sultana-app/common/bridge/forwarders/cursor-hook-forward.mjs" }],
    "stop":                 [{ "command": "node <clone>/sultana-app/common/bridge/forwarders/cursor-hook-forward.mjs" }]
  }
}
```

That is every agent hook the bridge's Cursor adapter understands; leave
any out and its events never arrive (without `afterAgentResponse`, for
example, there's no `message.assistant`). The adapter also understands
the Tab hooks `beforeTabFileRead` and `afterTabFileEdit`, but they fire for
Tab completions rather than the agent and only feed activity summaries, so
they're left out.

The forwarder reads Cursor's stdin payload, derives the event name
from `hook_event_name`, and POSTs `{ hook_type, payload }` to
`/hooks/cursor`. It always prints `{}` and exits 0, so it never blocks
Cursor's agent loop.

## 2. Without the Sultana app: start a bridge

Run the standalone bridge as in the
[bridge README](../../sultana-app/common/bridge/README.md#run-the-bridge).
On this machine and port 8787, the forwarder needs nothing more.

For a bridge elsewhere, give the forwarder its address and token, in your
shell profile (then restart Cursor so it inherits them):

```bash
export BRIDGE_URL="http://192.168.1.20:8787"
export BRIDGE_TOKEN="the-bridge-token"
```

or in each command:

```json
{ "command": "BRIDGE_URL=http://192.168.1.20:8787 BRIDGE_TOKEN=xxx node <clone>/sultana-app/common/bridge/forwarders/cursor-hook-forward.mjs" }
```

All the forwarder's settings are in the
[forwarders README](../../sultana-app/common/bridge/forwarders/README.md).

## 3. Verify

With the Sultana app, open Cursor's chat and ask it to do anything: the
face starts working.

To see the events, watch the bridge's stream on the face editor's Bridge
control page ([`face-editor/README.md`](../../face-editor/README.md),
http://localhost:3999/control) or record it with
`BRIDGE_TOKEN=<token> node sultana-app/common/bridge/scripts/record-ws.mjs /tmp/cursor.jsonl`
(Node 22+). You should see `agent_event` frames with `agent: "cursor"`
and a sequence of `event.kind` values: `turn.started` → `message.user` →
`thinking` and `activity.started` / `activity.finished` for each tool
call → `message.assistant` → `turn.ended`.

The narrow Cursor hooks (`beforeShellExecution`, `afterFileEdit`, etc.)
fire alongside `preToolUse`/`postToolUse` — the bridge does **not**
double-emit activities for them. They only fill in an activity's summary
when the tool's own input doesn't give one (see
[`HOOK_MAPPING.md`](../bridge/HOOK_MAPPING.md#cursor)).

If nothing shows up:

- Check the bridge is up: `curl http://127.0.0.1:8787/api/health`.
- Open Cursor's developer console (Help → Toggle Developer Tools) and
  filter for `hook` — Cursor logs hook execution there.
- The forwarder writes errors to stderr (`[bridge:cursor] post failed: …`);
  Cursor surfaces those in the same console.
- Fire the path by hand (no token needed from this machine) to tell
  whether the bridge or the hook wiring is broken:
  ```bash
  curl -X POST http://127.0.0.1:8787/hooks/cursor \
    -H "Content-Type: application/json" \
    -d '{"hook_type":"sessionStart","payload":{"conversation_id":"test"}}'
  ```

## Notes

- The forwarder is **observe-only**. It never blocks tool calls or
  rewrites prompts. If you want guardrails (deny shell commands, etc.),
  write a separate hook that returns a `permission` JSON response —
  don't try to extend this forwarder.
- The forwarder gives up on a post after 500 ms
  (`BRIDGE_HOOK_TIMEOUT_MS`), so a down bridge never holds up the agent.
- `loop_limit` on `stop`/`subagentStop` defaults to 5 in Cursor. Leave
  it; the forwarder doesn't return a `followup_message` so the loop
  exits normally regardless.
- What each Cursor hook becomes, and how its tools are classified, is in
  [`HOOK_MAPPING.md`](../bridge/HOOK_MAPPING.md#cursor).
