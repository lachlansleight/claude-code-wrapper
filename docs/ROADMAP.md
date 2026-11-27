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
  identical, a candidate for a shared library; `bridge/` differs only in how
  v3 limits memory).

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

## Shipping

- A Developer ID build and notarisation (needs a paid individual Apple
  Developer membership). Releases are signed ad hoc until then; see
  [`INSTALL.md`](INSTALL.md).
- The first GitHub release.
- Listing the plugin in Anthropic's plugin directory.

## Later

- Linux and Windows apps, as `sultana-app/<platform>/` beside `macos/`,
  sharing `sultana-app/common/`.
- HTTP-hook plugins for other agents, where they support HTTP hooks.
- Pairing a robot on the local network without typing a token (a robot on
  the hosted bridge already pairs by code); mDNS instead of the subnet sweep.
- Behaviour mapped by verb slug instead of hard-coded verbs in `EventRouter`
  (the last open part of
  [`archive/DYNAMIC_EMOTION_AND_VERB_ARRAYS.md`](archive/DYNAMIC_EMOTION_AND_VERB_ARRAYS.md)).
- Face editor: renaming emotions and verbs, an idle-animation editor, one
  panel for the simulation tunables
  ([`face-editor/EDITOR_OUTPUT.md`](../face-editor/EDITOR_OUTPUT.md) §4).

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
- **A robot removed in the dashboard isn't told why.** Its connection is
  closed and its key refused, but it only pairs again after a restart, when
  it checks its key.
- **Claude Code's `Agent` tool** (subagents) and `TaskCreate`/`TaskUpdate`
  aren't in `activity-classify.ts`, so they arrive as `tool.unknown`.
- **The OpenCode plugin** forwards no assistant text, thinking, compaction or
  todo events, and is untested against OpenCode's current plugin API.
