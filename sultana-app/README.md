# sultana-app

The desktop app, and what it bundles. The app shows Sultana's face in the Dock
(on Windows, the taskbar) and on the desktop, runs the bridge so no setup is
needed, installs the Claude Code plugin, and can share this computer's agents
to, or follow, a bus on a hosted bridge.

| Folder | What it is |
|---|---|
| [`macos/`](macos/README.md) | The Sultana Mac app (Xcode project, Swift). Links the firmware's core from `robot/sultana-bot-v4/host`, so its face is the robot's. |
| [`windows/`](windows/README.md) | The Sultana Windows app (.NET, C#). Loads the same firmware core as a DLL. Built to behave as the Mac app does; its README lists where it differs. |
| [`common/claude-plugin/`](common/claude-plugin/README.md) | The `sultana` Claude Code plugin: HTTP hooks to the bridge on this machine. Each app ships a copy and installs it from Settings. |

`common/` holds what every platform's app shares. The two apps are separate
code in each platform's own language, file for file where the job is the
same, so a behaviour change in one usually wants making in the other. A Linux
app would sit beside them.

The bridge the app bundles is [`bridge-server/`](../bridge-server/README.md),
at the top of the repo: the same code also runs on its own and as the hosted
server.

Installing the app: [`docs/INSTALL.md`](../docs/INSTALL.md).
