# Roadmap

What's planned or known to be broken, in one place. Finished plans are in
[`archive/`](archive/README.md).

## Next: sultana-bot-v4 as the primary robot

Done: the arm angle is a float in both robots and the bridge (v3 rounds it
for its servo), the Mac app runs v4's core (360×360 frames), the face
editor's previews render at 360×360, and the LED ring is driven by four
keyframed face fields (brightness and a spotlight; see
[`robot/sultana-bot-v4/README.md`](../robot/sultana-bot-v4/README.md#the-led-ring)),
which the editor previews around the face. None of it has run on the v4
board yet.

- The face editor gains speaker data. It already writes the same headers to
  both robots; v3 ignores anything for hardware it lacks.
- Once the v4 body works, retire `robot/sultana-bot-v3/`. Until then, behaviour
  fixes go into both (their `agents/`, `app/` and `behaviour/` folders are
  identical, a candidate for a shared library; `bridge/` no longer is, since
  only v4 has the cloud client).

## Next: the cloud bridge, tested for real

A hosted bridge with accounts and named buses, so a robot no longer has to be
on the bridge's network. All of [`CLOUD_BRIDGE_PLAN.md`](CLOUD_BRIDGE_PLAN.md)
is written: `bridge-server/` (buses, accounts, pairing, the relay, the
dashboard), the Mac app's Sultana cloud settings, `sultana-bot-v4`'s cloud
client, and the face editor's key and bus. What is left is running it:

- Deploy it to `sultanabridge.of.glass` and set up Firebase. The
  Firebase-backed accounts (`bridge-server/src/firebase.ts`) pass their tests
  against the Firebase emulators, but have never met a real project.
- Run the v4 cloud client on a board: TLS, the bridge client's background
  task, pairing, the setup page. It has only been compiled.
- The end-to-end tests in
  [`CLOUD_SETUP_AND_TESTING.md`](CLOUD_SETUP_AND_TESTING.md), which also
  lists exactly what has and hasn't been tested.

Left out on purpose, for later: Claude Code cloud sessions; replaying the
current state to a client that reconnects; keys limited to one bus or to
publishing only; more than one server instance; choosing a bus on the
robot's touch screen; raw hook payloads in the dashboard.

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
- **Long text can drop a robot's connection, until it is reflashed.** The
  firmware's WebSocket library closes the connection (code 1009) on any frame
  over 15 KB, and prompts and assistant text can be longer. Both firmwares
  now ask the bridge to trim text (`max_text=1500`), but a robot running
  older firmware doesn't ask. Found by reading the code, not reproduced.
- **A robot removed in the dashboard isn't told why.** Its connection is
  closed and its key refused, but it only pairs again after a restart, when
  it checks its key.
- **Claude Code's `Agent` tool** (subagents) and `TaskCreate`/`TaskUpdate`
  aren't in `activity-classify.ts`, so they arrive as `tool.unknown`.
- **`DEBUG_SERIAL_VERBOSE` in v3:** `sultana-bot-v3.ino` declares `now` twice
  in `loop()` with that flag on, so it won't compile.
- **The OpenCode plugin** forwards no assistant text, thinking, compaction or
  todo events, and is untested against OpenCode's current plugin API.
