# Sultana for Windows

Sultana's face, live on the Windows taskbar, and the whole robot, arms and
all, floating on your desktop. The app runs the bridge itself (or connects to
one you run, or follows a bus on a hosted bridge), listens to it exactly as
the robot does, runs the sultana-bot-v4 firmware's own behaviour and face
code in-process (SultanaCore, from
[`robot/sultana-bot-v4/host/`](../../robot/sultana-bot-v4/host/README.md)),
and draws the 360×360 screen the firmware renders.

It is the Windows counterpart of [Sultana for Mac](../macos/README.md), built
to behave the same: the same settings in the same places, the same built-in
bridge, the same plugin installer, the same developer aids. Where Windows
works differently, [What differs from the Mac app](#what-differs-from-the-mac-app)
says how.

Status: built and tested on Windows 10 (22H2). It uses nothing that
Windows 11 lacks, and its Settings window uses Windows 11's own look, but it
**has not been run on Windows 11 yet**. What's left is in
[`docs/ROADMAP.md`](../../docs/ROADMAP.md).

## Build and run

Needs, on a 64-bit Windows 10 or 11 PC:

- the **.NET 10 SDK** (`winget install Microsoft.DotNet.SDK.10`);
- **Node.js 20+**, with the bridge's packages installed, because the build
  embeds the bridge:

  ```powershell
  cd bridge-server; npm install
  ```

- a **mingw-w64 g++**, to build the firmware core
  (`winget install BrechtSanders.WinLibs.POSIX.UCRT`, or MSYS2's). It's found
  on PATH, in winget's packages folder, or in `C:\msys64`; `SULTANA_CXX`
  names another. A shell that was open before it was installed doesn't have
  it on PATH yet, which is fine.

```powershell
dotnet run --project sultana-app/windows/Sultana
```

or build it and start `Sultana.exe` yourself:

```powershell
dotnet build sultana-app/windows/Sultana -c Release
```

The build runs two Node scripts before it copies their results beside
`Sultana.exe`. Both do nothing when their outputs are up to date:

- [`core/build-core.mjs`](core/build-core.mjs) compiles the firmware files
  listed in `FIRMWARE_SRCS` and `HOST_SRCS` in
  `robot/sultana-bot-v4/host/Makefile` (read from there, so there is no
  second list to keep in step) into `SultanaCore.dll`, which exports the C
  API in `sultana_core.h` and nothing else. It is linked statically, so it
  needs only the C runtime every Windows 10 and 11 has.
- [`bridge/embed.mjs`](bridge/embed.mjs) bundles the bridge from
  `bridge-server/src/`, copies in a Node runtime to run it, makes the
  one-plugin marketplace the app installs from, and gathers the licence
  texts. That runtime is the Node release pinned in `bridge/node.env`
  (24.22.1 LTS, the same as the Mac app's, with the SHA-256 of its Windows
  binary), which `bridge/fetch-node.mjs` downloads from nodejs.org and
  verifies; `install.ps1` and `release.ps1` run it. Before the first
  download, builds fall back to the Node on your machine. `SULTANA_NODE`
  overrides both. Bridge changes reach the app when it's rebuilt.

### Installing it as a normal app

```powershell
powershell -ExecutionPolicy Bypass -File sultana-app\windows\install.ps1
```

The scripts here aren't signed, and Windows doesn't run unsigned scripts
unless its execution policy allows them (it says the file "is not digitally
signed", or that running scripts is disabled). Starting them this way
allows this one run and leaves the PC's policy as it is; the same goes for
`release.ps1` below. Where the policy already allows local scripts,
`sultana-app\windows\install.ps1` on its own does the same.

That builds a Release copy into `sultana-app/windows/build/` (gitignored),
copies it to `%LOCALAPPDATA%\Programs\Sultana` (quitting an older copy
running from there), adds a Start menu shortcut and opens it. `-Dest DIR`
installs elsewhere; `-NoOpen` skips the launch; `-SystemNode` bundles the
Node on this machine instead of downloading the pinned one. Re-run it to
update after pulling changes. The installed copy uses the .NET runtime that
came with the SDK; `-SelfContained` makes it carry its own, as releases do.

Then turn on Settings ▸ General ▸ Open when I sign in to Windows from the
installed copy, so the start-up entry points at it.

### Making a release

```powershell
powershell -ExecutionPolicy Bypass -File sultana-app\windows\release.ps1
```

builds `sultana-app/windows/build/release/Sultana-<version>-win-x64.zip` (and
a `.sha256` beside it): one folder, `Sultana`, that runs from wherever it's
extracted and needs nothing installed, because it carries the .NET runtime
and the pinned Node. The first such build downloads the .NET runtime
packages from nuget.org. `-FrameworkDependent` leaves that runtime out: a
32 MB zip for PCs that have the .NET 10 Desktop Runtime.

The version is `<Version>` in `Sultana/Sultana.csproj`; keep it the same as
the Mac app's `MARKETING_VERSION`. The script refuses to build with
uncommitted changes unless you pass `-AllowDirty`.

The app isn't signed (there's no code-signing certificate), so Windows
SmartScreen warns the first time someone opens it: More info ▸ Run anyway.
[`docs/INSTALL.md`](../../docs/INSTALL.md) explains.

## Setting it up

Settings has three tabs: **General** (Start-up, Robot window, Taskbar),
**Setup** (Claude Code, Robot) and **Bridge**. It opens on General, except on
the first launch, which opens Setup. For Claude Code, all you need is
Setup ▸ Claude Code ▸ **Install Plugin**: the app runs the bridge itself on
port 8787, where the plugin's hooks go. When the connection needs fixing,
Settings opens on Bridge instead.

Open Settings from the menu: right-click the robot, or the Sultana icon in
the notification area (Windows 11 keeps new icons in the overflow, behind
the ^; drag it out to keep it in view).

The tabs hold what the Mac app's do, and
[its README](../macos/README.md#setting-it-up) describes each setting. In
short:

- **Setup ▸ Claude Code** installs the app's own copy of the `sultana`
  plugin (the `ClaudePlugin` folder beside `Sultana.exe`) with your `claude`
  command: validate, uninstall, remove the marketplace, add it, install. It
  looks for `claude` where its installers put it (`~\.local\bin`,
  `%APPDATA%\npm`, `Program Files\nodejs`, `~\.bun`, Volta) and then on PATH;
  an npm-installed `claude.cmd` is run through `cmd.exe`. State is read from
  `%USERPROFILE%\.claude` (or `CLAUDE_CONFIG_DIR`). If the command isn't
  found, or a step fails, Settings shows the commands to run yourself.
- **Setup ▸ Robot** has the steps and the values for a robot's setup portal,
  and says when one connects. **Let robots on my network connect** makes the
  built-in bridge listen on every interface; expect Windows Firewall to ask
  whether to allow it.
- **Bridge** chooses the built-in bridge or an external one, shows the
  status, and signs this PC in to Sultana cloud
  ([`docs/getting-started/CLOUD.md`](../../docs/getting-started/CLOUD.md)).

## The built-in bridge

The app carries the bridge (`bridge\bridge.mjs`, the TypeScript bridge from
`bridge-server/` bundled into one file) and a Node runtime to run it
(`bridge\sultana-bridge.exe`), and starts it as a child process
(`BuiltInBridge.cs`):

```
sultana-bridge.exe bridge.mjs --managed --host 127.0.0.1 --port 8787
```

It behaves as [the Mac app's does](../macos/README.md#the-built-in-bridge):
settings travel as arguments and the token as `BRIDGE_TOKEN`; the child gets
a clean environment (only what Windows needs a process to have); the app
connects once the bridge prints its ready line; exit status 3 means the port
was taken, retried every 10 s; any other exit restarts it after 1, 2, 4… up
to 30 s.

- **It dies with the app.** The app holds the bridge's stdin open and never
  writes to it. However the app ends (quit, crash, End Task), the pipe
  closes and the bridge exits, freeing the port.
- **Logs.** The bridge's stderr goes to
  `%LOCALAPPDATA%\Sultana\Logs\bridge.log`, moved to `bridge.log.1` at 2 MB;
  the app's own log is `sultana.log` beside it. Turn logs are off; to keep
  them (for making replay fixtures), add `"bridgeTurnLogs": true` to
  `%APPDATA%\Sultana\settings.json` and they go to
  `%LOCALAPPDATA%\Sultana\Bridge\logs\`.

## The robot on your desktop

Just the robot, floating on the desktop: no window frame, title bar or
buttons, and no taskbar button of its own. It is drawn from the same numbers
as the Mac app's (`RobotLayout.cs`, in the Figma frame's own units; change
it and `RobotLayout` in `sultana-app/macos/SultanaDock/RobotWindow.swift`
together): the contact shadow, the body disc, the two arms, then the
firmware's live screen inside its border. The arms follow the angle the
firmware commands, lagging at 360°/s like sultana-bot-v4's stepper.

- **Move it** by dragging the robot. It comes back where you left it; if
  that display has gone, it returns to the bottom right corner of the main
  one.
- **Resize it** in Settings ▸ General ▸ Size: Small (220 wide), Medium
  (320), Large (460) or Custom. Holding Ctrl and scrolling on the robot (a
  touchpad pinch arrives as that) switches to Custom at the new width.
- **Right-click** it for the menu: Hide Robot, Keep Robot on Top, Robot
  Size, Replay Log, Open Dashboard, Settings, About, Quit.
- **Keep on Top** floats it above other windows, including apps that fill
  the screen with a borderless window. It can't sit above a game running in
  exclusive full screen.
- Only the robot itself catches the mouse. Clicks anywhere else in its
  (rectangular, invisible) window, shadows included, go to whatever is
  behind.
- Touching it never takes the keyboard from the app you're working in.
- On a display that isn't scaled up, the screen is shown smaller than the
  panel's 360 pixels at most sizes, so each frame is shrunk by averaging;
  from 360 pixels up it is drawn with crisp panel pixels.

## On the taskbar

The Mac app lives in the Dock; this one lives on the taskbar
(`TaskbarPresence.cs`):

- **A taskbar button whose icon is the face, live.** It belongs to a window
  that is never seen (one transparent pixel, kept minimised). Clicking the
  button shows the robot, or opens Settings if the robot is already showing
  or the connection needs fixing. "Close window" on it quits Sultana.
- **It flashes** when a turn ends (a few times, then stops, like one Dock
  bounce; or until you click it; or not at all) and when an agent needs
  permission, as General ▸ Taskbar says. Not while one of Sultana's own
  windows is in front. Flashes see every session: they are read from the
  bridge's frames before the firmware's one-session latch.
- **The same face in the notification area**, with the menu on a right-click
  and the connection status when the pointer rests on it.
- **The icon** is the firmware's screen filling a rounded square, cropped as
  the Mac icon is (`IconArt`, shared with the static `Sultana.ico`). The
  mood ring isn't drawn around the face there, as it is on the robot: the
  screen is cut off just inside the ring, and the ring's colour outlines the
  icon's shape instead (no outline when the firmware draws no ring). The
  robot window still shows the ring where the robot has it. The icon is
  remade only when the firmware's pixels change, at most at the frame-rate
  cap (15 fps by default; 30 or 10 in Settings), because every new icon is a
  round trip to Explorer.

Starting Sultana while it's already running shows the running one.

## Face presets

A PC signed in to Sultana cloud is a device there, and a device can be given
a face preset: other emotions, verbs, sounds and colours than the ones built
in. The app asks the hosted bridge which it should run when it launches,
when it connects, and whenever the bridge says the answer may have changed.
A different preset, or a newer version, is downloaded and takes over at
once: the engine starts again on it, and the face picks the turn back up at
the agent's next event. Settings ▸ Bridge ▸ Sultana cloud shows which is
running, as **Face**.

The preset is kept in `%LOCALAPPDATA%\Sultana\Presets`, so it is there at
the next launch without a network. A new one is on trial for its first 30
seconds: if the app quits or dies in that time, the next launch goes back to
the one before and tells the bridge, and Settings says which version wasn't
used and why. A PC that isn't signed in runs the built-in face, and signing
out forgets what was stored.

The rules are the robots' own, run through SultanaCore.dll; the app's part
is `Sultana/Presets.cs`, the Mac's `Presets.swift`. See
[`docs/firmware/STORED_PRESETS.md`](../../docs/firmware/STORED_PRESETS.md#the-desktop-apps).
**None of this has run on Windows.** The C# compiles; the core's side is
tested on the host build, which is not the DLL.

## Sleep and wake

Before the PC sleeps, the app stops drawing and closes the socket, so the
firmware sees an ordinary disconnect. On wake it reconnects straight away.
The firmware's clock (`QueryUnbiasedInterruptTime`) pauses while the PC
sleeps. This path has not been exercised on a real sleep yet.

## Replaying a recording

The menu's **Replay Log…** plays a bridge recording (JSONL from
`bridge-server/scripts/record-ws.mjs`, such as
`robot/sultana-bot-v4/host/fixtures/claude-turn.jsonl`) in real time instead
of the live bridge, flashes included. When it ends, the app reconnects.

With `SULTANA_REPLAY_CLOCK=log` (below), the replay drives the firmware's
clock from the log in 1 ms steps, seeded like `sultana-replay --seed 1`, and
hashes every frame the firmware pushes. The hash lands in `events.log` and
`sultana.log` when the replay ends, and must equal the CLI's, and the Mac's:

```
frame-hash da1f46b81ca3d969 (1107 frames)
```

That proves the app runs the same firmware, fed the same way, to the pixel.
It does, on this build.

## Developer aids

Set these in the shell before starting `Sultana.exe`:

| Variable | Effect |
|---|---|
| `SULTANA_BRIDGE_MODE` | `builtIn` or `external`, overriding Settings ▸ Use. |
| `SULTANA_BRIDGE_PORT` / `_TOKEN` | Override the port and token for either mode (the built-in bridge runs on that port). With a token here, Credential Manager is never touched. A copy with its own port also runs beside an installed Sultana instead of handing over to it. |
| `SULTANA_BRIDGE_HOST` | Override the external bridge's host. |
| `SULTANA_CLOUD_URL` | The hosted bridge, overriding Sultana cloud ▸ Server (for example `http://127.0.0.1:8798`, from `bridge-server/scripts/dev-bridges.mjs`). |
| `SULTANA_CLOUD_KEY` | This PC's device key there (`sdk_dev_mac` on the dev bridges). With it set the app counts as signed in and Credential Manager is never touched. |
| `SULTANA_CLOUD_SHARE_BUS` / `_FOLLOW_BUS` | Override the bus this PC shares to, and the bus the robot follows. |
| `SULTANA_PRESET_DIR=C:\some\dir` | Keep downloaded face presets there instead of in `%LOCALAPPDATA%\Sultana\Presets`, so a second copy doesn't share the installed app's. |
| `SULTANA_REPLAY=C:\path\log.jsonl` | Replay a recording at launch, on the built-in face: no stored preset is loaded and none is asked for. |
| `SULTANA_REPLAY_CLOCK=log` | Replay on the log's clock and report the frame hash (see above). |
| `SULTANA_DEBUG_DIR=C:\some\dir` | Once a second, write `taskbar.png` (the icon as drawn), `robot.png` (the robot on a transparent background, while shown), `settings.png` (while Settings is open) and `state.json` (connection status, icon push rate, the firmware's verb/expression/emotion/latch/arm); append connections, built-in bridge states, flashes, replays and sleep/wake to `events.log`. |
| `SULTANA_DEBUG_SETTINGS=setup` | Open Settings at launch, on that tab (`setup`, `bridge` or `general`). |
| `SULTANA_LOG_CORE=1` | Write the firmware's own `LOG_*` output to `sultana.log`. |
| `CLAUDE_CONFIG_DIR` | Claude Code's own variable: point it at a throwaway folder when trying the plugin installer, so it doesn't touch your real `%USERPROFILE%\.claude`. |

Any setting can also be overridden for one run with a launch argument, which
is read without being stored, for example
`Sultana.exe -bridgeMode external -robotWindowOnTop true`.

A development copy beside the installed one, against the dev bridges:

```powershell
$env:SULTANA_BRIDGE_PORT = "8796"; $env:SULTANA_BRIDGE_TOKEN = "test"; $env:SULTANA_CLOUD_URL = "http://127.0.0.1:8798"; $env:SULTANA_CLOUD_KEY = "sdk_dev_mac"; dotnet run --project sultana-app/windows/Sultana
```

Hooks posted to that copy's bridge drive it without Claude Code:

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8796/hooks/claude -ContentType application/json -Body '{"hook_event_name":"UserPromptSubmit","session_id":"t","prompt":"hi"}'
```

Settings live in `%APPDATA%\Sultana\settings.json` (delete it to see the
first launch again); the bridge token and the cloud device key are in
Windows Credential Manager, as `Sultana/bridge-token` and
`Sultana/cloud-device-key`.

## Cost

Measured on the PC it was built on (Release build, 16 logical cores, a
3840×2160 display at 120 Hz and 100% scaling, robot at Medium, single 8 s
samples, so treat them as rough). Percentages are of one core, as on the Mac;
Task Manager shows a sixteenth of them here. "Working" is a turn with a
shell command running.

| | App, working | Explorer, working | App, asleep | Explorer, asleep |
|---|---|---|---|---|
| Robot shown, icon 15 fps | 15.4% | 5.3% | 8.2% | 2.0% |
| Robot hidden, icon 30 fps | 9.2% | 5.7% | | |
| Robot hidden, icon 15 fps | 5.5% | 5.1% | 2.3% | 1.8% |
| Robot hidden, icon 10 fps | 5.7% | 3.5% | | |

The robot window is the expensive part: about 2 ms for every redraw of a
transparent WPF window, most of it WPF's own overhead rather than the
transparency (an opaque window measured 13.7% and 5.7%). It is redrawn at
most 60 times a second, whatever the display's refresh rate; without that
cap it cost 25% on this 120 Hz display. Drawing the window without WPF is on
the roadmap.

## What differs from the Mac app

| Mac | Windows |
|---|---|
| The face in the Dock; the Dock icon bounces | The face on a taskbar button and in the notification area; the button flashes |
| A menu bar, and a Dock menu | One menu, on the robot and the notification-area icon. No keyboard shortcuts |
| The robot is hidden until you show it | The robot shows from the first launch (a taskbar icon is small) |
| Pinch to resize | Ctrl+scroll, which is what a touchpad pinch sends |
| On every Space, over full-screen apps | Over borderless full-screen windows. Windows has no public way to put a window on every virtual desktop, so the robot stays on the one it was shown on |
| Token and cloud key in the Keychain | In Credential Manager; it never prompts |
| Open at login (`SMAppService`) | The per-user Run key. If Sultana is switched off under Startup apps, Settings says so |
| Settings in `UserDefaults` | `%APPDATA%\Sultana\settings.json` |
| Logs in the system log and `~/Library/Logs/Sultana` | `%LOCALAPPDATA%\Sultana\Logs` |
| The socket drops after two missed pongs | After one: .NET's WebSocket has a pong timeout, not a count |
| Ad hoc signed; Gatekeeper asks once | Unsigned; SmartScreen asks once |
| arm64 only | x64 only (it runs on Windows on Arm under emulation, untried) |
| A robot window that stops redrawing while covered | It redraws whenever it's showing |

## Project notes

- One project, `Sultana/Sultana.csproj`: WPF on .NET 10, with Windows Forms
  referenced only for the notification-area icon and the colour dialog. Its
  files mirror the Mac app's, name for name where the job is the same:
  `AppController` (the Mac's `AppDelegate`), `SultanaEngine`, `BridgeSocket`,
  `BuiltInBridge`, `ClaudePlugin`, `Cloud`, `Preferences`, `Robots`, `Replay`,
  `Signals`, `RobotLayout` and `RobotWindow`, `TaskbarPresence` (the Mac's
  `DockTile` and `IconArt`), `SettingsWindow`, `DebugDump`. A behaviour
  change in one app usually wants making in the other.
- `core/` builds SultanaCore.dll; `bridge/` holds the embed step and the
  pinned Node. Adding a firmware source file needs nothing here: the list is
  read from the host `Makefile`.
- The robot window is a WPF window with a transparent background, made a
  tool window that never activates (`WS_EX_TOOLWINDOW`, `WS_EX_NOACTIVATE`).
  Every frame the app tests the pointer against the robot's shape and sets
  or clears `WS_EX_TRANSPARENT`, which is what lets clicks through. It is
  moved by hand rather than by Windows' own move loop, which expects a
  window that activates.
- The Settings and About windows use WPF's Fluent theme
  (`ThemeMode.System`), set per window: the robot window and the unseen
  taskbar window are kept out of it.
- Menus only close on a click elsewhere when their app is in front, and
  nothing of Sultana's usually is, so a one-pixel transparent window comes
  forward to own each menu (`AppController.ShowMenu`).
- The static icon, `Sultana/Assets/Sultana.ico`, is drawn by the app itself
  around a frame the firmware rendered: the thinking face, 3.5 s into the
  `claude-turn` fixture, as on the Mac.

  ```powershell
  robot\sultana-bot-v4\host\build\sultana-replay.exe robot\sultana-bot-v4\host\fixtures\claude-turn.jsonl --frames $env:TEMP\f --frame-every 100
  sultana-app\windows\Sultana\bin\Release\net10.0-windows\win-x64\Sultana.exe --make-icon $env:TEMP\f\frame_0003500.png sultana-app\windows\Sultana\Assets\Sultana.ico
  ```
