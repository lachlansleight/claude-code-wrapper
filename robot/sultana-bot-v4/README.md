# sultana-bot-v4: Sultana firmware for the Waveshare ESP32-S3-Touch-LCD-1.85

The next Sultana body. Behaviour, face and bridge code are the same as
`sultana-bot-v3`; what changed is the hardware underneath.

| | sultana-bot-v3 | sultana-bot-v4 |
|---|---|---|
| Board | Seeed Studio XIAO ESP32-S3 | Waveshare ESP32-S3-Touch-LCD-1.85 (ESP32-S3R8, 16 MB flash, 8 MB PSRAM) |
| Display | GC9A01, 240×240, SPI | ST77916, 360×360, QSPI |
| Arm | hobby servo | X27.168 gauge stepper + VID6606 driver |
| New | | touch, speaker, microphone, IMU, 8-LED ring |

`robot/sultana-bot-v3/` is still the firmware for the robot that exists today. This
is the primary target, and the Sultana Mac app builds `robot/sultana-bot-v4/host`.

## Status

It has been flashed and starts (2026-12-14), but only its serial log has
been read: nobody has yet checked by eye or by hand what the hardware did.
From that log, on a board already paired with the hosted bridge:

- The display's init ran (`lcd: id 00 02 7F 7F -> rev2 init`), the LED
  ring's boot animation was sent, the IMU and the speaker came up, and the
  stepper ran its homing.
- **The touch controller did not answer** (`touch: no answer at 0x15`, an
  I2C nack at start-up). Not looked into.
- The preset store mounted on the `ffat` partition (10112 KB), and the robot
  connected to the hosted bridge over TLS with the pairing it had, asked
  which preset to run and was told the built-in.
