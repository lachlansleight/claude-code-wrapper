# sultana-bot-v3: firmware for the Sultana robot that exists today

ESP32-S3 firmware for the first built Sultana: a round face on a GC9A01
display and an arm on a hobby servo. It connects to the bridge over WiFi and
turns the agent events it receives into the face's expression and the arm's
motion.

[`sultana-bot-v4`](../sultana-bot-v4/README.md) is the firmware for the next
body and is now the primary target; this one stays for tweaks to the existing
robot until v4's hardware works. The Sultana Mac app still compiles this
folder's core (`host/`), so its face matches this firmware's.

| | |
|---|---|
| Board | Seeed Studio XIAO ESP32-S3 |
| Display | GC9A01, 240×240 round, SPI (pins in [`User_Setup.h`](User_Setup.h)) |
| Arm | hobby servo on `SERVO_PIN` (in `src/config.h`) |

## Build and flash

Arduino IDE or `arduino-cli`, with the esp32 core (3.x). Libraries: TFT_eSPI,
ArduinoJson 7, WebSockets (Markus Sattler's), ESP32Servo.

1. **TFT_eSPI setup.** TFT_eSPI reads its pin settings from its own library
   folder, not from the sketch, so install [`User_Setup.h`](User_Setup.h)
   there; the file says how. Pins are baked in at compile time.
2. **`src/config.h`.** Copy `src/config.example.h` to `src/config.h` and set
   `SERVO_PIN`. Its WiFi and bridge values are only defaults until the robot
   is provisioned. The host build and the Mac app also need this file, for
   `SERVO_PIN`. (It is currently tracked in git with real values: see
   [`docs/ROADMAP.md`](../../docs/ROADMAP.md#known-issues).)
3. Board **XIAO_ESP32S3**. The Tools settings last used are in
   [`../../.vscode/arduino.json`](../../.vscode/arduino.json) (PSRAM disabled,
   8 MB flash, USB CDC). The sketch is close to full in a 1.2 MB app
   partition, so watch the size when adding features.

The sprite framebuffer must stay in internal SRAM: PSRAM isn't DMA-safe for
SPI on the ESP32-S3.

## First run

The robot opens a provisioning portal (a `robot-XXXX` access point with a web
form) when nothing is stored yet, when it can't join any network it knows,
when the boot button is held at power-up, or after the `/provision` serial
command. The form takes the WiFi network and password and the bridge's host,
port and token; with the Sultana app, those are in its Settings ▸ Setup ▸
Robot.

After that it finds the bridge by itself: it tries the last address that
worked, then sweeps the local /24 on the bridge port, checking each candidate
with `GET /api/health`. If it finds nothing it runs offline until rebooted.

## Layout

```
sultana-bot-v3.ino     setup() and loop(): the order everything ticks in
User_Setup.h           TFT_eSPI pins and driver for the GC9A01
src/
  agents/              AgentEvents (parses the bridge's events, latches one session), BridgeControl (raw commands)
  app/                 EventRouter (events → verbs and emotions), SceneContextFill
  behaviour/           VerbSystem, EmotionSystem, EmotionBlend, EmotionTriangulation.h (generated)
  bridge/              WebSocket client, BridgeDiscovery
  face/                rendering, FrameController, verb timelines, FACE_CONFIG_DATA.h (generated)
  hal/                 display, servo, settings, WiFi, provisioning, serial commands
  core/                small helpers
host/                  the same code built for a desktop: SultanaCore, the replay CLI, tests
docs/api/              how to generate API docs with Doxygen
```

`FACE_CONFIG_DATA.h`, `EmotionTriangulation.h` and `VerbEnum.generated.h` are
written by the [face editor](../../face-editor/README.md); edit them there.

## Tests

`cd host && make test` replays recorded bridge sessions through the
unmodified firmware and diffs the results against golden traces. Run it after
behaviour changes; see [`host/README.md`](host/README.md).

## Docs

[`docs/firmware/`](../../docs/firmware/README.md) explains how the firmware
works: events, verbs, emotions, rendering, motion and the HAL.
