# Firmware overview

The firmware is a layered C++ Arduino application. It joins WiFi, finds the
bridge, consumes agent lifecycle events over WebSocket, and turns them into
a face on a round display and motion on an arm. This page describes
`sultana-bot-v3`; `sultana-bot-v4` has the same structure on different
hardware (see its [README](../../robot/sultana-bot-v4/README.md)).

## Hardware (v3)

| Component | Pin / bus | Notes |
|---|---|---|
| Seeed Studio XIAO ESP32-S3 | — | the 115 200-byte framebuffer lives in internal SRAM |
| GC9A01 240×240 round TFT | SPI, pins in [`User_Setup.h`](../../robot/sultana-bot-v3/User_Setup.h) | 16 bpp, DMA; no backlight pin on this breakout |
| Hobby servo (SG92R class) | `SERVO_PIN` in `src/config.h` | clamped to ±45° by `MotionBehaviors` |
| BOOT button | GPIO 0 | hold 800 ms at power-up for the provisioning portal |

## Source layout

```
robot/sultana-bot-v3/
  sultana-bot-v3.ino      setup() / loop()
  User_Setup.h            TFT_eSPI pins and driver; the DISABLE_MOTORS build switch
  src/
    config.h              per-board defaults, from config.example.h
    core/       AsciiCopy, DebugLog
    hal/        Display, Motion, MotionBehaviors, Settings,
                Provisioning, ProvisioningUI, CloudConfig, PresetStore,
                WiFiManager, SerialDebugging
    bridge/     BridgeClient, BridgeDiscovery, CloudLink, CloudHttp,
                PresetSync
    agents/     AgentEvents, BridgeControl
    behaviour/  EmotionSystem, EmotionBlend, VerbSystem
    app/        EventRouter, SceneContextFill, StoredPreset, PresetCheck
    face/       FrameController, FrameEffective,
                Scene, SceneTypes, FaceRenderer, EffectsRenderer,
                MoodRingRenderer, ActivityDots, TextScene, VerbTimeline,
                FacePrimitives, FacePreset,
                BuiltinPreset.generated.h (generated)
  host/                   the same code built for a desktop, replay tests
```

