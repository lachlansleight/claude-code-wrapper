# Sultana firmware documentation

How the ESP32-S3 firmware works: the bridge connection, the behaviour
systems that turn agent events into a face, the renderer, the arm and the
hardware layer.

There are two firmwares, [`robot/sultana-bot-v3/`](../../robot/sultana-bot-v3/README.md)
(the robot built today) and [`robot/sultana-bot-v4/`](../../robot/sultana-bot-v4/README.md)
(the next body, the primary target). Their `src/agents/`, `src/app/` and
`src/behaviour/` folders are identical (but for `app/VerbSound`, which only
v4 has), and `src/bridge/` nearly so, so the
behaviour docs (events, verbs, emotions, the bridge client) apply to both.
The rendering, motion and HAL docs describe v3: 240-pixel sizes, the hobby
servo, the GC9A01 panel. v4 draws the same face scaled by 1.5 to 360 pixels
and has a stepper arm, an LED ring and more hardware; its
[README](../../robot/sultana-bot-v4/README.md) covers those differences.

Per-board settings live in `src/config.h` in each firmware, copied from
`src/config.example.h`.

Read in order:

1. [`OVERVIEW.md`](OVERVIEW.md): hardware, source layout, the face preset,
   layering, boot, the main loop, frame timing, module index, libraries.
2. [`EVENT_RULES.md`](EVENT_RULES.md): the exact rules from bridge event to
   verb and emotion: session latch, event table, polled drivers, verb and
   emotion rules, disconnects, constants.
3. [`FRAME_CONTROLLER.md`](FRAME_CONTROLLER.md): the per-frame face
   pipeline: emotion smoothing and verb combine, breath, body bob, blink,
   gaze, mood ring.
4. [`EMOTION_SYSTEM.md`](EMOTION_SYSTEM.md): the valence × activation
   model, held drivers, the triangulated blend.
5. [`VERB_SYSTEM.md`](VERB_SYSTEM.md): triggers and verbs, the state
   machine, overlays, linger, Executing → Straining, and the verb timelines
   and cross-fade.
6. [`SCENE_AND_RENDERING.md`](SCENE_AND_RENDERING.md): scene composition,
   the eye and mouth shape model, effects, mood ring, activity dots, text
   and debug screens, and the files that hold the face preset.
7. [`MOTION.md`](MOTION.md): the servo driver and `MotionBehaviors`.
8. [`BRIDGE_AND_EVENTS.md`](BRIDGE_AND_EVENTS.md): bridge discovery, the
   WebSocket client, `AgentEvents`, `BridgeControl`, raw commands,
   `EventRouter`, `SceneContextFill`.
9. [`CONFIG_AND_HAL.md`](CONFIG_AND_HAL.md): display, settings,
   provisioning, WiFi, serial commands, utilities, `config.h`.

The firmware names no emotion, verb or expression: they are data, in a
[face preset](OVERVIEW.md#the-face-preset). The built-in preset
(`src/face/BuiltinPreset.generated.h`) is generated from
`bridge-server/presets/builtin.json`; emotions and verbs are added in the
Face Editor on the bridge's site. See
[`FACE_PRESETS.md`](../FACE_PRESETS.md). What
a preset cannot add is a drawing parameter, which is a firmware change:
[`ADDING_A_FACE_PARAMETER.md`](ADDING_A_FACE_PARAMETER.md) lists every
place it touches. A preset reaches a device compiled, as a blob:
[`PRESET_BLOB.md`](PRESET_BLOB.md) is its layout and what the firmware's
loader refuses. A robot on a hosted bridge downloads the preset it is given
and keeps it: [`STORED_PRESETS.md`](STORED_PRESETS.md) is where it keeps it,
how a new one is tried before it is trusted, and the ways back to the
built-in.

For the bridge itself (the producer of `agent_event`), see
[`docs/bridge/OBJECT_INTERFACE.md`](../bridge/OBJECT_INTERFACE.md),
[`docs/bridge/HOOK_MAPPING.md`](../bridge/HOOK_MAPPING.md) and
[`docs/bridge/CONTROL.md`](../bridge/CONTROL.md).
