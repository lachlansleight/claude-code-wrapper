# Sultana

Sultana is a little desk robot, and a Mac and Windows app, that shows what
your coding agent is doing. Its face thinks, reads, writes and runs commands along with
Claude Code (or Codex, Cursor, OpenCode), celebrates when a turn finishes,
looks worried while the agent waits for your permission, and drifts between
moods as the session goes.

```
 Claude Code ── HTTP hooks ──┐
 Codex, Cursor,              ├──►  bridge  ── WebSocket ──►  robot (ESP32 firmware)
 OpenCode ── forwarders ─────┘   (Node; runs                  Sultana Mac app (the same
                                  inside the app)              firmware code, in the Dock)
                                      │
                                      └── relay (optional) ──►  hosted bridge  ── WebSocket ──►  robots and
                                                                (accounts, buses)                Macs anywhere
```

The **bridge** turns each agent's hooks into one stream of events (turn
started, reading a file, waiting for permission, …). It has no opinion about
presentation: the robot's firmware decides how to react, and the Mac app runs
that same firmware code so its face matches the robot's. The
[Windows app](sultana-app/windows/README.md) does the same, with the face on
the taskbar instead of in the Dock.

Normally the bridge runs inside the app and a robot on the same network
finds it by itself; none of that needs an account. When the robot and the
agent are on different networks, the app's bridge also relays its events to
a **hosted bridge** (`https://sultanabridge.of.glass`, or one you run), and
robots, or another Mac's Dock robot, follow a bus there.

## Where to start

| You want to… | Read |
|---|---|
| Put Sultana on your Mac | [`docs/INSTALL.md`](docs/INSTALL.md) |
| Hook up Claude Code | [`docs/getting-started/CLAUDE_CODE.md`](docs/getting-started/CLAUDE_CODE.md) |
| Hook up Codex, Cursor or OpenCode | [`docs/getting-started/`](docs/README.md#other-agents) |
| Use a robot on another network, or agents on another machine | [`docs/getting-started/CLOUD.md`](docs/getting-started/CLOUD.md) |
| Run the bridge on its own, or use its API | [`bridge-server/README.md`](bridge-server/README.md) |
| Run your own hosted bridge | [`docs/HOSTING.md`](docs/HOSTING.md) |
| Build or flash the robot | [`robot/README.md`](robot/README.md) |
| Change how the face looks and moves | [`face-editor/README.md`](face-editor/README.md) |
| Understand the whole pipeline | [`docs/AGENT_TO_ROBOT_PIPELINE.md`](docs/AGENT_TO_ROBOT_PIPELINE.md) |
| Find any other doc | [`docs/README.md`](docs/README.md) |

## Repo map

| Folder | What it is |
|---|---|
| [`sultana-app/`](sultana-app/README.md) | The desktop app and what it bundles: [`macos/`](sultana-app/macos/README.md) (the Mac app), [`windows/`](sultana-app/windows/README.md) (the Windows app), [`common/claude-plugin/`](sultana-app/common/claude-plugin/README.md) (the Claude Code plugin) |
| [`bridge-server/`](bridge-server/README.md) | The bridge: a Node service that takes hooks from coding agents and broadcasts them as events over WebSocket. The app bundles it; it also runs on its own and as the hosted server, with accounts, buses and a web dashboard. Holds the agents' hook forwarders |
| [`robot/`](robot/README.md) | The physical robot: firmware for the next body ([`sultana-bot-v4/`](robot/sultana-bot-v4/README.md), the primary target) and the current one ([`sultana-bot-v3/`](robot/sultana-bot-v3/README.md)), and the body's [CAD](robot/cad/README.md) |
| [`face-editor/`](face-editor/README.md) | Web app for designing the face's emotions and verbs; generates the firmware's face data. Its `/control` page drives the robot through the bridge. |
| [`docs/`](docs/README.md) | Everything else: install, agent setup, the hosted bridge, the bridge's event vocabulary, how the firmware works, the [roadmap](docs/ROADMAP.md), and archived plans |
| `.claude-plugin/marketplace.json` | The `sultana` Claude Code marketplace, listing the plugin |

Working on the code with Claude Code: [`CLAUDE.md`](CLAUDE.md) has the
orientation notes and the commands for testing each part.
