# Agent event interface

Canonical event vocabulary the bridge emits over WebSocket. Each event
is a translation of one or more native hook payloads from a specific
agentic coding platform (Claude Code, Cursor, Codex, OpenCode) into
a shape that any consumer can react to without knowing which platform
produced it.

**The bridge has no opinion about presentation.** It does not know what
"thinking" looks like, when a robot should sleep, or how long to linger
on a tool. Those decisions live entirely in the consumer (e.g. the ESP32
firmware). The bridge's job is: receive a vendor-specific payload,
classify it, emit an `AgentEvent`.

How each agent's hooks and tools map onto this vocabulary is in
[`HOOK_MAPPING.md`](HOOK_MAPPING.md). The other WebSocket frames
(`hello`, `active_sessions`, control frames) are in the
[bridge README](../../bridge-server/README.md#websocket-api).

## Design principles

1. **Classified, not raw.** The bridge emits a single normalised
   `AgentEvent` shape across all vendors. Vendor-native payloads are
   parsed, and the classified form is what consumers (firmware, browser
   clients) act on. The payload itself goes only to subscribers that ask
   for it, as a separate `raw_hook` frame (see the
   [bridge README](../../bridge-server/README.md#raw-hook-payloads)). This
   keeps `agent_event` frames small enough for resource-constrained
   consumers and enforces the abstraction boundary.
2. **Lifecycle, not state.** Events describe *things that happened*
   (prompt submitted, tool started, turn ended). They never describe
   *what state the agent is in* — that's the consumer's interpretation.
3. **Activities, not tools.** Tool names like `Bash`, `apply_patch`,
   `Shell` and `bash` get collapsed into a small `ActivityKind` enum so
   the consumer doesn't have to maintain a per-vendor lookup table.
   Unmapped tools fall through to `tool.unknown` with the original name
   preserved.
4. **No personality.** No `idle` / `thinking` / `excited` / `blocked`.
   Those are derived states; the consumer derives them.

## Top-level envelope

Every event the bridge emits over WebSocket is wrapped:

```ts
type AgentName = 'claude' | 'cursor' | 'codex' | 'opencode' | 'simulator'

interface AgentEventEnvelope {
  type: 'agent_event'
  agent: AgentName
  ts: number                  // ms since epoch: the bridge's clock, or the publisher's when it sent one (a relay)
  session_id?: string         // agent's own session/conversation id, if known
  turn_id?: string            // per-turn id when the platform exposes one
  event: AgentEvent           // the classified event (below)
  device_id?: string          // hosted bridge only: the device that published it
}
```

A client that connects with `max_text=<n>` gets every string in the envelope
shortened to at most `n` characters, ending in `…`. The robot asks for 1500.

`agent`, `session_id`, `turn_id`, and `ts` are duplicated outside
`event` deliberately so consumers can route/filter without needing to
discriminate the union first.

`simulator` is for synthetic events: the WebSocket `emit_agent_event`
message and `POST /hooksRaw/simulator`, used by the pretend agent on a
bus's page of the site (see [`CONTROL.md`](CONTROL.md)). Its parser turns real hooks
into nothing.

## AgentEvent — the classified event

```ts
type AgentEvent =
  | SessionStartedEvent
  | SessionEndedEvent
  | TurnStartedEvent
  | TurnEndedEvent
  | UserMessageEvent
  | AssistantMessageEvent
  | ThinkingEvent
  | ActivityStartedEvent
  | ActivityFinishedEvent
  | ActivityFailedEvent
  | PermissionRequestedEvent
  | PermissionResolvedEvent
  | TodoUpdatedEvent
  | SubagentStartedEvent
  | SubagentFinishedEvent
  | AgentQuestionEvent
  | ContextCompactingEvent
  | NotificationEvent
  | UnknownEvent
```

Some optional fields are in the vocabulary for platforms that could fill
them but no adapter sets yet: `SessionEndedEvent.duration_ms`,
`ActivityFinishedEvent.output_preview` and
`ContextCompactingEvent.context_usage_percent`.

### Session

```ts
interface SessionStartedEvent {
  kind: 'session.started'
  // Why this session began. 'startup' = fresh launch, 'resume' = picking
  // up an existing transcript, 'clear' = `/clear`-like reset.
  cause?: 'startup' | 'resume' | 'clear' | 'unknown'
}

interface SessionEndedEvent {
  kind: 'session.ended'
  cause?: 'completed' | 'aborted' | 'error' | 'window_close' | 'user_close' | 'unknown'
  duration_ms?: number
}
```

### Turn (one user→agent→user round-trip)

A turn opens on a user prompt (`turn.started`) and closes when the agent
stops (`turn.ended`). Only Cursor has a turn id (`generation_id`), which
the bridge passes on as `turn_id`; for the other agents a turn is just
what lies between the two events.

```ts
interface TurnStartedEvent {
  kind: 'turn.started'
  prompt?: string             // user prompt text if available
}

interface TurnEndedEvent {
  kind: 'turn.ended'
  cause?: 'completed' | 'aborted' | 'error' | 'unknown'
  error?: string                // agent's error code when cause is 'error' (Claude StopFailure: e.g. 'rate_limit')
  last_assistant_text?: string  // best-effort summary of agent's final reply
}
```

### Messages

Most platforms expose user/assistant content somewhere. Capture it when
it's available; consumers shouldn't rely on it being present.

```ts
interface UserMessageEvent {
  kind: 'message.user'
  text: string
}

interface AssistantMessageEvent {
  kind: 'message.assistant'
  text: string
  // True when this is the final reply of a turn (last assistant message
  // before TurnEnded). False/undefined for partials; every adapter
  // currently sends only final replies.
  final?: boolean
}

// Text the agent writes or thinks mid-turn: Claude's text between tool
// calls (read from its transcript), Cursor's afterAgentThought, OpenCode's
// thinking parts.
interface ThinkingEvent {
  kind: 'thinking'
  text: string
}
```

### Activities

The unified replacement for "tool use." An activity has a *kind*
(what the agent is conceptually doing) and keeps the underlying tool
name.

```ts
type ActivityKind =
  | 'file.read'         // read a file
  | 'file.write'        // create/edit/overwrite a file (Edit, Write, MultiEdit, apply_patch, ...)
  | 'file.delete'       // remove a file (Cursor's Delete)
  | 'shell.exec'        // run a shell/bash command
  | 'shell.background'  // BashOutput, KillShell — interact with a running shell
  | 'search.code'       // Grep, semantic search
  | 'search.files'      // Glob / file-name search
  | 'web.fetch'         // WebFetch — pull a URL
  | 'web.search'        // WebSearch — query a search engine
  | 'mcp.call'          // any mcp__* tool call
  | 'todo.write'        // TodoWrite / todo
  | 'subagent.spawn'    // Task / Subagent — start a nested agent
  | 'notebook.edit'     // Jupyter / NotebookEdit
  | 'image.generate'    // GenerateImage and similar
  | 'plan.exit'         // ExitPlanMode and similar control-flow tools
  | 'tool.unknown'      // anything we couldn't classify

interface ActivityRef {
  // Stable id for correlating started/finished/failed across the same
  // activity. Matches the platform's tool_use_id when available; we
  // mint one otherwise (act_<uuid>).
  id: string
  kind: ActivityKind
  // Original vendor-side tool name, e.g. 'Bash', 'apply_patch', 'Shell',
  // 'read'. Always preserved so consumers can render or filter by it.
  tool: string
  // Short human-friendly summary, ≤80 chars. e.g. "ls -la",
  // "index.ts" (file basename), "example.com" (URL host). Empty string
  // when no useful detail is available.
  summary: string
}

interface ActivityStartedEvent {
  kind: 'activity.started'
  activity: ActivityRef
}

interface ActivityFinishedEvent {
  kind: 'activity.finished'
  activity: ActivityRef
  duration_ms?: number
  // When the platform exposes the tool result, a *truncated* preview.
  output_preview?: string
  // Byte length of the tool's output when the platform reports it
  // (Cursor's Read/Write `content_length`). For display only.
  content_length?: number
}

interface ActivityFailedEvent {
  kind: 'activity.failed'
  activity: ActivityRef
  duration_ms?: number
  error_message?: string
  failure_kind?: 'timeout' | 'error' | 'permission_denied' | 'unknown'
}
```

### Permissions

```ts
interface PermissionRequestedEvent {
  kind: 'permission.requested'
  // The agent's id when it has one (Codex request_id, OpenCode
  // permissionID); otherwise minted by the bridge (Claude: perm_<uuid>).
  request_id: string
  activity?: ActivityRef      // the activity gated by this request, if known
  description?: string        // human-friendly text from the agent
}

interface PermissionResolvedEvent {
  kind: 'permission.resolved'
  request_id: string
  decision: 'allow' | 'deny'
  // Some platforms distinguish "allow once" vs "allow always". We
  // collapse to allow|deny but expose the original via this hint.
  scope?: 'once' | 'session' | 'always' | 'unknown'
}
```

For Claude Code, which has no hook for the user's answer,
`permission.resolved` is inferred from what happens next (see
[`HOOK_MAPPING.md`](HOOK_MAPPING.md#claude)).

### Todos

```ts
interface TodoItem {
  text: string
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled'
}

interface TodoUpdatedEvent {
  kind: 'todo.updated'
  items: TodoItem[]
}
```

### Subagents

Distinct from activities: a subagent is a long-running nested task that
emits its own activities. Treat it like a session-within-a-session. Only
Cursor reports a subagent starting; for Claude and Codex the tool call that
starts one is an activity of kind `subagent.spawn`.

```ts
interface SubagentStartedEvent {
  kind: 'subagent.started'
  subagent_id: string
  subagent_type?: string      // e.g. 'general-purpose', 'code-reviewer'
  task?: string               // initial instruction
}

interface SubagentFinishedEvent {
  kind: 'subagent.finished'
  subagent_id: string
  cause?: 'completed' | 'aborted' | 'error' | 'unknown'
}
```

### Agent asking the user

Some platforms have a dedicated tool for the agent to pause and ask the
user a clarifying question (Cursor's `ask_question`). Surfaced as a
first-class event because it's user-actionable — the consumer probably
wants to render it differently from a regular assistant message.

```ts
interface AgentQuestionEvent {
  kind: 'agent.question'
  text: string                // the question the agent is asking
  options?: string[]          // suggested answers when the platform provides them
}
```

### Context / housekeeping

```ts
interface ContextCompactingEvent {
  kind: 'context.compacting'
  trigger?: 'auto' | 'manual'
  context_usage_percent?: number
}

interface NotificationEvent {
  kind: 'notification'
  // Platform-specific notification text. No structure imposed.
  text?: string
}

interface UnknownEvent {
  kind: 'unknown'
  // A hook the adapter doesn't map. Lets consumers see that something
  // happened without breaking on unknown union members.
}
```

## Status

The bridge emits a single typed WebSocket frame for agent activity,
`agent_event`, matching the `AgentEventEnvelope` shape above. Personality
derivation lives in consumers (the firmware in `robot/sultana-bot-v4/` and
`robot/sultana-bot-v3/`, and the Sultana app, which runs the same code),
not the bridge.

Implemented by, in `bridge-server/src/`:

- [`agent-event.ts`](../../bridge-server/src/agent-event.ts) — type vocabulary
- [`activity-classify.ts`](../../bridge-server/src/activity-classify.ts) — tool name → `ActivityKind`
- [`activity-summary.ts`](../../bridge-server/src/activity-summary.ts) — `ActivityRef.summary` builder
- [`adapters/`](../../bridge-server/src/adapters/) — per-agent
  parsers returning `ParsedEvent[]`
- [`publish.ts`](../../bridge-server/src/publish.ts) — wraps each parsed
  event in an envelope and puts it on a bus;
  [`ws.ts`](../../bridge-server/src/ws.ts) broadcasts it to the bus's
  subscribers