`BuiltinPreset.generated.h` is written into both firmwares from
`bridge-server/presets/builtin.json` (`npm run builtin` in `bridge-server`;
[`FACE_PRESETS.md`](../FACE_PRESETS.md#changing-the-built-in)). Don't edit
it by hand.

## The face preset

The firmware names no emotion, verb or expression. A **face preset**
(`face/FacePreset.h`) is a complete face: its emotions, its verbs with their
timelines and notes, which verb each trigger plays, the background and
foreground colours, and the tuning numbers. Emotions, verbs and expressions
are indices into the preset, and how many there are is known at run time (at
most 32 emotions and 24 verbs). Every module reads the tables through
`FaceConfig::active()`.

The built-in preset is compiled in: `BuiltinPreset.generated.h` holds its
tables and `FacePreset.cpp` gathers them into one `FaceConfig::Preset`. It is
what `active()` returns unless `FaceConfig::setActive()` is given another,
which only v4's host tests do today.

Two things stay fixed in the firmware. One is how a face is drawn: the 32
`FaceParams` fields. The other is the list of **triggers**, the nine
situations the firmware plays a verb for (Thinking, Reading, Writing,
Executing, Straining, Asleep, Waking, Attention, Celebrating). The preset
says which verb each trigger plays, and a trigger may play none. In the
built-in preset each plays the verb of the same name (Asleep plays
`sleeping`, Attention plays `attracting_attention`), so these docs often
name the verb where the code names the trigger. See
[`VERB_SYSTEM.md`](VERB_SYSTEM.md#triggers-and-verbs) and
[`SCENE_AND_RENDERING.md`](SCENE_AND_RENDERING.md#the-face-preset-and-the-generated-header).

## Layering

```
                 ┌─────────────────────────────┐
   wifi  ──►     │  BridgeClient (ws, own task)│
                 └──────────────┬──────────────┘
                                ▼
                 ┌─────────────────────────────┐
                 │  CloudLink                  │   pairing, device state,
                 └──────────────┬──────────────┘   which bus; passes the rest on
                                ▼
                 ┌─────────────────────────────┐
                 │  AgentEvents + BridgeControl│   parse JSON frames
                 └──────────────┬──────────────┘
                                ▼
                 ┌─────────────────────────────┐
                 │  EventRouter                │   agent state →
                 │     ↳ VerbSystem            │   triggers / emotion drivers
                 │     ↳ EmotionSystem         │
                 └──────────────┬──────────────┘
                                ▼
                 ┌─────────────────────────────┐
                 │  SceneContextFill           │   snapshot world →
                 └──────────────┬──────────────┘   Face::SceneContext
                                ▼
                 ┌─────────────────────────────┐
                 │  FrameEffective             │   effective FaceParams
                 │  MotionBehaviors → Motion   │   drive the servo
                 │  FrameController            │   render one frame
                 └─────────────────────────────┘
```

There are no cyclic dependencies. The face never reads agent state
directly: it sees only the `SceneContext` snapshot assembled each loop.
The architecture is polled, not pushed, so adding an output (an LED ring,
a second display) means one more `tick()` that reads the same state.

## Boot (`setup()`)

1. **Serial** at 115200, then `SerialDebugging::displayStartMessage()`
   lists the serial commands.
2. **HAL**: `Settings::begin()` (face mode and motors flag from NVS),
   `Display::begin()` (panel, DMA, sprite in internal SRAM, boot splash),
   `CloudConfig::load()` and `StoredPreset::begin()` (which face preset to
   run: one this robot downloaded and kept, if it is on a hosted bridge, or
   the built-in; see [`STORED_PRESETS.md`](STORED_PRESETS.md)),
   `Motion::begin()` (servo at 50 Hz, 500–2400 µs, centred),
   `MotionBehaviors::begin()` (±45° safe range), `Face::begin()` (face
   state, RNG seed), `ProvisioningUI::begin()`.
3. **Provisioning.** The portal opens if nothing complete is stored, a
   one-shot portal request is queued, or the BOOT button is held for
   800 ms. Otherwise each remembered network is tried in turn (15 s
   each); if none connects, the robot shows "failed to connect" and opens
   the portal.
4. **Which bridge.** With Sultana cloud chosen in
   the portal (`CloudConfig`, loaded in step 2), the robot skips steps 5 to 7: it sets its clock by NTP (when
   the connection uses TLS), checks its stored key, pairs if it has none
   (showing a code and waiting for someone to enter it in the dashboard),
   then starts the behaviour systems and `Bridge::beginCloud()`. See
   [`BRIDGE_AND_EVENTS.md`](BRIDGE_AND_EVENTS.md#the-hosted-bridge-cloudconfig-and-cloudlink).
5. **Bridge discovery.** `BridgeDiscovery::find()` probes the last known
   bridge host, then sweeps the local /24 (see
   [`BRIDGE_AND_EVENTS.md`](BRIDGE_AND_EVENTS.md#bridgediscovery)). A host
   that moved is saved back to NVS. If nothing is found, "Bridge Server Not
   Found" shows for 3 s.
6. **Behaviour.** `EventRouter::begin()` starts `AgentEvents`, the emotion
   and verb systems, and registers the callbacks; `CloudLink::begin()` takes
   the bridge client's message and connection slots and passes frames on to
   the router.
7. **Bridge.** If discovery succeeded, `Bridge::begin(host, port, token)`
   opens the WebSocket. Otherwise `EventRouter::startIdle()` clears the boot
   Asleep trigger, leaving the idle face, and the robot stays offline until
   reboot.

## Provisioning portal

`Provisioning::runPortal()` switches the radio to an open soft-AP named
`robot-XXXX` (derived from the MAC) and serves a one-page form at the AP's
address (192.168.4.1 by default) for the WiFi network and password, and
where the agent's bridge is: **On this WiFi network**, with the bridge's
host, port and token, or **Sultana cloud**, with the hosted bridge's address
and a "Pair again, as a new device" box. `/save` stores them and reboots;
`/forget` and `/forget_all` wipe every stored network and the hosted-bridge
settings and reboot; any other path redirects to the form. The display shows the SSID and IP while the portal
runs. It blocks until a reboot.

The portal opens when nothing is stored yet, when no remembered network can
be joined, when the BOOT button is held at power-up, or after the
`/provision` serial command. Up to eight networks are remembered, most
recent first, each with its own bridge endpoint. The Sultana app's
Settings ▸ Setup ▸ Robot walks through this and shows the host, port and
token to enter. Storage details are in
[`CONFIG_AND_HAL.md`](CONFIG_AND_HAL.md#provisioning).

## Main loop (`loop()`)

```
SerialDebugging::tick()              # serial commands
WifiMgr::tick(ssid, password)        # reconnect on drop
Bridge::tick()                       # hand queued frames (up to 6) to the handlers
CloudLink::tick()                    # report a changed setting; ask for and fetch a face preset
EventRouter::tick()                  # verbs, held drivers, emotion
SceneContextFill::fill(ctx)          # snapshot for the face
StoredPreset::tick(now)              # keep a preset on trial once the loop has run 30 s
Face::tickEffectiveParams(ctx, now)  # smooth emotion, sample verb timeline, combine
MotionBehaviors::tick(ctx)           # arm target from the effective arm_* fields
Motion::tick()                       # servo layers
Face::tick(ctx)                      # render at most one frame (throttled)
delay(10)
```

`tickEffectiveParams` must run before `MotionBehaviors::tick`, which reads
its output, and before `Face::tick`, which draws it.

## Frame timing

| Subsystem | Rate | Source |
|---|---|---|
| Main loop | ≤ 100 Hz | `delay(10)` in `loop()` |
| Servo PWM | 50 Hz | `Motion::begin()` |
| Face render | 30 Hz (33 ms) | `frameAnim.tick_interval_ms` |
| Face render while reading/writing | 60 Hz (16 ms) | `frameAnim.tick_interval_stream_ms` |
| Emotion raw follow | τ = 50 ms | `emotionSim.tau_ms_raw_follow` |
| Emotion geometry smoothing | τ = 250 ms | `frameAnim.emotion_geometry_smooth_tau_ms` |
| Mood ring smoothing | τ = 200 ms | `frameAnim.mood_ring_tau_ms` |
| Stream effect alpha | τ = 100 ms | `frameAnim.effects_fade_ms` |
| Verb cross-fade | 500 ms | `kVerbTransitionDurMs` in `face/VerbTimeline.h` |

`frameAnim` and `emotionSim` are the active preset's; the figures are the
built-in preset's.

## Module index

| Module | Purpose |
|---|---|
| `BridgeDiscovery` | Boot-time search for the bridge: last known host, then a /24 sweep |
| `BridgeClient` | WebSocket transport on its own task, to a local or hosted (TLS) bridge; JSON parse, heartbeat, reconnect |
| `CloudLink` | Pairing with a hosted bridge, `device.state` reports, following a bus |
| `PresetSync`, `CloudHttp` | Asking a hosted bridge which face preset to run, and downloading it, on a task of their own |
| `StoredPreset` | Which preset to run at start-up; the trial of a new one; what is refused |
| `PresetCheck` | What a device sends when it asks which preset to run, and what each answer means |
| `PresetStore` | Two slots for downloaded presets (LittleFS) and the record of which to run (NVS) |
| `CloudConfig` | NVS-backed hosted-bridge address, and this robot's device ID, key and bus |
| `AgentEvents` | Parse `agent_event` envelopes into `AgentState`; session latch |
| `BridgeControl` | Parse control frames (display mode, motors, sound, servo override) |
| `EventRouter` | Composition root: wires bridge → behaviour, runs raw commands, holds derived drivers |
| `VerbSystem` | Discrete state machine: the trigger that is active (Asleep, Thinking, Reading, …) and the verb it plays |
| `EmotionSystem` | Continuous (valence, activation) point with held drivers and a snap |
| `EmotionBlend` | Blend `FaceParams` over the preset's emotion triangulation |
| `FacePreset` | What a face preset is made of, the trigger list, `FaceConfig::active()` and the lookups into it |
| `BuiltinPreset.generated.h` | Generated: the built-in preset's tables (13 emotions, 9 verbs, 15 triangles) |
| `SceneContextFill` | Snapshot live state into a flat `Face::SceneContext` |
| `FrameEffective` | Smooth the emotion blend, sample the verb timeline, combine into the effective `FaceParams` |
| `FrameController` | Per-frame face animation state (breath, bob, blink, gaze, mood ring); renders one frame |
| `Scene` / `TextScene` | Render-mode dispatch: face, or text and debug screens |
| `FaceRenderer` | Stateless eyes and mouth from resolved `FaceParams` |
| `EffectsRenderer` | Read/write code-stream effects |
| `MoodRingRenderer` | 6-px ring around the face |
| `ActivityDots` | Per-turn read/write tool counts as arcs of dots |
| `VerbTimeline` | Sample and cross-fade the active verb's keyframes |
| `Motion` | Layered single-channel servo driver |
| `MotionBehaviors` | Drive the arm from the effective `arm_*` fields |
| `Settings` | NVS-backed face/text mode and motors-disabled (on v4, the speaker's volume and mute too) |
| `Display` | GC9A01 panel, sprite framebuffer, splash screens |
| `Provisioning*` | WiFi and bridge credential store, captive portal |
| `WiFiManager` | Connect with timeout, reconnect |
| `SerialDebugging` | Serial console commands |

## Libraries

Install with the Library Manager; board package is the esp32 Arduino core
3.x, board XIAO_ESP32S3 with the 3 MB app partition scheme (the Tools
settings are in
[v3's README](../../robot/sultana-bot-v3/README.md#build-and-flash)).

- **WebSockets** by Markus Sattler (links2004/arduinoWebSockets;
  `WebSocketsClient.h`)
- **ArduinoJson** by Benoit Blanchon, v7
- **TFT_eSPI** by Bodmer, set up with
  [`User_Setup.h`](../../robot/sultana-bot-v3/User_Setup.h)
- **ESP32Servo** by Kevin Harrington, 3.0 or newer (v3 only; v4 has no
  servo)

## Conventions

- **One namespace per module**, no classes unless there's state worth
  encapsulating.
- **Polled state is primary.** Callbacks exist but are optional; the face
  reads a snapshot rather than being told what to do.
- **All display strings go through `AsciiCopy`.** Bridge payloads are
  UTF-8; the TFT bitmap fonts are 7-bit ASCII.
- **Non-blocking everywhere except `setup()`.** WiFi connect, bridge
  discovery, the provisioning portal and, for a hosted bridge, the clock
  sync, key check and pairing block on purpose.

## Key invariants and gotchas

- **The framebuffer must live in internal SRAM.** PSRAM is not DMA-safe for
  SPI master writes on the ESP32-S3 (v3; v4 uses QSPI and PSRAM). v3 has
  PSRAM on, so `Display::begin()` places the framebuffer in internal RAM
  itself.
- **TFT_eSPI bakes pins at compile time** from `User_Setup.h`, not
  `config.h`. The same file's `DISABLE_MOTORS` builds a v3 that never
  starts its servo.
- **`FrameEffective` and `FrameController` own all face animation state.**
  The renderers below them are stateless.
- **Body bob follows arm position, not arm period.** `FrameController`
  maps `Motion::currentOffsetDeg()` across the effective `arm_min_deg` …
  `arm_max_deg`. Arm range and timing are four `FaceParams` fields
  (`arm_min_deg`, `arm_max_deg`, `arm_period_ms`, `arm_interval_ms`), tuned
  in the Face Editor (emotion anchors and verb keyframes).
- **The bridge classifies tools, the firmware classifies access.**
  `activity-classify.ts` (bridge) maps tool name → `ActivityKind`;
  `AgentEvents::classifyActivity` maps `ActivityKind` plus shell-command
  shape → READ or WRITE. They serve different layers; don't unify them.
- **One session at a time.** The latch follows the most recent
  `turn.started` or `session.started`; see
  [`EVENT_RULES.md`](EVENT_RULES.md#session-latch).
- **Test on the device** for display and servo work; compiling isn't
  enough. Behaviour changes have `cd host && make test`.
