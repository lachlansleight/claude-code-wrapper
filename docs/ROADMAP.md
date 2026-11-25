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
  fixes go into both (their `agents/`, `app/`, `behaviour/` and `bridge/`
  folders are identical, a candidate for a shared library).

## Planned: the cloud bridge

A hosted bridge with accounts and named buses, so a robot no longer has to be
on the bridge's network: [`CLOUD_BRIDGE_PLAN.md`](CLOUD_BRIDGE_PLAN.md).
Nothing is built. It moves the bridge to a top-level `bridge-server/`, adds a
relay from the local bridge, a web dashboard, robot pairing by on-screen
code, and a TLS client in the v4 firmware. Its open decisions are in §7.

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
- Pairing a robot without typing a token; mDNS instead of the subnet sweep.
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
- **Long text can drop the robot's connection.** The bridge sends prompts and
  assistant text untrimmed, and the firmware's WebSocket library closes the
  connection (code 1009) on any frame over 15 KB. Found by reading the code,
  not reproduced. The cloud bridge plan's `max_text` option fixes it.
- **Claude Code's `Agent` tool** (subagents) and `TaskCreate`/`TaskUpdate`
  aren't in `activity-classify.ts`, so they arrive as `tool.unknown`.
- **`DEBUG_SERIAL_VERBOSE` in v3:** `sultana-bot-v3.ino` declares `now` twice
  in `loop()` with that flag on, so it won't compile.
- **The OpenCode plugin** forwards no assistant text, thinking, compaction or
  todo events, and is untested against OpenCode's current plugin API.
- **Bridge tidy-ups:** `/api/simulate-hook` is an empty stub and a comment in
  `http.ts` names a nonexistent `/api/hook-event`; `ws.ts` listens for
  `outbound_reply` and `session_event`, which nothing sends;
  `/api/raw/verb/overlay` drops `after_verb`; `package.json` says 0.2.0 while
  the bridge reports 0.3.0.
