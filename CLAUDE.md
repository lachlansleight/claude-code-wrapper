# CLAUDE.md

Orientation for Claude Code sessions working on this repo. Read
[`README.md`](README.md) for the project quickstart and
[`docs/README.md`](docs/README.md) for the full doc index. This file
calls out what's not obvious from those.

## Current shape

A **standalone agent-agnostic bridge**: a Node HTTP/WS service that
ingests lifecycle hooks from any agentic CLI (Claude Code, Codex, Cursor,
OpenCode), parses them into a shared `AgentEvent` vocabulary, and
broadcasts envelopes over WebSocket. The ESP32-S3 firmware in
[`robot/`](robot/README.md) is the canonical consumer: `sultana-bot-v4` (the
next body, now the primary target) and `sultana-bot-v3` (the robot built
today). The robot is called Sultana;
[`sultana-app/macos/`](sultana-app/macos/README.md) is a macOS app that runs
the same firmware code to show the robot in the Dock and on the desktop.

The bridge has **no opinion about presentation**. It emits lifecycle
events (turn started, activity started/finished, permission requested),
not derived states. Behaviour derivation lives in the firmware
(`VerbSystem` + `EmotionSystem` + `EventRouter`).

Source lives in `sultana-app/common/bridge/src/`. Compiled output is
`sultana-app/common/bridge/dist/`. The Claude Code plugin only registers
hooks that POST to the bridge. On a Mac, the Sultana app runs a bundled copy
of the bridge (built into the app by its "Embed Bridge and Plugin" build
phase); otherwise start it separately
(`node sultana-app/common/bridge/dist/index.js`).

## Repo layout

```
sultana-app/                  # the desktop app and what it bundles
  common/                     # shared by every platform's app
    bridge/                   # the bridge service (Node)
      src/
        index.ts, http.ts, ws.ts, bus.ts, state.ts
        agent-event.ts        # canonical event vocabulary (in code)
        activity-classify.ts  # tool name → ActivityKind table
        activity-summary.ts   # ActivityRef.summary builder
        adapters/{claude,codex,cursor,opencode,index,types}.ts
        transcript.ts         # mid-turn assistant text from Claude transcripts
        auth.ts, logger.ts, firebase.ts, types.ts, mojibake.ts, dotenv.ts
      forwarders/             # hook forwarders: Codex, Cursor, OpenCode; Claude Code with a remote bridge
      scripts/bundle.mjs      # esbuild: the bridge as one file, for the app
      scripts/record-ws.mjs   # record a bridge session as JSONL (fixtures, replay)
    claude-plugin/            # the Claude Code plugin: hooks.json only (HTTP hooks)
  macos/                      # the Sultana macOS app (Xcode project; links SultanaCore)
    bridge/                   # Embed Bridge and Plugin build phase, the pinned Node (node.env, fetch-node.sh), its entitlements
    install.sh, release.sh    # local install; signed + notarised DMG for others (docs/INSTALL.md)
robot/                        # the physical robot
  sultana-bot-v3/             # ESP32-S3 firmware for the robot that exists today (240 px GC9A01, servo)
    host/                     # SultanaCore: the firmware built for a desktop, replay CLI, fixtures, make test
  sultana-bot-v4/             # firmware for the next body: Waveshare ESP32-S3-Touch-LCD-1.85 (its README.md)
    host/                     # its own copy of the host build; also simulates the stepper
  cad/                        # parametric build123d model of the body (robot/cad/README.md)
face-editor/                  # Next.js face editor (TS port of the face engine); /control drives the robot via the bridge
.claude-plugin/marketplace.json
docs/                         # all documentation (start at docs/README.md)
```

`robot/sultana-bot-v3/` is the firmware on the built robot.
`robot/sultana-bot-v4/` is the primary target and the one the Sultana app
links (360×360 frames, a float arm angle). It started as a copy of v3 for new
hardware (360 px ST77916 over QSPI, X27.168 stepper, LED ring, touch,
speaker, mic, IMU) and is free to diverge; it will replace
`robot/sultana-bot-v3/` once the new body works. Behaviour fixes that apply
to both need making in both. The firmware quick-map below describes
`robot/sultana-bot-v3/`; where `robot/sultana-bot-v4/` differs,
`robot/sultana-bot-v4/README.md` says how.

## Bridge architecture

