# Documentation

The docs in the repo, by what you're trying to do. The top-level
[`README.md`](../README.md) explains what Sultana is and maps the folders.

## Using Sultana

- [INSTALL.md](INSTALL.md): installing the Mac app from a release (the page
  to send people to), and where the Windows app stands.
- [getting-started/CLAUDE_CODE.md](getting-started/CLAUDE_CODE.md): hooking
  up Claude Code with the `sultana` plugin, including a bridge on another
  machine.
- [../sultana-app/common/claude-plugin/README.md](../sultana-app/common/claude-plugin/README.md):
  the plugin itself.
- [getting-started/CLOUD.md](getting-started/CLOUD.md): a robot on a
  different network from the agent, through the hosted bridge: sharing a
  Mac's agents, adding a robot by code, agents on other machines.

## Other agents

- [getting-started/CODEX.md](getting-started/CODEX.md),
  [getting-started/CURSOR.md](getting-started/CURSOR.md),
  [getting-started/OPENCODE.md](getting-started/OPENCODE.md): hooking up
  each agent. With the Sultana app running they need no token.
- [../bridge-server/forwarders/README.md](../bridge-server/forwarders/README.md):
  the forwarder scripts they use.

## The bridge

- [../bridge-server/README.md](../bridge-server/README.md):
  running the bridge (for one person, or hosted with accounts and buses),
  its options, the dashboard, and the full HTTP and WebSocket API.
- [HOSTING.md](HOSTING.md): standing up your own hosted bridge (the host,
  Firebase, checking it), the way `sultanabridge.of.glass` runs.
- [AGENT_TO_ROBOT_PIPELINE.md](AGENT_TO_ROBOT_PIPELINE.md): end-to-end tour,
  from a hook firing in Claude Code to the face changing. Read this first
  for one mental model of the whole system.
- [bridge/OBJECT_INTERFACE.md](bridge/OBJECT_INTERFACE.md): the `AgentEvent`
  vocabulary the bridge broadcasts.
- [bridge/HOOK_MAPPING.md](bridge/HOOK_MAPPING.md): how each agent's hooks
  and tools map onto that vocabulary.
- [bridge/CONTROL.md](bridge/CONTROL.md): driving the robot without an
  agent: simulated agent events, and raw verb, emotion and device commands
  over HTTP.
- [bridge/CURL_RECIPES.md](bridge/CURL_RECIPES.md): curl examples for the
  HTTP API.

## Firmware

- [../robot/README.md](../robot/README.md): the two firmwares and the CAD,
  and which is which.
- [../robot/sultana-bot-v4/README.md](../robot/sultana-bot-v4/README.md) and
  [../robot/sultana-bot-v3/README.md](../robot/sultana-bot-v3/README.md):
  each robot's hardware, build and flashing.
- [firmware/README.md](firmware/README.md): how the firmware works, in
  reading order:
  [OVERVIEW](firmware/OVERVIEW.md),
  [EVENT_RULES](firmware/EVENT_RULES.md) (the exact event → verb and emotion
  rules), [FRAME_CONTROLLER](firmware/FRAME_CONTROLLER.md),
  [EMOTION_SYSTEM](firmware/EMOTION_SYSTEM.md),
  [VERB_SYSTEM](firmware/VERB_SYSTEM.md),
  [SCENE_AND_RENDERING](firmware/SCENE_AND_RENDERING.md),
  [MOTION](firmware/MOTION.md),
  [BRIDGE_AND_EVENTS](firmware/BRIDGE_AND_EVENTS.md),
  [CONFIG_AND_HAL](firmware/CONFIG_AND_HAL.md).
- [firmware/ADDING_A_FACE_PARAMETER.md](firmware/ADDING_A_FACE_PARAMETER.md):
  every place a new drawing parameter (a field of a face's row) has to be
  added, in the firmware, the editor and the data, in order.
- [firmware/PRESET_BLOB.md](firmware/PRESET_BLOB.md): the compiled form of a
  face preset that a device loads: its layout, what the loader refuses, and
  the tests that tie the bridge's compiler to the firmware.
- [firmware/STORED_PRESETS.md](firmware/STORED_PRESETS.md): how a robot
  keeps the preset it downloads: two slots, a trial before a new one is
  trusted, what it refuses, and the escape back to the built-in.
- [../robot/sultana-bot-v4/host/README.md](../robot/sultana-bot-v4/host/README.md):
  SultanaCore, the firmware built for a desktop, which the Mac app links:
  its C API, the `sultana-replay` CLI, the replay tests (`make test`) and
  the stepper simulation. v3 has its own
  [host build](../robot/sultana-bot-v3/host/README.md) for the built robot.
  Each has a [fixtures README](../robot/sultana-bot-v4/host/fixtures/README.md)
  on what the recorded sessions cover and how to record more.
- [../robot/sultana-bot-v4/docs/api/README.md](../robot/sultana-bot-v4/docs/api/README.md)
  (and [v3's](../robot/sultana-bot-v3/docs/api/README.md)): generating API
  docs from the firmware's comments with Doxygen.

## The face editor

- [../face-editor/README.md](../face-editor/README.md): running it, its
  pages, saving the face data, and the Control page.
- [../face-editor/EDITOR_OUTPUT.md](../face-editor/EDITOR_OUTPUT.md): every
  table in the face config and which ones the UI edits.
- [../face-editor/src/app/_lib/face-engine/README.md](../face-editor/src/app/_lib/face-engine/README.md):
  the TypeScript port of the firmware's face code.

## The desktop apps

- [../sultana-app/README.md](../sultana-app/README.md): what's in
  `sultana-app/` and why it's split into `common/`, `macos/` and `windows/`.
- [../sultana-app/macos/README.md](../sultana-app/macos/README.md): the Mac
  app: building, settings, the built-in bridge, replay, releases, developer
  aids.
- [../sultana-app/windows/README.md](../sultana-app/windows/README.md): the
  Windows app: building, the taskbar and the desktop robot, releases,
  developer aids, its cost, and where it differs from the Mac app.

## Hardware

- [../robot/cad/README.md](../robot/cad/README.md): the parametric build123d
  model of the v4 body: parameters, fit and torque checks, parts, wiring,
  assembly, and the assembly viewer.

## Plans

- [ROADMAP.md](ROADMAP.md): what's next, later ideas, and known bugs.
- [face-presets/PLAN.md](face-presets/PLAN.md): the agreed plan, part
  built (its §6 says which steps), for face data stored with an account,
  downloaded by devices, and edited on the bridge's site.
- [archive/README.md](archive/README.md): finished, superseded or dropped
  plans, each marked with what happened to it. The cloud bridge's plan is
  there.

## Working on the code

- [../CLAUDE.md](../CLAUDE.md): orientation for Claude Code sessions in this
  repo, with the commands for building and testing each part.
