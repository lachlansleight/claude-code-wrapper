# Roadmap

What's planned or known to be broken, in one place. Finished plans are in
[`archive/`](archive/README.md).

## Next: sultana-bot-v4 as the primary robot

Done: the arm angle is a float in both robots and the bridge (v3 rounds it
for its servo), the Mac app runs v4's core (360×360 frames), the face
editor's previews render at 360×360, and the LED ring is driven by four
keyframed face fields (brightness and a spotlight; see
[`robot/sultana-bot-v4/README.md`](../robot/sultana-bot-v4/README.md#the-led-ring)),
which the editor previews around the face. Verbs carry notes for the
speaker, drawn in the editor's piano roll and played by a four-voice synth
([`robot/sultana-bot-v4/README.md`](../robot/sultana-bot-v4/README.md#sound));
the Mac app can play them too, and volume and mute are set from the
dashboard. v4's firmware builds (1.42 MB of its 3 MB app slot), but none of
it has run on the v4 board yet.

- Bring the v4 board up, part by part: its README lists the serial commands
  for checking each one. The hosted-bridge client is the same code that
  runs on v3.
- Hear the speaker. No verb has notes yet, and the synth has only been
  checked as samples on a desktop. Once it has been heard on the board:
  decide whether the note range (C2 to C6) should move up, since the small
  speaker will not give much of the bottom octave; and check for hiss from
  the amplifier and for clicks if the audio task is ever starved.
- A verb's sound replays every time the verb restarts, which is every tool
  call for Reading, Writing and Executing. If that proves too much, give
  each verb a quiet time before its sound can play again
  (`app/VerbSound.cpp`).
- The dashboard on the hosted bridge needs deploying to show the new Sound
  setting; until then `POST /api/clients/:id/send` or `/api/raw/config/sound`
  set it.
- Once the v4 body works, retire `robot/sultana-bot-v3/`. Until then, behaviour
  fixes go into both (their `agents/`, `app/` and `behaviour/` folders are
  identical, a candidate for a shared library; `bridge/` differs only in
  what `CloudLink.cpp` reports).

## Planned: face presets

Agreed, with eight of its nine steps built (PSRAM on v3; the firmware
naming triggers, not verbs, and reading its face data through an active
preset; the compiled preset, the bridge's compiler for it and the firmware's
loader; presets stored with an account on a hosted bridge, given to devices
and served to them compiled; the robots fetching the preset they are given,
trying it and keeping it; the desktop apps doing the same; the bridge's
site rebuilt in the editor's look, opening on the live robot; and the Face
Editor on that site, editing what is in a preset): the plan is
[`face-presets/PLAN.md`](face-presets/PLAN.md), and its §6 says where each
step stands. The face data has moved out of the firmware's headers into
presets stored with an account on the hosted bridge. Devices download the
preset they are given, an account can hold several, and they are made and
edited on the bridge's site: a preset can be made, changed on every page
(General, Emotions, Verbs, Triggers, Colours), saved, and is on the robot
wearing it a few seconds later, with nothing in the repo touched.

Next is step 9, the last: retire `face-editor/`, which is now only what
writes the built-in preset into the firmware's headers (a script takes that
over, from `bridge-server/presets/builtin.json`), finish the docs, and
deploy. Until `main` is deployed, `sultanabridge.of.glass` answers the
preset routes (as of 2026-12-14) but serves the site from before the Face
Editor.

How a robot or an app keeps a preset is in
[`firmware/STORED_PRESETS.md`](firmware/STORED_PRESETS.md). It has run on v3
and in the Mac app; not on v4, and not in the Windows app, which has only
been compiled.

Left from step 8, none of it in the way of step 9:

- The editor has no import: a preset exported as JSON can only be brought
  back with `POST /api/presets`.
- A stored document is still the old editor's shape, redundancies and all
  (`keyframe_count` beside `keyframes`, `verbTransitionDurMs`, which no
  device reads). Tidying it is a schema bump, easier once there is one
  editor.
- The Emotions and Verbs pages are the old editor's panels as they were:
  their text still says things like "Auto-Send (robot)", and renaming is a
  browser prompt.
- The sound preview has been loaded in the site but not listened to.

It takes in two things that used to be listed under Later: behaviour mapped
by something other than hard-coded verbs in `EventRouter` (the plan's
triggers), and the face editor's renaming, idle-animation editor and tuning
panel.

## The hosted bridge: what it doesn't do yet

The hosted bridge is built and running at `sultanabridge.of.glass`
([how it fits together](getting-started/CLOUD.md), [running your own](HOSTING.md);
the plan it was built from is in
[`archive/cloud-bridge/`](archive/cloud-bridge/PLAN.md)). Left out on
purpose, in rough order of usefulness:

- Claude Code's cloud sessions as a source of events.
- Replaying the current state to a client that reconnects. Today it waits
  for the next event.
- The Mac app's list of connected robots only shows robots on this Mac's own
  bridge; robots on the hosted bridge are listed in the dashboard.
- Raw hook payloads in the dashboard, which only shows that one arrived.
- Keys limited to one bus, or to publishing only. Any device key can read
  and command every bus in its account.
- More than one server instance. Buses live in one process's memory.
- Choosing a bus on v4's touch screen.

## The Mac app: to check

- The mood ring as the Dock icon's outline (rather than around the face in
  it) was written on Windows, where the Windows app's half was built and
  looked at. The Mac's half (`IconArt.swift`, `DockTile.swift`,
  `SultanaEngine.moodRingColor`, `tools/make_app_icon.swift`) has not been
  compiled or run. Build it, look at the Dock tile, and regenerate the
  static icon set (the command is in the Mac README): the one checked in
  still has the ring's slivers in its corners and no outline.

## The Windows app: what's left

[`sultana-app/windows/`](../sultana-app/windows/README.md) does what the Mac
app does (its README lists where Windows makes it differ). Built and tested
on Windows 10 only.

- Run it on Windows 11. Nothing in it is specific to Windows 10, but the
  robot window, the taskbar button's live icon and flashing, and the
  Settings window's theme all want looking at there.
- Make the self-contained release (`release.ps1`, the zip that needs nothing
  installed). Only the smaller `-FrameworkDependent` zip has been built: the
  .NET runtime packages wouldn't download from nuget.org on the day.
  `bridge/fetch-node.mjs`, which downloads the pinned Node, hasn't been run
  either.
- Draw the robot window without WPF (a layered window composed by hand). A
  redraw of a transparent WPF window costs about 2 ms, which makes the robot
  window most of the app's CPU use; the README's Cost table has the numbers.
- Sleep and wake, a second display at another scale, and the Windows
  Firewall prompt for robots on the network haven't been exercised.
- Put the robot on every virtual desktop (Windows has no public API for it),
  and stop redrawing it while it's covered.
- A code-signing certificate, so SmartScreen doesn't warn. An installer, if
  a zip turns out not to be enough.
- The Windows app's list of connected robots, like the Mac's, only shows
  robots on this PC's own bridge.

## Shipping

- A Developer ID build and notarisation (needs a paid individual Apple
  Developer membership). Releases are signed ad hoc until then; see
  [`INSTALL.md`](INSTALL.md).
- The first GitHub release, with the Windows zip beside the Mac disk image.
- Listing the plugin in Anthropic's plugin directory.

## Later

- A Linux app, as `sultana-app/linux/` beside `macos/` and `windows/`,
  sharing `sultana-app/common/`.
- HTTP-hook plugins for other agents, where they support HTTP hooks.
- Pairing a robot on the local network without typing a token (a robot on
  the hosted bridge already pairs by code); mDNS instead of the subnet sweep.
- After face presets: seeing unsaved edits on a real robot as you drag;
  editable rules for which events fire which trigger and how they move the
  mood; firmware updates over the air.

## Known issues

- **Committed credentials.** `robot/sultana-bot-v3/src/config.h` and
  `robot/sultana-bot-v4/src/config.h` are tracked and hold a WiFi password and
  a bridge token. Change both, move v3's `SERVO_PIN` into a board header (v4
  already has no `config.h` dependency outside provisioning), then untrack
  `config.h` in both and gitignore it.
