# sultana-app

The desktop app, and what it bundles. The app shows Sultana's face in the Dock
and on the desktop, runs the bridge so no setup is needed, installs the
Claude Code plugin, and can share this Mac's agents to, or follow, a bus on
a hosted bridge.

| Folder | What it is |
|---|---|
| [`macos/`](macos/README.md) | The Sultana Mac app (Xcode project). Links the firmware's core from `robot/sultana-bot-v4/host`, so its face is the robot's. |
| [`common/claude-plugin/`](common/claude-plugin/README.md) | The `sultana` Claude Code plugin: HTTP hooks to the bridge on this machine. The app ships a copy and installs it from Settings. |

`common/` holds what every platform's app shares. Only `macos/` exists so far;
Windows and Linux apps would sit beside it.

The bridge the app bundles is [`bridge-server/`](../bridge-server/README.md),
at the top of the repo: the same code also runs on its own and as the hosted
server.

Installing the app: [`docs/INSTALL.md`](../docs/INSTALL.md).
