# sultana-bot-v4: Sultana firmware for the Waveshare ESP32-S3-Touch-LCD-1.85

The next Sultana body. Behaviour, face and bridge code are the same as
`sultana-bot-v3`; what changed is the hardware underneath.

| | sultana-bot-v3 | sultana-bot-v4 |
|---|---|---|
| Board | Seeed Studio ESP32-S3 | Waveshare ESP32-S3-Touch-LCD-1.85 (ESP32-S3R8, 16 MB flash, 8 MB PSRAM) |
| Display | GC9A01, 240×240, SPI | ST77916, 360×360, QSPI |
| Arm | hobby servo | X27.168 gauge stepper + VID6606 driver |
| New | | touch, speaker, microphone, IMU, 8-LED ring |

`robot/sultana-bot-v3/` is still the firmware for the robot that exists today. This
is the primary target, and the Sultana Mac app builds `robot/sultana-bot-v4/host`.

## Status

Nothing here has run on hardware yet. What has been checked:

- Every source file compiles with the ESP32 Arduino core's own compiler and
  headers (core 3.3.2). A full build, link and upload has not been done.
- `cd host && make test` passes: the behaviour traces match `sultana-bot-v3`'s
  apart from one arm angle that now rounds instead of truncating, and the
  stepper's step-pulse logic passes its simulation.
- Frames rendered on the Mac at 360×360 match `sultana-bot-v3`'s 240×240 frames
  scaled up.