```
   adapters/<name>.ts ── parse ──► ParsedEvent[]
                                       │
                                       ▼
                                    bus.ts
                                       │
              ┌────────────────────────┼────────────────────┐
              ▼                        ▼                    ▼
            ws.ts                 firebase.ts            state.ts
        (broadcast)          (mirror to RTDB)      (in-mem store)
```

The single bus channel of note is `agent_event` — `AgentEventEnvelope`
broadcast as-is over WebSocket. See
[`docs/bridge/OBJECT_INTERFACE.md`](docs/bridge/OBJECT_INTERFACE.md)
for the union of `event.kind` values, and
[`docs/bridge/HOOK_MAPPING.md`](docs/bridge/HOOK_MAPPING.md) for the
per-agent translation tables.

### Parsers

`getParser(name)` returns `undefined` for unknown agents. Each parser
exposes `parse({ hook_type, payload }) → ParsedEvent[]`. One native hook
can fan out into multiple events (e.g. `UserPromptSubmit` →
`[turn.started, message.user]`; `PostToolUse` for `TodoWrite` →
`[activity.finished, todo.updated]`).

When adding a new agent: copy `claude.ts` and remap. Add the agent's
tool names to `activity-classify.ts`. Add per-tool summary helpers in
`activity-summary.ts` if the existing keys (`file_path`, `command`,
`pattern`, `query`, `url`) don't match.

`activity-classify.ts` is the single source of truth for tool →
ActivityKind. `AgentEvents::classifyActivity` in the firmware mirrors
the same idea but on the consumer side, classifying for read/write
heuristics — they are intentionally separate.

### Permissions

`state.ts` holds a `Map<request_id, PendingPermission>` keyed by id. The
HTTP layer adds entries on `permission.requested`, removes them on
`permission.resolved`.

The bridge cannot push verdicts into the agent CLI; `POST /api/permissions/:id`
only clears local state
and broadcasts a resolve. The terminal user still has to answer the
agent's own prompt. Claude Code has no hook for the verdict, so the Claude
adapter keeps one pending request per session and infers the resolution
(see `docs/bridge/HOOK_MAPPING.md`). The firmware also clears
`pending_permission` on turn and session boundaries and on disconnect.

## Working on this repo

- After editing the bridge: `cd sultana-app/common/bridge && npm run build`,
  then restart it.
  The Sultana app picks up bridge changes when it's rebuilt.
- Test bridges belong on a spare port (8797, 8798) with a clean
  environment (`env -i PATH=/usr/bin:/bin BRIDGE_TOKEN=test node …`): a
  shell may export `BRIDGE_*` settings (log file, Firebase), and a bridge
  usually already runs on 8787.
- The Claude Code plugin is `sultana-app/common/claude-plugin/` (HTTP hooks
  to the bridge on 127.0.0.1:8787; no Node, no token), listed in the
  `sultana` marketplace at `.claude-plugin/marketplace.json`. The older
  `claude-code-bridge` forwarder plugin has been removed; the app still
  warns if someone has it enabled. Plugins are pinned by commit, so to pick
  up plugin changes inside Claude Code:
  ```
  /plugin marketplace remove sultana
  /plugin marketplace add /path/to/claude-code-wrapper
  /reload-plugins
  ```
  Test a plugin change without installing:
  `claude --plugin-dir sultana-app/common/claude-plugin`.
  The Sultana app carries its own copy of the plugin and installs it from
  Settings ▸ Claude Code; after changing `sultana-app/common/claude-plugin/`, rebuild the app
  and use Update Plugin there. Test that code against a throwaway
  `CLAUDE_CONFIG_DIR`, not your real `~/.claude`.
- What's planned and the known bugs are in
  [`docs/ROADMAP.md`](docs/ROADMAP.md); finished plans are in
  [`docs/archive/`](docs/archive/README.md). Update the roadmap when you
  finish or find something.
- `robot/*/src/config.h` is tracked and holds real WiFi and bridge
  credentials (a known issue). Never print or quote its values.
- The face editor (`face-editor/`, `npm run dev` on port 3999; `.claude/launch.json`
  has it) owns the generated face headers: Save, or `npm run emit-config`,
  writes `FACE_CONFIG_DATA.h`, `EmotionTriangulation.h` and
  `VerbEnum.generated.h` into every robot in `FIRMWARE_TARGETS`
  (`face-config-codegen/paths.ts`). Don't hand-edit them. Its `/control` page
  drives the robot through the bridge; point it at a test bridge, not the
  live one on 8787, when trying things.