- **WebSocket `permission_verdict`** does nothing: the bridge emits an event
  no one listens to. `POST /api/permissions/:id` clears the bridge's list but
  broadcasts a `permission_resolved` frame the robot and app ignore, so their
  pending permission stays until the agent's next hook or the turn's end.
- **v3's USB serial stopped answering once (2026-12-14).** After a flash,
  with the firmware running and working over the network, the port took
  nothing and gave nothing for about twenty minutes, and the flashing tool
  could not reset the chip through it. It then came back by itself. The
  cause is not known. It was not the firmware starting with nothing reading
  the port: that was tried and the port answered afterwards. See step 5 in
  [`face-presets/PLAN.md`](face-presets/PLAN.md), §6.
- **A cloud robot with no WiFi shows no face.** `setup()` opens the
  provisioning portal when no remembered network connects, and stays there,
  so a robot away from its networks never runs its face, stored preset or
  not.
- **A robot removed in the dashboard isn't told why.** Its connection is
  closed and its key refused, but it only pairs again after a restart, when
  it checks its key.
- **Claude Code's `Agent` tool** (subagents) and `TaskCreate`/`TaskUpdate`
  aren't in `activity-classify.ts`, so they arrive as `tool.unknown`.
- **The OpenCode plugin** forwards no assistant text, thinking, compaction or
  todo events, and is untested against OpenCode's current plugin API.
