# Documentation

Index for the docs in this repo. Top-level
[`README.md`](../README.md) covers project overview, install, and
quickstart; the rest lives here.

## Start here

- [**AGENT_TO_ROBOT_PIPELINE.md**](AGENT_TO_ROBOT_PIPELINE.md) — end-to-end
  tour: a hook fires inside Claude Code → the servo moves and the face
  changes. Read this first if you want one mental model of the whole
  system.

## Bridge

- [bridge/OBJECT_INTERFACE.md](bridge/OBJECT_INTERFACE.md) — canonical
  `AgentEvent` vocabulary the bridge emits over WebSocket.
- [bridge/CONTROL.md](bridge/CONTROL.md) — how to control the robot via
  semantic `agent_event` and raw verb/emotion commands (WS + HTTP).
- [bridge/HOOK_MAPPING.md](bridge/HOOK_MAPPING.md) — per-agent hook →
  generic event translation tables.
- [bridge/CURL_RECIPES.md](bridge/CURL_RECIPES.md) — curl recipes for
  the HTTP API.

## Getting started (per agent)

- [getting-started/CLAUDE_CODE.md](getting-started/CLAUDE_CODE.md)
- [getting-started/CODEX.md](getting-started/CODEX.md)
- [getting-started/CURSOR.md](getting-started/CURSOR.md)
- [getting-started/OPENCODE.md](getting-started/OPENCODE.md)

## Firmware (`robot/sultana-bot-v3/`)

- [firmware/OVERVIEW.md](firmware/OVERVIEW.md) — what the firmware does,
  runtime flow, and module map.
- [firmware/BEHAVIOUR.md](firmware/BEHAVIOUR.md) — `VerbSystem` +
  `EmotionSystem`, precedence rules, and the raw command surface.
- [firmware/DISPLAY_AND_FACE.md](firmware/DISPLAY_AND_FACE.md) — GC9A01
  hardware notes, sprite framebuffer, `FaceParams`/`SceneContext`, face
  modulators, text scene, effects overlays.
- [firmware/EMOTION_BLEND.md](firmware/EMOTION_BLEND.md) — continuous
  barycentric blend of emotion presets driven by (v, a); how to
  regenerate the triangulation when `kEmotionPoints` changes.
- [firmware/KBASETARGETS_WIRING.md](firmware/KBASETARGETS_WIRING.md) —
  checklist for adding a `Face::Expression` / `kBaseTargets` row and
  keeping emotion tables, blend, palette, motion, and simulator in sync.

## Body (CAD)

- [../cad/README.md](../robot/cad/README.md) — parametric build123d model of the
  body for the 1.85" Waveshare display and X27.168 arms: parameters, fit and
  torque checks, parts, wiring, assembly.

## Sultana as a self-contained plugin

- [sultana/PLAN.md](sultana/PLAN.md) — the plan for shipping Sultana as a
  Claude Code plugin plus app, with the bridge running inside the app and no
  shell setup. Linux and Windows later.
- [../sultana-app/common/claude-plugin/README.md](../sultana-app/common/claude-plugin/README.md) — the plugin:
  Claude Code HTTP hooks to the bridge on this machine.

## The Sultana app (Mac) and the host build

- [INSTALL.md](INSTALL.md) — installing the app from a release (the page to
  send people to).

- [mac-app/README.md](mac-app/README.md) — goals and design brief for
  the Sultana app, a macOS app that shows the robot's face, built by
  compiling the firmware's behaviour and face C++ into the app.
- [../sultana-bot-v3/host/README.md](../robot/sultana-bot-v3/host/README.md) — SultanaCore,
  the firmware core built for a desktop: C API, the `sultana-replay` CLI,
  recorded fixtures and golden-trace regression tests (`make test`).
- [../sultana-dock/README.md](../sultana-app/macos/README.md) — the Sultana
  app: building, settings, replay, developer aids, measured cost.
- [mac-app/PLAN.md](mac-app/PLAN.md) — the finalised plan: architecture,
  host build of the firmware (`robot/sultana-bot-v3/host/`), C API, app design,
  phases, open decisions.
- [mac-app/BRIDGE.md](mac-app/BRIDGE.md), [mac-app/ENGINE.md](mac-app/ENGINE.md),
  [mac-app/MACOS.md](mac-app/MACOS.md) — reference material from the
  discovery (bridge protocol, firmware behaviour semantics, AppKit notes).

## Forward-looking ideas

- [ideas/ART_COLLABORATION.md](ideas/ART_COLLABORATION.md) — how to let
  a non-coder artist contribute face designs while keeping the
  parameterised animation system working.
- [ideas/COMPLEX_TRANSITIONS.md](ideas/COMPLEX_TRANSITIONS.md) —
  declarative transition table sketch for `Personality`.
