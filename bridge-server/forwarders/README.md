# Hook forwarders

Small scripts that pass an agent's hooks to the bridge, for agents that
can't post them over HTTP themselves. Claude Code doesn't need one: the
`sultana` plugin ([`sultana-app/common/claude-plugin/`](../../sultana-app/common/claude-plugin/README.md))
uses Claude Code's HTTP hooks.

| File | Agent | Wired in | Guide |
|---|---|---|---|
| `codex-hook-forward.mjs` | Codex CLI | a `command` hook per event in `~/.codex/hooks.json` (or `<repo>/.codex/hooks.json`) | [CODEX.md](../../docs/getting-started/CODEX.md) |
| `cursor-hook-forward.mjs` | Cursor | a `command` per event in `~/.cursor/hooks.json` (or `<project>/.cursor/hooks.json`) | [CURSOR.md](../../docs/getting-started/CURSOR.md) |
| `opencode-bridge-plugin.js` | OpenCode | copied into `~/.config/opencode/plugins/` (or `<project>/.opencode/plugins/`) | [OPENCODE.md](../../docs/getting-started/OPENCODE.md) |
| `claude-hook-forward.mjs` | Claude Code with the bridge on **another machine** | a `command` hook per event in `~/.claude/settings.json`, passing the event name | [CLAUDE_CODE.md](../../docs/getting-started/CLAUDE_CODE.md#a-bridge-on-another-machine) |

Each posts `{ hook_type, payload }` to `$BRIDGE_URL/hooks/<agent>` and
always exits 0, so a down or slow bridge never holds up the agent. The
Codex, Cursor and Claude scripts run under Node 20+ and read the hook from
stdin; the OpenCode plugin runs inside OpenCode. `claude-hook-forward.mjs`
also reads Claude's session transcript and sends the assistant's text along
(keeping its place per session in `$TMPDIR/sultana-claude-hook-state.json`),
since a bridge on another machine can't read it.

| Variable | Default | Purpose |
|---|---|---|
| `BRIDGE_URL` | `http://127.0.0.1:8787` | Where the bridge is. |
| `BRIDGE_TOKEN` | *(unset)* | Only for a bridge on another machine: its token, or on a hosted bridge a device key. A bridge on this machine, such as the Sultana app's, takes local hooks without it. |
| `BRIDGE_BUS` | *(unset)* | The bus to publish to, on a hosted bridge. |
| `BRIDGE_RAW` | *(unset)* | `1` to have a hosted bridge pass the whole hook payload on to subscribers that want raw payloads (not the OpenCode plugin). |
| `BRIDGE_HOOK_TIMEOUT_MS` | `500` | How long a post may take before it's dropped. |

## Straight to a hosted bridge

With `BRIDGE_URL` set to a hosted bridge, `BRIDGE_TOKEN` to a device key made
in its dashboard (Devices ▸ Add a machine or tool) and `BRIDGE_BUS` to a bus
ID, each forwarder posts straight to that bus: no bridge is needed on the
agent's machine. A hosted bridge can't read Claude Code's transcript, so use
`claude-hook-forward.mjs`, which sends the assistant's text along.

The other way to publish from a machine without the Sultana app is to run a
bridge there that relays (`--upstream`, in
[`../README.md`](../README.md#relaying-to-a-hosted-bridge)), with the agents
set up as for any local bridge.
