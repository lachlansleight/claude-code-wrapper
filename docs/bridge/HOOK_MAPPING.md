# Hook mapping

How each agent's hooks and tools map onto the shared `AgentEvent`
vocabulary ([`OBJECT_INTERFACE.md`](OBJECT_INTERFACE.md)). This is the one
place the per-agent mapping is written down.

Source of truth: the parsers in
[`sultana-app/common/bridge/src/adapters/`](../../sultana-app/common/bridge/src/adapters/)
and the tool table in
[`activity-classify.ts`](../../sultana-app/common/bridge/src/activity-classify.ts).

A hook arrives at `POST /hooks/<agent>` and the agent name picks the
parser: `claude`, `codex`, `cursor`, `opencode`, or `simulator` (which
emits nothing; synthetic events go through `/hooksRaw` or the WebSocket
instead, see [`CONTROL.md`](CONTROL.md)). One hook can become several
events, sent in the order listed. Every event carries the hook's session id
in the envelope.

## Specific → generic

### Claude

The bridge takes Claude hooks in two shapes at `POST /hooks/claude`: the raw
hook JSON from Claude Code's HTTP hooks (the `sultana` plugin; the hook names
itself in `hook_event_name`), or `{ hook_type, payload }` from
`forwarders/claude-hook-forward.mjs`, for a bridge on another machine.

Claude's hooks don't include the text Claude writes between tool calls. For
raw hooks, the bridge reads it from the session transcript
(`transcript_path`) on `PostToolUse` and `Stop`, and attaches the assistant
text blocks written since its last read as `assistant_text`
([`transcript.ts`](../../sultana-app/common/bridge/src/transcript.ts)). That
needs the bridge on the same machine as Claude Code; the forwarder does the
same on Claude's side. Any hook except `Stop` that carries `assistant_text`
emits one `thinking` per block before its own events.

