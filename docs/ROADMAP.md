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
- See the LED ring change verbs. Across a verb change it now mixes each
  verb's lights and no longer blends the spotlight's position, which made
  it spin (`robot/sultana-bot-v4/README.md`, The LED ring). Checked on a
  desktop and in the Face Editor's preview, not on the board.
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

## Face presets: built, not yet deployed

The face data has moved out of the firmware's headers into **presets**
([`FACE_PRESETS.md`](FACE_PRESETS.md)): the built-in one every device
carries, and those an account keeps on the hosted bridge, where they are
made and edited in the site's Face Editor and downloaded by the devices
given them. The plan it was built from, with what each of its nine steps
did and checked, is in
[`archive/face-presets/`](archive/face-presets/PLAN.md). `face-editor/` is
gone: its pages are in the bridge's site, and the built-in preset's source
is `bridge-server/presets/builtin.json`, which `npm run builtin` writes into
the firmware.

**To do: deploy.** `sultanabridge.of.glass` answers the preset routes (as of
2026-12-14) but serves the site from before the Face Editor. Deploying
`main` ([`HOSTING.md`](HOSTING.md)) puts the Face Editor there. Nothing on
a device needs changing for it: a robot or an app on current firmware
already asks which preset to run.

What has and hasn't run:

- Robots: both have fetched, tried, kept and refused presets on the bench
  (v4 on 2026-12-14, the day it was first flashed with this firmware),
  judged by their serial logs and the bridge's record. Nobody has looked at
  a preset's face on v4's screen, and its touch controller does not answer
  at start-up (`robot/sultana-bot-v4/README.md`, Status).
- The Mac app has; the Windows app has only been compiled.
- The Face Editor has been used against the dev bridges, not with Firebase
  sign-in or on the live bridge. Its sound preview loads but has not been
  listened to.

Left undone, in rough order of usefulness:

- **Migrating stored presets when a field is added.** The bridge has
  nothing that brings an older document up to date. It reads schema 7 and 8
  only because they have the same shape and differ in what a verb's
  keyframes mean, which it handles when compiling
  ([`FACE_PRESETS.md`](FACE_PRESETS.md#a-verbs-keyframes)); a stored
  schema 7 preset stays one until the Face Editor saves it.
  The first new drawing parameter has to add that
  ([`firmware/ADDING_A_FACE_PARAMETER.md`](firmware/ADDING_A_FACE_PARAMETER.md),
  step 4).
- **Import.** A preset exported as JSON can only be brought back with
  `POST /api/presets`, or made the built-in with `npm run builtin`.
- **The document's shape** is the old editor's, redundancies and all
  (`keyframe_count` beside `keyframes`; `verbTransitionDurMs`, which no
  device reads). Tidying it is a schema bump, and wants the migration above.
- **The Emotions and Verbs pages** are the old editor's panels as they
  were: some of their wording is from before ("Auto-Send (robot)"), and
  renaming is a browser prompt.
- **v4's escape button** (GPIO13, back to the built-in face) is in the
  firmware and not yet on a body; until it is, the escape is over serial.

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
- For the face: seeing unsaved edits on a real robot as you drag; editable
  rules for which events fire which trigger and how they move the mood;
  firmware updates over the air.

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
  [`archive/face-presets/PLAN.md`](archive/face-presets/PLAN.md), §6.
- **A cloud robot with no WiFi shows no face.** `setup()` opens the
  provisioning portal when no remembered network connects, and stays there,
  so a robot away from its networks never runs its face, stored preset or
  not.
- **A robot removed in the dashboard isn't told why.** Its connection is
  closed and its key refused, but it only pairs again after a restart, when
  it checks its key.
- **A verb whose first keyframe is not at 0 ms plays wrongly before it.**
  `sampleVerbTimeline` (`robot/*/src/face/VerbTimeline.cpp`) treats the time
  before the first keyframe as part of the first segment: `t_mod - t0`
  underflows there, so the fields get values from far outside the segment
  until the first keyframe is reached. The site's port
  (`face-engine/verbTimeline.ts`) extrapolates backwards instead, so the
  preview is wrong in a different way. It should be the tail of the wrap
  from the last keyframe. The Face Editor lets the first keyframe be dragged
  off 0; every built-in verb has one there. Found 2026-12-15, not fixed.
- **Claude Code's `Agent` tool** (subagents) and `TaskCreate`/`TaskUpdate`
  aren't in `activity-classify.ts`, so they arrive as `tool.unknown`.
- **The OpenCode plugin** forwards no assistant text, thinking, compaction or
  todo events, and is untested against OpenCode's current plugin API.