- [Face presets](#face-presets) work on it, checked against a test bridge:
  given a preset it downloaded it, restarted, tried it and kept it; a new
  version saved on the bridge arrived by itself and was kept; a version
  whose trial was cut short by a restart was refused, the robot went back
  to the one before, and the bridge recorded why; given the built-in it
  went back to it and emptied its store.
- No restart or fault in the first minute; 121 KB of internal RAM and
  7.9 MB of PSRAM free with the face running.

What has been checked off the board:

- A full build with `arduino-cli` (core 3.3.2): 1,463,715 bytes, 46% of the
  3 MB app slot.
- `cd host && make test` passes: the behaviour traces match `sultana-bot-v3`'s
  apart from one arm angle that now rounds instead of truncating, the
  stepper's step-pulse logic passes its simulation, the synth and the
  verb sound player pass their test, and the firmware obeys a face preset
  other than the built-in one (the preset test).
- Frames rendered on the Mac at 360×360 match `sultana-bot-v3`'s 240×240 frames
  scaled up.

Still to be confirmed on the bench, roughly in the order worth trying:
the display (colours, speed, what it actually shows), touch (see above),
IMU, speaker, microphone, then the LED ring and the stepper. For presets,
what is left is what a log cannot show: that the face on the screen is the
preset's, and the escape button, which is not built.

## Arduino setup

Board: **Waveshare ESP32-S3-Touch-LCD-1.85** (esp32 core 3.0.7 or newer).

| Tools menu | Setting | Why |
|---|---|---|
| USB CDC On Boot | Enabled | Serial logs go over the USB-C port; the UART pins drive the stepper. |
| PSRAM | Enabled | The 360×360 framebuffer (259 KB) lives in PSRAM. |
| Partition Scheme | 16M Flash (3MB APP/9.9MB FATFS) | The sketch is 1.4 MB, more than a default 1.2 MB app slot holds. |

The sketch refuses to compile if the first two are wrong. The Arduino IDE
starts this board on the ESP SR 16M partition scheme; uploading with it fails
for want of `srmodels.bin`, a speech model this sketch doesn't build.

From the command line, [`sketch.yaml`](sketch.yaml) holds these options, so
no `-b` is needed. Build and flash (`arduino-cli board list` gives the port):

```
arduino-cli compile robot/sultana-bot-v4
arduino-cli compile --upload -p /dev/cu.usbmodemXXXX robot/sultana-bot-v4
```

A `-b` overrides `sketch.yaml` and must then carry every option:
`esp32:esp32:waveshare_esp32_s3_touch_lcd_185:CDCOnBoot=cdc,PSRAM=enabled,PartitionScheme=app3M_fat9M_16MB`.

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
  run: tie it to the driver's supply (`kStepperReset` stays -1). GPIO13,
  the only other spare pin, is the button on the back of the body that
  sends the robot back to the built-in face
  ([Face presets](#face-presets)); the firmware reads it with a pull-up, so
  it must be left open or wired to that button.
  DIR is on GPIO43 on purpose: the chip's boot ROM prints on that pin at
  reset, which would move the motor if it were STEP.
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
`FaceParams`, `BuiltinPreset.generated.h` (the built-in preset), gaze and bob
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

When the verb changes, the ring dissolves; it does not blend the four fields
as the face blends its own. Blending would carry a spotlight that has turned
to 1.7 back to 0 in half a second, a fast spin that no timeline holds. So
the ring keeps each verb that is still fading, playing its own timeline on
its own clock, and mixes the lights they give: over the 500 ms of a verb
change the old spotlight goes on turning as it dims, and the new one
brightens where its verb has it. A verb that arrives during a fade joins it,
and the ones already fading keep their shares. No verb is the emotion's
values, and fades the same way (`Face::ledRingBlendTick` in
[`src/face/LedSpotlight.h`](src/face/LedSpotlight.h)). The effective row's
`led_*` fields are therefore not what the ring shows during a change.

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

## Sound

Each verb can carry notes, drawn in the face editor's piano roll (Verbs ▸
Audio) and saved into the built-in face preset (`kVerbSounds` in
`BuiltinPreset.generated.h`, the preset's `verbSounds`). Three parts play
them:

- [`src/audio/Synth`](src/audio/Synth.h): four voices, each a sine, triangle,
  square, saw or pitched-noise oscillator with an attack/decay/sustain/release
  envelope, summed through a soft limiter. No hardware in it. Attack, decay
  and release are never shorter than 3 ms, so nothing clicks. A fifth note
  takes over the quietest voice that is fading out, or else the oldest.
- [`src/hal/Sound`](src/hal/Sound.h): streams the synth to the PCM5101 over
  I2S (44.1 kHz) from its own task. A note is heard about 15 ms after it is
  asked for.
- [`src/app/VerbSound`](src/app/VerbSound.h): each loop, starts and stops the
  notes that the verb's timeline crossed since the last loop. Notes follow
  the face's clock, so they land on a frame, not between frames; envelopes
  then run at audio rate.

A note is a tone at its amplitude, plus pitched noise on a second voice if
its noise level is above zero (zero amplitude makes it noise alone, on one
voice). Notes run from MIDI 36 to 84 (C2 to C6). The small speaker will not
give much of the bottom octave on a sine or triangle; the range may move
once that has been heard.

A verb's sound plays once each time the verb starts (starting the same verb
again plays it again), unless it is set to loop, when it repeats with the
animation. A verb change releases sounding notes over their own release
times.

Volume (0..100, default 50) and mute are stored on the robot and set from
the bridge's dashboard, or with a `config_change` frame carrying
`sound_volume` or `sound_muted` (`POST /api/raw/config/sound`). The board's
volume pot multiplies whatever they give.

The Face Editor's preview runs a port of the synth
(`bridge-server/dashboard/public/verb-synth.worklet.js`); a change to one
belongs in both.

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

Like `sultana-bot-v3`, this firmware can reach a bridge on its own network
or connect out to a hosted bridge ("Sultana cloud"), so the robot needn't be
anywhere near the agent. The setup page (hold BOOT at power-on) asks which.
Using it is in
[`docs/getting-started/CLOUD.md`](../../docs/getting-started/CLOUD.md), and
how the firmware does it (boot steps, pairing, `CloudConfig`, `CloudLink`,
the serial commands) is in
[`docs/firmware/BRIDGE_AND_EVENTS.md`](../../docs/firmware/BRIDGE_AND_EVENTS.md#the-hosted-bridge-cloudconfig-and-cloudlink).

What is particular to this board: frames waiting for the main loop are kept
in PSRAM, and the pairing screen is laid out for 360 pixels.

## Face presets

On a hosted bridge the robot can be given a face preset other than the one
compiled in. It downloads it, keeps it in the 9.9 MB `ffat` partition (as
LittleFS, mounted by the partition's label, which the first start formats),
tries it for 30 s before trusting it, and goes back to what it ran before if
the trial fails. The ways back to the built-in when a preset is wrong are
the serial command `/preset-builtin`, choosing the built-in for the robot on
the bridge, and a button between GPIO13 (test pad TP2) and ground, held for
half a second at power-on (`Board::kEscapeButton`; not built yet).
`/preset` says what is running. All of it is in
[`docs/firmware/STORED_PRESETS.md`](../../docs/firmware/STORED_PRESETS.md).

This has run on the board (2026-12-14, against a test bridge: a preset
fetched, tried and kept, a later version taken by itself, an interrupted
trial refused, and the way back to the built-in from the bridge), judged by
the serial log and the bridge's record, not by looking at the face. The
button has never been read, and `/preset-builtin` was not tried here; the
same code runs on `sultana-bot-v3`, where it was.

## Bringing it up

Open the serial monitor (115200). The boot log reports each part as
`ready` or not found. Then, one part at a time:

| Command | Checks |
|---|---|
| `/backlight 30` | Backlight dimming |
| `/touch` | Prints touch position and gesture as the screen is touched |
| `/imu` | Prints one accelerometer + gyro sample (about 1 g on one axis at rest) |
| `/beep`, `/beep 440 500`, `/chord`, `/noise 72` | Speaker: one sine, four voices at once (one of each waveform), pitched noise at a note |
| `/volume 80`, `/mute`, `/mute 0` | Stored volume and mute (the board also has a volume pot) |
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

Replays bridge sessions through the firmware and diffs the behaviour
traces, then runs the stepper simulation, the sound test and the preset
test. See [`host/README.md`](host/README.md).
