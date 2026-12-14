# sultana-bot-v3: firmware for the Sultana robot that exists today

ESP32-S3 firmware for the first built Sultana: a round face on a GC9A01
display and an arm on a hobby servo. It connects to a bridge over WiFi, on
its own network or [hosted on the internet](#reaching-agents-through-a-hosted-bridge),
and turns the agent events it receives into the face's expression and the
arm's motion.

[`sultana-bot-v4`](../sultana-bot-v4/README.md) is the firmware for the next
body and is now the primary target; this one stays for tweaks to the existing
robot until v4's hardware works. The Sultana Mac app builds
`sultana-bot-v4`'s core, not this one.

| | |
|---|---|
| Board | Seeed Studio XIAO ESP32-S3 |
| Display | GC9A01, 240×240 round, SPI (pins in [`User_Setup.h`](User_Setup.h)) |
| Arm | hobby servo on `SERVO_PIN` (in `src/config.h`) |

## Build and flash

Arduino IDE or `arduino-cli`, with the esp32 core (3.x). Libraries: TFT_eSPI,
ArduinoJson 7, WebSockets (Markus Sattler's), ESP32Servo.

1. **TFT_eSPI setup.** TFT_eSPI takes its driver and pins from a file called
   `User_Setup.h`, baked in at compile time. `arduino-cli` (which the
   Arduino IDE 2 builds with) puts the sketch folder first on the include
   path, so the copy it compiles is [`User_Setup.h`](User_Setup.h) here. A
   toolchain that doesn't do that reads the copy in TFT_eSPI's own library
   folder, and this file has to be installed there.
2. **`src/config.h`.** Copy `src/config.example.h` to `src/config.h` and set
   `SERVO_PIN`. Its WiFi and bridge values are only defaults until the robot
   is provisioned. This folder's host build also needs this file, for
   `SERVO_PIN`. (It is currently tracked in git with real values: see
   [`docs/ROADMAP.md`](../../docs/ROADMAP.md#known-issues).)
3. Board **XIAO_ESP32S3**, with these Tools settings (also in
   [`../../.vscode/arduino.json`](../../.vscode/arduino.json)):

   | Tools menu | Setting | Why |
   |---|---|---|
   | Partition Scheme | Default with spiffs (3MB APP/1.5MB SPIFFS) | The sketch is 1.37 MB: too big for a 1.2 MB app slot since it gained TLS for the hosted bridge. |
   | Flash Size | 8MB | What the board has, and what that partition scheme needs. |
   | PSRAM | OPI PSRAM | The board has 8 MB. Frames waiting from the bridge are kept there; see below. |

   ```bash
   arduino-cli compile -b esp32:esp32:XIAO_ESP32S3:PSRAM=opi,FlashSize=8M,PartitionScheme=default_8MB robot/sultana-bot-v3
   ```

   That build is about 1.32 MB, 39% of the 3.3 MB slot. A board last
   flashed with a 1.2 MB app scheme keeps its stored WiFi and bridge
   settings: both schemes put them (NVS) in the same place.

To run the robot from a supply its servo would brown out (a USB port, say),
uncomment `#define DISABLE_MOTORS` in [`User_Setup.h`](User_Setup.h): the
servo is then never started and never moves. The face still reacts, though
the body bob that follows the arm stays still. The boot log says "motors
disabled in this build" when the switch took.

The sprite framebuffer must stay in internal SRAM: PSRAM isn't DMA-safe for
SPI on the ESP32-S3. With PSRAM on, an allocation that size would go to
PSRAM, so `Display::begin()` places it in internal RAM itself and refuses
one that landed anywhere else. The boot log says which happened
("framebuffer: … bytes in internal RAM"), and how much PSRAM was found
("psram: … KB").

A build with PSRAM off still runs, and warns at boot. Frames waiting from
the bridge then share internal RAM with the framebuffer, WiFi and TLS,
with no limit on how much they take.

## First run

The robot opens a provisioning portal (a `robot-XXXX` access point with a web
form) when nothing is stored yet, when it can't join any network it knows,
when the boot button is held at power-up, or after the `/provision` serial
command. The form takes the WiFi network and password, and where the agent's
bridge is: **On this WiFi network**, with the bridge's host, port and token
(with the Sultana app, those are in its Settings ▸ Setup ▸ Robot), or
**Sultana cloud**, which needs nothing more.

On its own network it finds the bridge by itself: it tries the last address that
worked, then sweeps the local /24 on the bridge port, checking each candidate
with `GET /api/health`. If it finds nothing it runs offline until rebooted.

## Reaching agents through a hosted bridge

With **Sultana cloud** chosen, the robot connects out to a hosted bridge
(`sultanabridge.of.glass` unless the form says otherwise), so it needn't be
on the agent's network. It shows a code; entering that in the bridge's
dashboard adds the robot to an account and gives it a key and a bus to
follow. Using it is in
[`docs/getting-started/CLOUD.md`](../../docs/getting-started/CLOUD.md).

The code is the same as `sultana-bot-v4`'s. How it works (what happens at
boot, pairing, `hal/CloudConfig`, `bridge/CloudLink`, the serial commands
`/cloud`, `/set-cloud <url>`, `/cloud-off`, `/cloud-forget` and
`/set-cloud-key`) is in
[`docs/firmware/BRIDGE_AND_EVENTS.md`](../../docs/firmware/BRIDGE_AND_EVENTS.md#the-hosted-bridge-cloudconfig-and-cloudlink).
The bridge client runs its socket on its own task for both kinds of bridge,
so a slow connect or a TLS handshake never stalls the face. Two things are
particular to this board: its framebuffer is in internal RAM, as above,
and the pairing screen is laid out for 240 pixels.

This runs on the built robot, against the hosted bridge at
`sultanabridge.of.glass`.

## Face presets

On a hosted bridge the robot can be given a face preset other than the one
compiled in. It downloads it, keeps it in the 1.5 MB `spiffs` partition
(as LittleFS, which the first start formats), tries it for 30 s before
trusting it, and goes back to what it ran before if the trial fails. It
needs the PSRAM build: without PSRAM the robot runs the built-in. This
board has no spare pin for a button, so the way back to the built-in when a
preset is wrong is the serial command `/preset-builtin` (or choosing the
built-in for the robot on the bridge). `/preset` says what is running. All
of it is in
[`docs/firmware/STORED_PRESETS.md`](../../docs/firmware/STORED_PRESETS.md).

## Layout

```
sultana-bot-v3.ino     setup() and loop(): the order everything ticks in
User_Setup.h           TFT_eSPI pins and driver for the GC9A01
src/
  agents/              AgentEvents (parses the bridge's events, latches one session), BridgeControl (display mode, motors, arm frames)
  app/                 EventRouter (events → triggers and emotions), SceneContextFill
  behaviour/           VerbSystem, EmotionSystem, EmotionBlend
  bridge/              WebSocket client (local or hosted), BridgeDiscovery, CloudLink (pairing, device state)
  face/                rendering, FrameController, verb timelines, FacePreset (what a face preset is), BuiltinPreset.generated.h (generated)
  hal/                 display, servo, settings, WiFi, provisioning, CloudConfig, serial commands
  core/                small helpers
host/                  the same code built for a desktop: SultanaCore, the replay CLI, tests
docs/api/              how to generate API docs with Doxygen
```

The firmware names no emotion, verb or expression. They are data in a face
preset, and the one compiled in is `src/face/BuiltinPreset.generated.h`,
written from `bridge-server/presets/builtin.json`: to change it, see
[face presets](../../docs/FACE_PRESETS.md#changing-the-built-in).
That includes the face's background and foreground colours, which are not a
setting of the robot. See
[`docs/firmware/OVERVIEW.md`](../../docs/firmware/OVERVIEW.md#the-face-preset).

## Tests

`cd host && make test` replays bridge sessions through the
unmodified firmware and diffs the results against golden traces. Run it after
behaviour changes; see [`host/README.md`](host/README.md).

## Docs

[`docs/firmware/`](../../docs/firmware/README.md) explains how the firmware
works: events, verbs, emotions, rendering, motion and the HAL.