| Claude hook | Generic event(s) emitted | Notes |
|---|---|---|
| `SessionStart` | `session.started` | `cause` from `payload.source` (`startup`, `resume`, `clear`, else `unknown`) |
| `SessionEnd` | `session.ended` | Cause currently `unknown`. Resolves a pending permission (deny) first |
| `UserPromptSubmit` | `turn.started`, `message.user` | Prompt copied from `payload.prompt`. Resolves a pending permission (deny) first |
| `PreToolUse` | `activity.started` | Activity from `tool_name`, `tool_input`, `tool_use_id` |
| `PostToolUse` | `thinking` (per transcript block), `activity.finished` (+ `todo.updated` for `TodoWrite`) | `todo.updated` emitted when `tool_name === TodoWrite` and `todos` parse succeeds. Resolves a pending permission for the same tool (allow) first |
| `PostToolUseFailure` | `activity.failed` | The tool ran and failed. `error_message` from `payload.error` (trimmed to 300 chars), `failure_kind` `error` (or `unknown` if `is_interrupt`), `duration_ms`. Resolves a pending permission for the same tool (allow) first |
| `PermissionRequest` | `permission.requested` | Claude is showing a permission prompt. The payload has no `tool_use_id`, so the bridge makes up `request_id` (`perm_<uuid>`) and remembers one pending request per session. A request already pending in the session is resolved (deny) first |
| `PermissionDenied` | `activity.failed` | Auto mode's classifier refused the tool; it never runs and no `PostToolUse*` follows. `failure_kind: permission_denied`, `error_message` from `payload.reason`. Resolves a pending permission for the same tool (deny) |
| `Stop` | `message.assistant` (`final: true`, if there's text), `turn.ended` (`cause: completed`) | Text is the last `assistant_text` block (earlier blocks from that read are dropped), else Claude's `last_assistant_message`; it is also `last_assistant_text`. Resolves a pending permission (deny) first |
| `StopFailure` | `turn.ended` (`cause: error`) | The turn ended on an API error. `error` from `payload.error` (e.g. `rate_limit`), `last_assistant_text` from `payload.last_assistant_message`. Resolves a pending permission (deny) first |
| `SubagentStop` | `subagent.finished` | `subagent_id` is the session id |
| `PreCompact` | `context.compacting` | Optional trigger from `payload.trigger` (`auto`/`manual`) |
| `Notification` | `notification` | Claude's "Claude needs your permission to use …" arrives here about 6 s into a waiting prompt. `Claude is waiting for your input` is dropped |
| any other hook | `unknown` | Default fallback |

Claude has no hook for the user's answer to a permission prompt, so
`permission.resolved` is inferred: the same tool's `PostToolUse` or
`PostToolUseFailure` means it ran (allow); `PermissionDenied`, a new
`PermissionRequest`, or the turn or session ending first, means it didn't
(deny). Matching on the tool name keeps parallel tool calls in one batch
from resolving each other. The resolution's `scope` is `unknown`. The
pending state is in memory in the adapter, so a bridge restart forgets it.

There is no `subagent.started` for Claude: the tool call that starts a
subagent is an ordinary activity (`Task` → `subagent.spawn`).

### Codex

| Codex hook | Generic event(s) emitted | Notes |
|---|---|---|
| `SessionStart` | `session.started` | `cause` from `payload.source` |
| `UserPromptSubmit` | `turn.started`, `message.user` | Prompt from `payload.prompt` |
| `PreToolUse` | `activity.started` | Activity from `tool_name`, `tool_input`, `tool_use_id` |
| `PostToolUse` | `activity.failed` OR `activity.finished` (+ optional `todo.updated`) | If `error`/`error_message` is present => `activity.failed` (`failure_kind: error`); else `activity.finished`; `TodoWrite` also emits `todo.updated` |
| `PermissionRequest` | `permission.requested` | Needs `request_id` (else `unknown`); optional activity and `description` |
| `Stop` | `message.assistant` (if there's text), `turn.ended` (`cause: completed`) | Text from `payload.last_assistant_message` |
| any other hook | `unknown` | Default fallback |

Codex events have no `turn_id`, and nothing produces `session.ended` or
`permission.resolved`.

### Cursor

The session id is `conversation_id` (or `session_id`); `generation_id`
becomes `turn_id` on prompt, response, thought, stop and tool events.

| Cursor hook | Generic event(s) emitted | Notes |
|---|---|---|
| `sessionStart` | `session.started` | Cause fixed to `startup` |
| `sessionEnd` | `session.ended` | Cause currently `unknown` |
| `beforeSubmitPrompt` | `turn.started`, `message.user` | Prompt from `payload.prompt` |
| `afterAgentResponse` | `message.assistant` | `final: true`; text from `text`/`response`/`content` |
| `afterAgentThought` | `thinking` | Text from `text`/`thought`/`content` |
| `preToolUse` | `activity.started` OR `agent.question` OR nothing | `ask_question` => `agent.question` (text from the input's `question`/`prompt`/`text`, options from `options`/`suggestions`); `fetch_rules` dropped; otherwise `activity.started` |
| `postToolUse` | `activity.finished` or nothing | `duration_ms` from `payload.duration`; `content_length` from the `tool_output` JSON. `fetch_rules`/`ask_question` dropped |
| `postToolUseFailure` | `activity.failed` or nothing | `error_message` from `error`/`error_message`/`message`, `failure_kind: error`. `fetch_rules`/`ask_question` dropped |
| `stop` | `turn.ended` | Cause `completed` |
| `subagentStart` | `subagent.started` | `subagent_id`, `subagent_type`, `task` (or `prompt`) if present |
| `subagentStop` | `subagent.finished` | Cause `completed` |
| `preCompact` | `context.compacting` | No trigger mapped |
| `beforeShellExecution`, `afterShellExecution` | none | Summary hint: `command` |
| `beforeMCPExecution`, `afterMCPExecution` | none | Summary hint: `server_url`/`url` |
| `beforeReadFile`, `afterFileEdit` | none | Summary hint: `file_path`/`path` |
| `beforeTabFileRead`, `afterTabFileEdit` | none | Summary hint, as above. These fire for Tab completions, not the agent |
| any other hook | `unknown` | Default fallback |

The narrow hooks fire alongside `preToolUse`/`postToolUse` with more
detail (the raw shell command, the MCP server). The bridge never makes
activities from them: it keeps the hint by `tool_use_id` for five minutes,
and a `preToolUse` with that id uses it when the summary builder finds
nothing in the tool's input.

### OpenCode

| OpenCode hook | Generic event(s) emitted | Notes |
|---|---|---|
| `session.created` | `session.started` | Cause fixed to `startup` |
| `session.deleted` | `session.ended` | Cause currently `unknown` |
| `session.idle` | `turn.ended` | Cause `completed`; also clears internal turn-tracking state |
| `session.compacted` | `context.compacting` | |
| `tool.execute.before` | `activity.started` | Tool from `tool`/`tool_name`/`name`, input from `input`/`tool_input`, id from `callID`/`tool_use_id`/`id` |
| `tool.execute.after` | `activity.failed` OR `activity.finished` (+ optional `todo.updated`) | Error => failed; `tool=todo` may also emit `todo.updated` |
| `todo.updated` | `todo.updated` | Uses `payload.todos` or `payload.items` |
| `permission.asked` | `permission.requested` | Requires `permissionID`/`id`; optional activity, `description` from `title` |
| `permission.replied` | `permission.resolved` | `response` `once`/`always` => allow (with that scope); otherwise deny |
| `message.updated`, `message.part.updated` | `thinking` OR user turn/message OR assistant message | `partType`/`type` = `thinking` => `thinking`; role (`role` or `message.role`) `user` => `turn.started` + `message.user` on the first user message of a turn, `message.user` after; `assistant` => `message.assistant` (`final: true`); otherwise nothing |
| any other hook | `unknown` | Default fallback |

The OpenCode plugin in this repo
([`opencode-bridge-plugin.js`](../../sultana-app/common/bridge/forwarders/opencode-bridge-plugin.js))
forwards only `session.created`, `session.deleted`, `session.idle`,
`tool.execute.before`, `tool.execute.after`, `permission.asked`,
`permission.replied`, and `message.updated` for user messages (once per
message id). So from OpenCode there is currently no `message.assistant`,
`thinking`, `context.compacting` or standalone `todo.updated`, though the
adapter handles them.

## Tools → activity kind

`activity.*` events classify the tool with `classifyTool(agent, tool)`. The
match is case-sensitive, and any tool starting `mcp__` is `mcp.call` for
every agent.

| Activity kind | Claude | Codex | Cursor | OpenCode |
|---|---|---|---|---|
| `file.read` | `Read` | - | `Read` | `read` |
| `file.write` | `Write`, `Edit`, `MultiEdit` | `apply_patch`, `ApplyPatch` | `Write` | `write`, `edit` |
| `file.delete` | - | - | `Delete` | - |
| `shell.exec` | `Bash` | `Bash`, `Shell` | `Shell` | `bash`, `shell` |
| `shell.background` | `BashOutput`, `KillShell`, `KillBash` | - | - | - |
| `search.code` | `Grep` | - | `Grep`, `SemanticSearch` | `grep` |
| `search.files` | `Glob` | - | `SearchFiles` | `glob` |
| `web.fetch` | `WebFetch` | - | `Browser` | `webfetch` |
| `web.search` | `WebSearch` | - | `WebSearch` | `websearch` |
| `mcp.call` | `mcp__*` | `mcp__*` | `mcp__*` | `mcp__*` |
| `todo.write` | `TodoWrite` | `TodoWrite` | - | `todo` |
| `subagent.spawn` | `Task` | `Subagent` | `Task` | - |
| `notebook.edit` | `NotebookEdit` | `EditNotebook` | - | - |
| `image.generate` | - | `GenerateImage` | `ImageGeneration` | - |
| `plan.exit` | `ExitPlanMode` | - | - | - |
| `tool.unknown` | anything else | anything else | anything else | anything else |

Cursor's `ask_question` and `fetch_rules` never become activities (see
[Cursor](#cursor)).

`ActivityRef.summary` comes from
[`activity-summary.ts`](../../sultana-app/common/bridge/src/activity-summary.ts),
keyed by tool name: the basename of the file for file tools
(`file_path`, `notebook_path`, `path`, `target_file`), the `command` for
shells, the `pattern` or `query` for searches, the URL's host for fetches,
the `query` for web searches, the subagent type or description for
`Task`/`Subagent`, "N items" for todo tools, the prompt for image tools,
and the tool name without `mcp__` for MCP tools. Anything else has an empty
summary.

Known gaps:

- Claude Code's `Agent` tool (how it starts subagents) and its
  `TaskCreate`/`TaskUpdate` tools aren't in the table yet, so they arrive
  as `tool.unknown`.
- Cursor's `Delete`, `SemanticSearch`, `SearchFiles`, `Browser` and
  `ImageGeneration` have no summary rule, so their summary is empty unless
  a narrow hook left a hint.

## Generic → specific

| Generic event | Claude | Codex | Cursor | OpenCode |
|---|---|---|---|---|
| `session.started` | `SessionStart` | `SessionStart` | `sessionStart` | `session.created` |
| `session.ended` | `SessionEnd` | - | `sessionEnd` | `session.deleted` |
| `turn.started` | `UserPromptSubmit` | `UserPromptSubmit` | `beforeSubmitPrompt` | `message.updated`/`message.part.updated` (role `user`, first in turn) |
| `turn.ended` | `Stop` (`completed`); `StopFailure` (`error`) | `Stop` | `stop` | `session.idle` |
| `message.user` | `UserPromptSubmit` | `UserPromptSubmit` | `beforeSubmitPrompt` | `message.updated`/`message.part.updated` (role `user`) |
| `message.assistant` | `Stop` (last transcript text, else `last_assistant_message`) | `Stop` (if `last_assistant_message`) | `afterAgentResponse` | `message.updated`/`message.part.updated` (role `assistant`) † |
| `thinking` | transcript text attached to `PostToolUse` | - | `afterAgentThought` | `message.updated`/`message.part.updated` (`type`/`partType` `thinking`) † |
| `activity.started` | `PreToolUse` | `PreToolUse` | `preToolUse` (except `ask_question`/`fetch_rules`) | `tool.execute.before` |
| `activity.finished` | `PostToolUse` | `PostToolUse` (no error) | `postToolUse` (except `ask_question`/`fetch_rules`) | `tool.execute.after` (no error) |
| `activity.failed` | `PostToolUseFailure`; `PermissionDenied` | `PostToolUse` (with `error`/`error_message`) | `postToolUseFailure` | `tool.execute.after` (with `error`/`error_message`) |
| `permission.requested` | `PermissionRequest` | `PermissionRequest` | - | `permission.asked` |
| `permission.resolved` | inferred (see [Claude](#claude)) | - | - | `permission.replied` |
| `todo.updated` | `PostToolUse` when `tool_name=TodoWrite` | `PostToolUse` when `tool_name=TodoWrite` | - | `tool.execute.after` when `tool=todo`; `todo.updated` † |
| `subagent.started` | - | - | `subagentStart` | - |
| `subagent.finished` | `SubagentStop` | - | `subagentStop` | - |
| `agent.question` | - | - | `preToolUse` with `tool_name=ask_question` | - |
| `context.compacting` | `PreCompact` | - | `preCompact` | `session.compacted` † |
| `notification` | `Notification` | - | - | - |
| `unknown` | any unmapped hook | any unmapped hook | any unmapped hook | any unmapped hook |

† The adapter handles it, but this repo's OpenCode plugin doesn't forward
that hook.
