# CLAUDE.md

Orientation for Claude Code sessions working on this repo. Read
[`README.md`](README.md) for the project quickstart and
[`docs/README.md`](docs/README.md) for the full doc index. This file
calls out what's not obvious from those.

## Current shape

A **standalone agent-agnostic bridge** (`bridge-server/`): a Node HTTP/WS
service that ingests lifecycle hooks from any agentic CLI (Claude Code, Codex,
Cursor, OpenCode), parses them into a shared `AgentEvent` vocabulary, and
broadcasts envelopes over WebSocket. It runs **local** (one person, one bus,
`BRIDGE_TOKEN`; what the Mac app bundles) or **hosted** (accounts, many
buses, device keys; deployed at `https://sultanabridge.of.glass`), and a
local bridge can relay its events up to a hosted bus so a robot needn't be
on the agent's network. The ESP32-S3 firmware in
[`robot/`](robot/README.md) is the canonical consumer: `sultana-bot-v4` (the
next body, now the primary target) and `sultana-bot-v3` (the robot built
today). The robot is called Sultana;
[`sultana-app/macos/`](sultana-app/macos/README.md) is a macOS app that runs
the same firmware code to show the robot in the Dock and on the desktop, and
[`sultana-app/windows/`](sultana-app/windows/README.md) is its Windows
counterpart (the taskbar instead of the Dock).

The bridge has **no opinion about presentation**. It emits lifecycle
events (turn started, activity started/finished, permission requested),
not derived states. Behaviour derivation lives in the firmware
(`VerbSystem` + `EmotionSystem` + `EventRouter`).

Source lives in `bridge-server/src/`. Compiled output is
`bridge-server/dist/`. The Claude Code plugin only registers
hooks that POST to the bridge. On a Mac, the Sultana app runs a bundled copy
of the bridge (built into the app by its "Embed Bridge and Plugin" build
phase); otherwise start it separately
(`node bridge-server/dist/index.js`).

Using the hosted bridge is in
[`docs/getting-started/CLOUD.md`](docs/getting-started/CLOUD.md); running one
(the host, Firebase, how its two Firebase settings are encoded) is in
[`docs/HOSTING.md`](docs/HOSTING.md). The plan it was built from is archived
in [`docs/archive/cloud-bridge/`](docs/archive/cloud-bridge/PLAN.md).

## Repo layout

```
bridge-server/                # the bridge service (Node); local or hosted
  src/
    index.ts, http.ts, raw-routes.ts, ws.ts
    preset-routes.ts          # face presets over HTTP: a person's, and a device asking which to run (hosted)
    buses.ts                  # a bus: its emitter and memory (sessions, permissions)
    publish.ts                # the one way events get onto a bus
    auth.ts, access.ts        # credentials -> Principal; which bus a request means
    store.ts, firebase.ts     # accounts, buses, devices: JSON file, or Firestore
    pairing.ts, relay.ts, limits.ts, static.ts
    agent-event.ts            # canonical event vocabulary (in code)
    activity-classify.ts      # tool name → ActivityKind table
    activity-summary.ts       # ActivityRef.summary builder
    adapters/{claude,codex,cursor,opencode,index,types}.ts
    presets/                  # face presets: the document, validate.ts, blob.ts (compiles one for a device), channels.ts (a verb's keyframes, filled in for the firmware), builtin.ts, header.ts (the firmware's built-in header)
    transcript.ts             # mid-turn assistant text from Claude transcripts (local mode)
    env-json.ts               # how the hosted bridge's Firebase settings are encoded in its environment
    turn-logs.ts, logger.ts, types.ts, mojibake.ts, dotenv.ts
  presets/builtin.json        # the built-in face preset: the source; npm run builtin writes the firmware's copy
  dashboard/                  # the site (React, Tailwind), served by the bridge at /; src/face-engine is the face in TypeScript, src/editor the Face Editor
  forwarders/                 # hook forwarders: Codex, Cursor, OpenCode; Claude Code with a remote bridge
  scripts/bundle.mjs          # esbuild: the bridge as one file plus the dashboard, for the app
  scripts/dev-bridges.mjs     # a throwaway hosted + local pair on 8798/8797
  scripts/fake-robot.mjs      # stands in for a robot
  scripts/record-ws.mjs       # record a bridge session as JSONL (fixtures, replay)
  scripts/builtin-preset.mjs  # npm run builtin: both robots' BuiltinPreset.generated.h from presets/builtin.json
  test/                       # npm test: real bridges on free ports
sultana-app/                  # the desktop app and what it bundles
  common/                     # shared by every platform's app
    claude-plugin/            # the Claude Code plugin: hooks.json only (HTTP hooks)
  macos/                      # the Sultana macOS app (Xcode project; links SultanaCore)
    bridge/                   # Embed Bridge and Plugin build phase, the pinned Node (node.env, fetch-node.sh), its entitlements
    install.sh, release.sh    # local install; signed + notarised DMG for others (docs/INSTALL.md)
  windows/                    # the Sultana Windows app (.NET 10, WPF, C#); the Mac app's files, one for one
    Sultana/                  # the app (Sultana.csproj); AppController.cs is the Mac's AppDelegate
    core/                     # build-core.mjs: SultanaCore.dll from the host Makefile's file lists (mingw-w64 g++)
    bridge/                   # embed.mjs (the Mac's embed-bridge.sh), the pinned Node (node.env, fetch-node.mjs)
    install.ps1, release.ps1  # local install; zip for others
robot/                        # the physical robot
  sultana-bot-v3/             # ESP32-S3 firmware for the robot that exists today (240 px GC9A01, servo)
    host/                     # SultanaCore: the firmware built for a desktop, replay CLI, fixtures, make test
  sultana-bot-v4/             # firmware for the next body: Waveshare ESP32-S3-Touch-LCD-1.85 (its README.md)
    host/                     # its own copy of the host build; also simulates the stepper
  cad/                        # parametric build123d model of the body (robot/cad/README.md)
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
                                  publish.ts ──► one Bus (buses.ts)
                                       │
          ┌────────────────────────────┼────────────────────────────┐
          ▼                            ▼                            ▼
        ws.ts                      relay.ts                  the bus's state
   (its subscribers)        (up to a hosted bus;        (sessions, pending
                             local mode only)              permissions)
```

