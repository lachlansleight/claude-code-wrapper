# sultana-app

The desktop app, and what it bundles. The app shows Sultana's face in the Dock
and on the desktop, runs the bridge so no setup is needed, and installs the
Claude Code plugin.

| Folder | What it is |
|---|---|
| [`macos/`](macos/README.md) | The Sultana Mac app (Xcode project). Links the firmware's core from `robot/sultana-bot-v3/host`, so its face is the robot's. |
| [`common/bridge/`](common/bridge/README.md) | The bridge: a Node service that takes hooks from coding agents and broadcasts them as events over WebSocket. The app bundles it; it also runs on its own. |
| [`common/bridge/forwarders/`](common/bridge/forwarders/README.md) | Hook forwarders for Codex, Cursor and OpenCode (and for Claude Code with a bridge on another machine). |
| [`common/claude-plugin/`](common/claude-plugin/README.md) | The `sultana` Claude Code plugin: HTTP hooks to the bridge on this machine. The app ships a copy and installs it from Settings. |

`common/` holds what every platform's app shares. Only `macos/` exists so far;
Windows and Linux apps would sit beside it.

Installing the app: [`docs/INSTALL.md`](../docs/INSTALL.md).