Still to be confirmed on the bench, roughly in the order worth trying:
the display (init sequence, colours, speed), touch, IMU, speaker,
microphone, then the LED ring and the stepper once they are wired. After
those, [reaching a hosted bridge](#reaching-agents-through-a-hosted-bridge):
the TLS connection, the bridge client's background task, pairing and the
setup page's new option have only been compiled, like everything else here.

## Arduino setup

Board: **Waveshare ESP32-S3-Touch-LCD-1.85** (esp32 core 3.0.7 or newer).

| Tools menu | Setting | Why |
|---|---|---|
| USB CDC On Boot | Enabled | Serial logs go over the USB-C port; the UART pins drive the stepper. |
| PSRAM | Enabled | The 360×360 framebuffer (259 KB) lives in PSRAM. |
| Partition Scheme | 16M Flash (3MB APP/9.9MB FATFS) | `sultana-bot-v3` already filled the default 1.2 MB app slot. |

The sketch refuses to compile if the first two are wrong.

```
arduino-cli compile -b esp32:esp32:waveshare_esp32_s3_touch_lcd_185:CDCOnBoot=cdc,PSRAM=enabled,PartitionScheme=app3M_fat9M_16MB sultana-bot-v4
```

Libraries: TFT_eSPI, ArduinoJson 7, WebSockets (the same three as
`sultana-bot-v3`). ESP32Servo is no longer needed.

**TFT_eSPI is only used to draw into memory.** It cannot drive this panel,
so its pin and driver settings are ignored and there is no `User_Setup.h`
to install any more. Whatever setup the library has must load three fonts:
`LOAD_GLCD`, `LOAD_FONT2` and `LOAD_FONT4` (the `sultana-bot-v3` setup does).

## Hardware map

[`src/hal/Board.h`](src/hal/Board.h) is the single place pins live. The
on-board ones come from Waveshare's wiki, their ESP-IDF example and the
Rev 2.1 schematic.

| Part | Module | Bus / pins |
|---|---|---|
| ST77916 LCD | `hal/Display` | QSPI: SCK 40, D0–D3 46/45/42/41, CS 21, backlight 5; reset on expander |
| CST816 touch | `hal/Touch` | own I2C bus: SDA 1, SCL 3, INT 4; reset on expander |
| TCA9554 IO expander | `hal/IoExpander` | main I2C (SDA 11, SCL 10), address 0x20 |
| QMI8658 IMU | `hal/Imu` | main I2C, address 0x6B |
| PCM5101 DAC + amp | `hal/Sound` | I2S: BCLK 48, LRCK 38, DOUT 47 |
| I2S microphone | `hal/Mic` | I2S: SCK 15, WS 2, SD 39 |
| WS2812B ring ×8 | `hal/LedRing` | data on **GPIO12** (test pad TP1) |
| VID6606 + X27.168 | `hal/Stepper`, `hal/Motion` | STEP **GPIO44**, DIR **GPIO43** (UART header) |

The last two rows are this robot's own wiring and can be changed in
`Board.h`. The board only breaks out four spare GPIOs: 43 and 44 on the
UART header, and 12 and 13 as test pads next to the BOOT button.

Wiring notes:

- **Stepper.** STEP and DIR go to the VID6606's step and direction inputs
  for the channel the motor is on. RESET must be high for the driver to
  run: tie it to the driver's supply, or wire it to GPIO13 and set
  `kStepperReset`. DIR is on GPIO43 on purpose: the chip's boot ROM prints
  on that pin at reset, which would move the motor if it were STEP.
- **Logic levels.** The ESP32 drives 3.3 V. If the VID6606 and the LED
  ring run from 5 V, check that 3.3 V counts as "high" for them; a level
  shifter on STEP, DIR and the LED data line removes the doubt.
- **LED power.** Take the ring's 5 V from the supply, not from a GPIO or
  the 3V3 pin. The face data runs the ring at 30% (its LED Brightness
  default; see [The LED ring](#the-led-ring)), and `/led-brightness` can
  cap it further.
- **Battery.** `Board::begin` latches the board's battery power switch on.
  With no battery fitted this does nothing.

## Rendering at 360×360

The face is still described in the 240-unit space it was designed in:
`FaceParams`, `FACE_CONFIG_DATA.h` (the face editor's output), gaze and bob
amplitudes and verb keyframes are all unchanged from `sultana-bot-v3`. Renderers
multiply by 1.5 at the point where they draw
([`src/core/ScreenGeometry.h`](src/core/ScreenGeometry.h)), so the editor
and the emotion data do not know the panel size.

Text is the one thing that is not an exact 1.5× copy: bitmap fonts only
scale by whole numbers, so the text and debug screens use the next font
size up (26 px where `sultana-bot-v3` used 16 px), and fit slightly fewer
characters per line.

The board is mounted upside down in the body, so the picture and the touch
coordinates are turned 180 degrees: `kScreenRotated180` in
[`src/hal/Board.h`](src/hal/Board.h). The IMU's axes are left as the chip
reports them.

## The LED ring

All eight LEDs show the mood-ring colour that is drawn around the face,
gamma-corrected so dim colours stay dim. Four face fields, keyframed per verb
in the face editor, set how bright each LED is
([`src/face/LedSpotlight.h`](src/face/LedSpotlight.h)):

| Field | Default | Meaning |
|---|---|---|
| LED Brightness | 0.3 | Every LED is the ring colour times this. |
| Spotlight Brightness | 0.0 | Added to each channel in the spotlight, after LED Brightness, clamped to 0..1 (0 = no spotlight, negative darkens). Adding 0.5 to (0.9, 0.3, 0.6) gives (1.0, 0.8, 1.0). |
| Spotlight Size | 0.2 | Spotlight width as a fraction of the ring: 0.125 is one LED, 1 the whole ring, 0 none. |
| Spotlight Position | 0.0 | Spotlight centre in turns clockwise from the front, seen from above; wraps, so 1.25 is 0.25. |

The arithmetic is in the LED's own (linear) values, after gamma correction.
An LED the spotlight only partly covers gets that fraction of the addition,
so the spotlight grows and moves smoothly. Every verb sets the defaults on its first
keyframe, and every emotion holds them, so the ring has values with or
without a verb. `loop()` sets the ring after each `Face::tick`
(`updateLedRing` in `sultana-bot-v4.ino`).

The ring can go into the body at any rotation: set
`Board::kLedRingFrontTurns` to where the front of the robot is, in turns from
LED 0 (the first on the data line) in the direction the LEDs are numbered,
and `Board::kLedRingClockwise` to false if they are numbered anticlockwise
seen from above. To find LED 0, run `/led-boot`: the first LED lit in each
lap is LED 0, and the lap goes in numbering direction.

At boot the ring runs a check that takes about 1.5 s: one lit LED goes
round in red, then green, then blue, then the whole ring flashes white.
The boot log says how many frames were sent and how many the driver
refused. An unchanged ring is resent once a second, so LEDs that were
powered up late still pick up the colour.

## The arm

`hal/Motion` is the same choreography as before (jogs, waggle, thinking
drift, the emotion arm layer), now in fractional degrees. `hal/Stepper`
turns that into step pulses from a timer interrupt and homes the motor
against its end stop at boot, which takes about two seconds.

Numbers that will need setting once the arm exists:

- `Motion.cpp`: `kMotorDegPerArmDeg` (gear ratio and direction) and
  `kCentreMotorDeg` (where the arm's centre is, measured from the stop).
- `Stepper.cpp`: `kMaxSpeed` and `kAccel` (deliberately gentle for now),
  and `kDirLevelAwayFromZero` if homing runs the wrong way.

There is no position feedback: if the motor is asked for more than it can
do, it loses steps without the firmware knowing. `/home` re-homes it.

## Reaching agents through a hosted bridge

`sultana-bot-v3` only knows a bridge on its own network. This firmware can
also connect out to a hosted bridge ("Sultana cloud"), so the robot needn't
be anywhere near the agent. The setup page (hold BOOT at power-on) asks
which: **On this WiFi network**, as before, or **Sultana cloud**, which needs
only WiFi. Using it is in
[`docs/getting-started/CLOUD.md`](../../docs/getting-started/CLOUD.md).

What happens at boot in cloud mode (`startCloudBridge` in the sketch):

1. WiFi, as before. The LAN sweep (`BridgeDiscovery`) is skipped.
2. The clock is set by NTP (`CloudLink::syncClock`). Certificate checks fail
   on a clock at 1970.
3. If the robot has a key, the hosted bridge is asked whether it still
   accepts it (`CloudLink::checkKey`). A robot removed in the dashboard gets
   a "no" and forgets the key.
4. With no key, the robot **pairs** (`CloudLink::pair`): it asks the hosted
   bridge for a code, shows it (`Display::drawPairingCode`), and polls until
   someone enters the code in the dashboard. It then stores its device ID,
   key and bus. A code lasts ten minutes; the robot asks for a new one when
   it runs out.
5. `Bridge::beginCloud` connects to `wss://<host>/ws?bus=<bus>&max_text=1500`
   with the key in an `Authorization` header. The server's certificate is
   checked against the CA bundle built into the ESP32 core (the symbol
   `_binary_x509_crt_bundle_start`, in `libmbedtls`), so no certificate is
   stored in the sketch.

The parts:

| File | Does |
|---|---|
| `hal/CloudConfig` | The hosted bridge's address, and this robot's device ID, key and bus, in their own NVS namespace (`cloud_cfg`). Stored once, not per WiFi network. |
| `bridge/BridgeClient` | The WebSocket now runs on its own task (pinned to core 0), because connecting can block for seconds: an unreachable host, or a TLS handshake. Received frames wait in a queue and `Bridge::tick()` hands them to the handlers on the main loop, so `EventRouter` is still single-threaded and the face keeps animating. A bridge on the LAN uses the same task. |
| `bridge/CloudLink` | Pairing; sending `device.state` (model, firmware version, display mode, arm movement, colours, bus) on connect and when a setting changes, so the dashboard shows the robot's real settings; and obeying `device.set_bus` from the dashboard by storing the bus and sending `subscribe`, without reconnecting. It sits between `BridgeClient` and `EventRouter`, which is unchanged. |

Both kinds of bridge are asked to trim long text (`max_text=1500`): the
WebSocket library drops the connection on any frame over 15 KB.

The key is valid for every bus in the account; which bus the robot follows
is only stored on the robot, and the dashboard can change it while the robot
is connected.

Serial commands for this, mostly for testing:

| Command | Does |
|---|---|
| `/cloud` | Prints the settings (never the key itself) |
| `/set-cloud <url>` | Use a hosted bridge; `http://<ip>:<port>` for a test bridge on the LAN without TLS. Reboots |
| `/cloud-off` | Go back to a bridge on this network. Reboots |
| `/cloud-forget` | Forget the key, so the robot pairs again. Reboots |
| `/set-cloud-key <key> [bus]` | Set the key by hand, skipping pairing. Reboots |

Testing it on a board, first without TLS and then with, is in
[`docs/CLOUD_SETUP_AND_TESTING.md`](../../docs/CLOUD_SETUP_AND_TESTING.md#34-the-robot-first-without-tls).

## Bringing it up

Open the serial monitor (115200). The boot log reports each part as
`ready` or not found. Then, one part at a time:

| Command | Checks |
|---|---|
| `/backlight 30` | Backlight dimming |
| `/touch` | Prints touch position and gesture as the screen is touched |
| `/imu` | Prints one accelerometer + gyro sample (about 1 g on one axis at rest) |
| `/beep`, `/beep 440 500`, `/tune`, `/volume 80` | Speaker (the board also has a volume pot) |
| `/mic` | Prints sound level for 2 s |
| `/led`, `/led 255 80 0`, `/led-brightness 50` | LED ring: colour order (at 30%) and a cap on brightness (default 100%); `/led` also prints frames sent and failed |
| `/led-boot` | Replays the boot animation: one LED runs round in red, green, blue, then a white flash |
| `/home`, `/arm 20`, `/arm -20` | Stepper: homing direction, then a held offset |

If the picture is wrong, the boot log line `lcd: id .. -> rev2/default
init` says which of Waveshare's two panel init sequences was chosen. If it
shows sparkles or torn bands, lower `kPixelClockHz` in `Display.cpp` from
80 MHz to 40 MHz.

## Tests

```
cd host
make test
```

Replays recorded bridge sessions through the firmware and diffs the
behaviour traces, then runs the stepper simulation. See
[`host/README.md`](host/README.md).