A **bus** is one stream with its own subscribers and memory. A local bridge
has one (`localBus()`); a hosted bridge has one per account and bus ID, named
by `?bus=` on each request. There are no process-wide singletons for events
or state any more: everything takes a `Bus`.

Every way in (`POST /hooks/:agent`, `POST /hooksRaw/:agent`, the WebSocket
`emit_agent_event`) ends in `publishEvents`, which tracks sessions, mirrors
permissions and emits `agent_event` on that bus's emitter.
`AgentEventEnvelope` is broadcast as-is over WebSocket (trimmed for clients
that asked with `max_text`). See
[`docs/bridge/OBJECT_INTERFACE.md`](docs/bridge/OBJECT_INTERFACE.md)
for the union of `event.kind` values, and
[`docs/bridge/HOOK_MAPPING.md`](docs/bridge/HOOK_MAPPING.md) for the
per-agent translation tables.

### Local and hosted

`config.mode` decides. Things only a **local** bridge does: accept hooks from
this machine without a token (`isTrustedLocalHook`), read Claude's transcript
(`transcript.ts`), write turn logs, relay upstream.
A **hosted** bridge must never do the first two: behind a reverse proxy every
request arrives from 127.0.0.1, and the transcript path comes from the
request. `test/bridge.test.mjs` checks both.