- When editing firmware, **test on-device**. Type-checking / Arduino
  compile aren't enough for servo or display work. If no hardware is
  available, say so explicitly.
- Firmware behaviour has a regression test: `cd robot/sultana-bot-v4/host && make test`
  (and the same in `robot/sultana-bot-v3/host`) replays recorded bridge
  sessions through the unmodified firmware and diffs golden traces; v4's also
  runs a stepper simulation. Run it after behaviour changes; if a change is
  intended, `make golden` and commit the new traces with it. A new firmware
  `.cpp` must be added to `FIRMWARE_SRCS` in each robot's `host/Makefile`, and
  for v4 also to the SultanaCore target in `sultana-app/macos/`. v4's hardware
  drivers get a host version under `robot/sultana-bot-v4/host/hal/` instead
  (also added to SultanaCore).
- The arm angle is a float in both robots' APIs (`Motion::holdPosition`,
  `currentOffsetDeg`, `sultana_core_arm_offset_deg`, `set_servo_position`);
  v3 rounds it to whole degrees for its servo.
- There is no bridge test suite. Verify the bridge via the smoke test in
  [`sultana-app/common/bridge/README.md`](sultana-app/common/bridge/README.md#smoke-test).

## Firmware quick-map

Full tour: [`docs/firmware/`](docs/firmware/README.md), starting at
[`OVERVIEW.md`](docs/firmware/OVERVIEW.md). The exact event rules are in
[`docs/firmware/EVENT_RULES.md`](docs/firmware/EVENT_RULES.md). Key
invariants (behaviour is identical in v3 and v4; where hardware differs, the
v3 detail is given and `robot/sultana-bot-v4/README.md` has v4's):

- **The face pulls; nothing pushes.** `EventRouter` turns agent events
  into `VerbSystem` and `EmotionSystem` writes; each loop
  `SceneContextFill::fill` snapshots that state into a `SceneContext`
  that the face reads.
- **One session at a time.** `AgentEvents`' latch follows the session of
  the most recent `turn.started` / `session.started` and drops the rest.
- **Pending permission is polled.** `EventRouter::tick` holds a −0.6
  valence driver while `AgentState.pending_permission` is set. Valence
  moves with τ = 90 s, so the effect is slow.
- **Verbs.** Overlays (Waking and AttractingAttention 1.5 s, Celebrating
  3 s) cross-fade out over their last 500 ms. Nothing is protected or
  queued: `setVerb` cuts an overlay. Tools linger 1 s past
  `activity.finished` / `activity.failed`, then Thinking; Executing turns
  into Straining after 5 s. Setting the current verb again restarts it.
- **Turn ends by cause.** `completed` (or none) → Celebrating + happy
  impulse; `error` → idle with a valence dip; `aborted` → idle.
- **Disconnects** clear the latch, pending permission and the verb
  (unless asleep).
- **The bridge host is discovered at boot, not configured.** The stored
  host is only the last known good address; `BridgeDiscovery::find`
  probes it, then sweeps the local /24 on the bridge port, verifying
  candidates via `GET /api/health`. If nothing is found the robot runs
  offline in idle until reboot — `Bridge::begin` is deliberately never
  called, since the WS client blocks the loop for seconds per attempt
  against an unreachable host.
- **Body bob tracks arm position.** `FrameController` maps
  `Motion::currentOffsetDeg()` to vertical bob using effective `arm_min_deg` /
  `arm_max_deg` from `Face::effectiveFaceParams()` (32-field row, ms timing).
  Loop: `tickEffectiveParams` → `MotionBehaviors` → `Motion::tick` → `Face::tick`.
- **TFT_eSPI bakes pins at compile time (v3).** `robot/sultana-bot-v3/User_Setup.h`
  governs display wiring; `config.h` does not. v4 only uses TFT_eSPI to draw
  into memory and drives its panel itself.
- **v3's sprite framebuffer must be in internal SRAM, not PSRAM** —
  PSRAM is not DMA-safe for SPI master writes on ESP32-S3. v4's 360×360
  sprite is too big for that: it lives in PSRAM and is pushed through a DMA
  band buffer in internal SRAM.
- **`activity-classify.ts` (bridge) ≠ `AgentEvents::classifyActivity`
  (firmware).** The bridge classifies tool names → ActivityKind; the
  firmware classifies ActivityKind + shell-command shape → READ vs WRITE.
  They serve different layers; don't unify.