Credentials become a `Principal` in `auth.ts`: `BRIDGE_TOKEN` (local), a
device key `sdk_…` (hosted; valid for every bus in its account, cannot
manage), or a person's sign-in token (hosted; can manage). Accounts live
behind the `Store` interface: `JsonFileStore` (`--auth file`; tests, dev, a
small self-hosted server) or Firestore (`firebase.ts`, loaded only in hosted
mode and left out of the app's bundle).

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

Each bus's `BusState` (`buses.ts`) holds a `Map<request_id,
PendingPermission>` keyed by id. `publishEvents` adds entries on
`permission.requested` and removes them on `permission.resolved`.

The bridge cannot push verdicts into the agent CLI; `POST /api/permissions/:id`
only clears local state
and broadcasts a resolve. The terminal user still has to answer the
agent's own prompt. Claude Code has no hook for the verdict, so the Claude
adapter keeps one pending request per session (keyed by bus as well, like
all adapter memory) and infers the resolution
(see `docs/bridge/HOOK_MAPPING.md`). The firmware also clears
`pending_permission` on turn and session boundaries and on disconnect.

## Working on this repo

- After editing the bridge: `cd bridge-server && npm run build` (server and
  dashboard; `npm run build:server` for the server alone), then restart it.
  The Sultana app picks up bridge changes when it's rebuilt.
- `cd bridge-server && npm test` runs the bridge's tests: each starts real
  bridges on free ports with a clean environment. `npm run test:firebase`
  runs the Firebase-backed accounts' tests inside the Firebase emulators. Add a test with any change
  to who can reach what (buses, accounts, hosted-mode rules).
- Test bridges belong on a spare port (8797, 8798) with a clean
  environment (`env -i PATH=/usr/bin:/bin BRIDGE_TOKEN=test node …`): a
  shell may export `BRIDGE_*` settings (log file, Firebase), and a bridge
  usually already runs on 8787. `node bridge-server/scripts/dev-bridges.mjs`
  (`bridge-dev` in `.claude/launch.json`) does this for you: a hosted-mode
  bridge on 8798 with a made-up account and a local one on 8797 relaying to
  it. `scripts/fake-robot.mjs` stands in for a robot against either.
- The site (`bridge-server/dashboard/`) is served by the bridge at `/`: Home
  (the live robot), Buses, Devices and, on a hosted bridge, the Face Editor
  (the bridge README's "The dashboard" has the pages). It is styled with
  Tailwind (the `face.*` colours); build every page from the pieces in
  `dashboard/src/ui.tsx` rather than new one-off classes. The app's bundle
  builds it with `--local`, which leaves out the Firebase sign-in code and
  the Face Editor.
  `npm run build` does not type-check it: run `npx tsc -p dashboard --noEmit`
  in `bridge-server/`. Check changes in a browser against `bridge-dev`, on
  both bridges (8798 hosted, sign in with `dev-user-token`; 8797 local,
  `/#token=dev`).
- The Face Editor on the site (`dashboard/src/FaceEditor.tsx`,
  `dashboard/src/editor/`) edits the presets stored with an account, through
  the preset routes: one preset is loaded into a face engine that all its
  pages share (`editor/session.ts`), and Save sends the whole document. It
  names no emotion and no verb, like the firmware. A change to what the
  editor may save wants a case in `test/editor-document.test.mjs`, which runs
  the editor's rules against the bridge's validator and compiler.
- The face engine in TypeScript is `bridge-server/dashboard/src/face-engine/`
  (its README lists the files): a hand port of the firmware's face code,
  which the home page and the Face Editor draw with. When that firmware code
  changes, port the change, or the preview stops matching the robot. It
  holds no face data: an engine is given a preset
  (`createFrameController({ faceConfig })`; the home page's is the bridge's
  `presets/builtin.json`). The editor's panels are in `dashboard/src/editor/`
  (helpers in `editor/lib/`), and `dashboard/src/preset-document/` turns a
  stored document into the editor's state and back. The home page's
  `home/liveBehaviour.ts` is a port of the firmware's event rules
  (`docs/firmware/EVENT_RULES.md`): keep it in step with them.
- To run a debug build of the Mac app beside the installed one, give it its
  own port and a test cloud: `SULTANA_BRIDGE_PORT=8796 SULTANA_BRIDGE_TOKEN=test
  SULTANA_CLOUD_URL=http://127.0.0.1:8798 SULTANA_CLOUD_KEY=sdk_dev_mac`
  (see `sultana-app/macos/README.md`, Developer aids).
- The Windows app (`sultana-app/windows/`) is separate code that mirrors the
  Mac app file for file (`AppController.cs` is `AppDelegate.swift`, and so
  on), so a behaviour change in one app usually wants making in the other;
  the robot's drawing numbers are in both (`RobotLayout`). Build it with
  `dotnet build sultana-app/windows/Sultana` (needs the .NET 10 SDK, Node
  and a mingw-w64 g++; its README says where each is looked for), and check
  it the way its README's Developer aids describe: its own port and token
  (`SULTANA_BRIDGE_PORT=8796 SULTANA_BRIDGE_TOKEN=test`),
  `SULTANA_DEBUG_DIR` for pictures of the robot, icon and Settings, and
  `SULTANA_REPLAY` with `SULTANA_REPLAY_CLOCK=log`, whose frame hash must
  equal `sultana-replay`'s. It has been run on Windows 10 only: say so
  rather than assume Windows 11.
- On Windows, `env -i` isn't there for test bridges: `npm test` and
  `scripts/dev-bridges.mjs` already start theirs with a clean environment,
  and both work as they are.
- The Claude Code plugin is `sultana-app/common/claude-plugin/` (HTTP hooks
  to the bridge on 127.0.0.1:8787; no Node, no token), listed in the
  `sultana` marketplace at `.claude-plugin/marketplace.json`. Plugins are
  pinned by commit, so to pick up plugin changes inside Claude Code:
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
- The built-in face preset's source is `bridge-server/presets/builtin.json`.
  `npm run builtin` in `bridge-server/` (`scripts/builtin-preset.mjs`,
  `src/presets/header.ts`) writes `src/face/BuiltinPreset.generated.h` into
  every robot in `FIRMWARE_TARGETS`; given a preset exported from the Face
  Editor (`npm run builtin -- FILE.json`) it makes that the built-in first.
  Don't hand-edit the headers: a bridge test compares each with what the
  JSON gives. The header is data only; the types are the firmware's
  (`src/face/FacePreset.h`). The whole procedure is in
  [`docs/FACE_PRESETS.md`](docs/FACE_PRESETS.md#changing-the-built-in).
- Face data lives in presets: the built-in, and those stored with an account
  on a hosted bridge and edited in the site's Face Editor.
  [`docs/FACE_PRESETS.md`](docs/FACE_PRESETS.md) says what a preset holds;
  the plan it was built from is archived in
  [`docs/archive/face-presets/`](docs/archive/face-presets/PLAN.md). Adding a
  drawing parameter touches many places:
  [`docs/firmware/ADDING_A_FACE_PARAMETER.md`](docs/firmware/ADDING_A_FACE_PARAMETER.md)
  lists them, and says which piece (migrating stored presets on the bridge)
  is not built yet.
- When driving a robot from the site (a bus's "Drive this bus by hand", the
  Face Editor's buttons), use a test bridge, not the live one on 8787.
- A verb's keyframes mean one thing in a preset's document and another to
  the firmware. In a document (schema 8) each field moves in a straight line
  between its own keys; the firmware's sampler holds a field that a keyframe
  leaves out. `bridge-server/src/presets/channels.ts` bridges the two:
  `filledKeyframes` writes each field into the keyframes between its keys,
  for the blob, the built-in's header and the site's engine
  (`face-engine/filledTimeline.ts`) alike, so the firmware's sampler and its
  port stay as they are. Schema 7 meant what the firmware does; the bridge
  still compiles it unfilled, and the editor converts it on opening
  (`explicitHolds`). `test/channels.test.mjs` covers both.
  [`docs/FACE_PRESETS.md`](docs/FACE_PRESETS.md#a-verbs-keyframes) has the
  rules.
- A preset reaches a device as a **blob**
  ([`docs/firmware/PRESET_BLOB.md`](docs/firmware/PRESET_BLOB.md)). The
  layout exists three times and they change together: the firmware's loader
  (`robot/*/src/face/PresetBlob.cpp`, the same file in both robots), the
  bridge's compiler (`bridge-server/src/presets/blob.ts`) and the firmware's
  test writer (`robot/*/host/core/blob_writer.h`). The loader trusts nothing
  in a blob; anything it should refuse wants a case in v4's preset test. The
  rules it enforces are also the bridge's (`presets/validate.ts`), and a
  field's range is in both `Face::kFieldRanges` and `presets/fields.ts`.
- A hosted bridge keeps presets per account and serves each device the one
  it was given (`src/preset-routes.ts`; the routes are in
  [`bridge-server/README.md`](bridge-server/README.md#face-presets)). A
  local bridge keeps none. A device is never pushed a preset: it asks
  (`POST /api/device/preset/check`), and `device.preset_changed` only tells
  it to ask again. Both stores implement presets (`store.ts`, `firebase.ts`):
  a change to one wants the other, and `npm run test:firebase` as well as
  `npm test`. `scripts/fake-robot.mjs` plays the device's part.
- A robot on a hosted bridge downloads the preset it is given and keeps it
  in flash ([`docs/firmware/STORED_PRESETS.md`](docs/firmware/STORED_PRESETS.md)):
  `hal/PresetStore` (two slots and a record), `app/StoredPreset` (what to
  run at start-up, the 30 s trial, what is refused), `bridge/PresetSync`
  (asking and fetching, on its own task), with the rules of the exchange in
  `app/PresetCheck`. They are the same files in both robots. `StoredPreset`
  is the part that must never leave a robot unable to start: any change to
  it wants a case in v4's preset test, which restarts a "robot" over an
  in-memory store.
- The desktop apps keep and try presets with the same code. `StoredPreset`
  and `PresetCheck` are in SultanaCore, behind the "Stored presets"
  functions of `sultana_core.h`, over a store that keeps files in a folder
  (`host/hal/PresetStore_host.cpp`). Each app's `PresetSync`
  (`Presets.swift`, `Presets.cs`) only holds a device connection to the
  hosted bridge, makes the two HTTP requests and tells the engine it has
  started again. A new function in `sultana_core.h` must be added to
  `sultana-app/windows/core/SultanaCore.def`, or the Windows app cannot find
  it. Run a debug copy with `SULTANA_PRESET_DIR` set, so it does not share
  the installed app's presets.
- To try a real robot against a test bridge without losing its pairing:
  `bridge-dev-lan` (the dev bridges on every interface), then over serial
  `/cloud-stash`, `/set-cloud http://<this machine>:8798`, claim the code it
  shows with `POST /api/pair/claim`, and `/cloud-unstash` when done. Give
  the robot the built-in first, so that no test preset stays in its store.
- `robot/*/host/fixtures/builtin.blob` is the built-in preset as a blob.
  Both robots' `make test` and the bridge's `npm test` compare against it,
  so after the built-in changes (`npm run builtin`) run `make golden` in
  both `host/` folders and commit the blobs with it.
- When editing firmware, **test on-device**. Type-checking / Arduino
  compile aren't enough for servo or display work. If no hardware is
  available, say so explicitly.
- Both firmwares build from the command line (`arduino-cli`, esp32 core
  3.x), which also reports the sketch size; each robot's README has the
  board options behind these:
  ```
  arduino-cli compile -b esp32:esp32:XIAO_ESP32S3:PSRAM=opi,FlashSize=8M,PartitionScheme=default_8MB robot/sultana-bot-v3
  arduino-cli compile -b esp32:esp32:waveshare_esp32_s3_touch_lcd_185:CDCOnBoot=cdc,PSRAM=enabled,PartitionScheme=app3M_fat9M_16MB robot/sultana-bot-v4
  ```
- Firmware behaviour has a regression test: `cd robot/sultana-bot-v4/host && make test`
  (and the same in `robot/sultana-bot-v3/host`) replays recorded bridge
  sessions through the unmodified firmware and diffs golden traces; v4's also
  runs a stepper simulation, a sound test and a preset test (a preset other
  than the built-in, to check nothing depends on what the built-in holds,
  and the blob loader against damaged blobs, built with the sanitizers).
  Run it after behaviour changes; if a change is intended, `make golden` and
  commit the new traces with it. The traces record verbs, expressions and
  mood, not pixels: for a change that must not alter what is drawn, compare
  `sultana-replay --frame-hash` before and after. A new firmware
  `.cpp` must be added to `FIRMWARE_SRCS` in each robot's `host/Makefile`, and
  for v4 also to the SultanaCore target in `sultana-app/macos/` (the Windows
  app reads the Makefile's lists, so it needs nothing). v4's hardware
  drivers get a host version under `robot/sultana-bot-v4/host/hal/` instead
  (also added to SultanaCore).
- The LED ring's fade between verbs exists twice:
  `ledRingBlendTick` in `robot/sultana-bot-v4/src/face/LedSpotlight.cpp` and
  `bridge-server/dashboard/src/face-engine/ledRingBlend.ts`. The ring does
  not blend its `led_*` fields across a verb change: it keeps each verb
  playing and mixes their lights. Change both, and both tests, which run the
  same scenarios (`testLedDissolve` in v4's preset test,
  `test/led-ring-blend.test.mjs`).
- The robot's synth exists twice: `robot/sultana-bot-v4/src/audio/Synth.cpp`
  and the Face Editor's preview of it,
  `bridge-server/dashboard/public/verb-synth.worklet.js` (plain JavaScript,
  loaded by URL as an AudioWorklet). Change both. The rule for when a verb's
  notes start and stop is likewise in
  `robot/sultana-bot-v4/src/app/VerbSound.cpp` and the editor's
  `dashboard/src/editor/lib/verbSoundPreview.ts`. `make test` in v4's
  `host/` covers the firmware side.
- The arm angle is a float in both robots' APIs (`Motion::holdPosition`,
  `currentOffsetDeg`, `sultana_core_arm_offset_deg`, `set_servo_position`);
  v3 rounds it to whole degrees for its servo.
- Beyond `npm test`, the bridge's smoke test is in
  [`bridge-server/README.md`](bridge-server/README.md#smoke-test).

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
- **Nothing in the code names an emotion or a verb.** They are indices into
  the active preset (`FaceConfig::active()`, `face/FacePreset.h`), which is
  the built-in one unless the device has downloaded another. The code names
  **triggers** instead
  (`VerbSystem::Trigger`: Thinking, Reading, Writing, Executing, Straining,
  Asleep, Waking, Attention, Celebrating), and the preset says which verb
  each plays; one may play none. What depends on the situation (the sleep
  display, the read and write streams, Executing becoming Straining) goes
  by the trigger. Background and foreground colours are the preset's too.
- **One session at a time.** `AgentEvents`' latch follows the session of
  the most recent `turn.started` / `session.started` and drops the rest.
- **Pending permission is polled.** `EventRouter::tick` holds a −0.6
  valence driver while `AgentState.pending_permission` is set. Valence
  moves with τ = 90 s, so the effect is slow.
- **Verbs.** Overlays (Waking and Attention 1.5 s, Celebrating 3 s)
  cross-fade out over their last 500 ms. Nothing is protected or queued:
  `setTrigger` and `setVerb` cut an overlay. Tools linger 1 s past
  `activity.finished` / `activity.failed`, then Thinking; Executing turns
  into Straining after 5 s. Setting the current trigger again restarts it.
  An overlay whose trigger plays no verb goes straight to what follows it.
- **Turn ends by cause.** `completed` (or none) → Celebrating + happy
  impulse; `error` → idle with a valence dip; `aborted` → idle.
- **Disconnects** clear the latch, pending permission and the verb
  (unless asleep).
- **A bridge on the LAN is discovered at boot, not configured.** The stored
  host is only the last known good address; `BridgeDiscovery::find`
  probes it, then sweeps the local /24 on the bridge port, verifying
  candidates via `GET /api/health`. If nothing is found the robot runs
  offline in idle until reboot: `Bridge::begin` is never called, since
  there is nowhere to point it.
- **Body bob tracks arm position.** `FrameController` maps
  `Motion::currentOffsetDeg()` to vertical bob using effective `arm_min_deg` /
  `arm_max_deg` from `Face::effectiveFaceParams()` (32-field row, ms timing).
  Loop: `tickEffectiveParams` → `MotionBehaviors` → `Motion::tick` → `Face::tick`.
- **TFT_eSPI bakes pins at compile time (v3).** `robot/sultana-bot-v3/User_Setup.h`
  governs display wiring; `config.h` does not. The same file holds v3's
  `DISABLE_MOTORS` build switch (the servo is then never attached). v4 only
  uses TFT_eSPI to draw into memory and drives its panel itself.
- **v3's sprite framebuffer must be in internal SRAM, not PSRAM** —
  PSRAM is not DMA-safe for SPI master writes on ESP32-S3. v3 builds with
  PSRAM on (`PSRAM=opi`), where a plain allocation that size goes to PSRAM,
  so `Display::begin()` places the framebuffer in internal RAM itself and
  checks where it landed. v4's 360×360 sprite is too big for internal RAM:
  it lives in PSRAM and is pushed through a DMA band buffer in internal
  SRAM.
- **A robot on a hosted bridge may be running a downloaded preset.**
  `StoredPreset::begin()` loads it in `setup()`, before anything reads the
  active preset and before any network. A new one is tried for 30 s and
  kept only if the loop is still running; the robot restarts to switch.
- **Both robots can reach a hosted bridge.** The setup page offers Sultana
  cloud: the robot pairs by showing a code, then connects over TLS with its
  key, following the bus stored in NVS (`hal/CloudConfig`,
  `bridge/CloudLink`). `BridgeClient` runs the socket on its own task and
  hands frames to `Bridge::tick()` on the main loop, so a slow connect never
  stalls the face; `EventRouter` is untouched and still single-threaded.
  The two `bridge/` folders differ only in `CloudLink.cpp`: the model name
  reported, and v4's sound settings. v3 needs the 3 MB app partition scheme
  (`PartitionScheme=default_8MB`).
- **`activity-classify.ts` (bridge) ≠ `AgentEvents::classifyActivity`
  (firmware).** The bridge classifies tool names → ActivityKind; the
  firmware classifies ActivityKind + shell-command shape → READ vs WRITE.
  They serve different layers; don't unify.
