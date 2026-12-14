# SultanaCore: the sultana-bot-v4 firmware on a desktop

This folder builds the firmware's own behaviour, face and motion code for a
desktop host, unmodified, and drives it through a small C API. Through the
`sultana-replay` CLI it is the firmware's regression test suite.

It is also the engine inside the Sultana apps: the Mac app
(`sultana-app/macos/`) compiles the same files into a static library, and
the Windows app (`sultana-app/windows/`) into a DLL. It renders at the
panel's 360x360; the C API returns a fractional arm angle and has the LED
ring's colour (the mood ring's, which the apps draw as their icon's outline)
and per-LED light, which the apps don't use.

Nothing here is compiled into the ESP32 build: Arduino only compiles the
sketch's `src/` folder.

## Build

Needs a C++17 compiler (clang or gcc) and `make`.

```bash
cd robot/sultana-bot-v4/host
make          # build/libSultanaCore.a and build/sultana-replay
make test     # replay every fixture, diff against its golden trace;
              # check the built-in preset's blob, and replay again from it;
              # then run the stepper simulation, the sound test and
              # the preset test
```

On Windows, use a mingw-w64 gcc and its `make` (WinLibs:
`winget install BrechtSanders.WinLibs.POSIX.UCRT`; or MSYS2), from Git Bash
so `make` has a shell: `mingw32-make`, `mingw32-make test`. The traces and
the frame hash come out the same as on a Mac. The tools are linked
statically there, so they run from any shell whatever other gcc runtime
DLLs are on PATH. The Windows app doesn't use
this Makefile: it builds the same files into a DLL with
`sultana-app/windows/core/build-core.mjs`, which reads the file lists from
it.

## Replaying a log

```bash
./build/sultana-replay fixtures/claude-turn.jsonl --trace
```

```
t=   9193 ms  << agent_event activity.started (shell.exec) [fixture-a]
t=   9193 ms     verb=executing     expr=verb_executing   v=+0.55 a=0.50 arm=-18 latch=fixture-a
t=  14193 ms     verb=straining     expr=verb_straining   v=+0.52 a=0.50 arm=-10 latch=fixture-a
```

`<<` lines are frames the robot received; the other lines appear whenever
the effective verb, expression, latched session or pending permission
changes, with valence, activation and the commanded arm angle. `>>` lines are
frames the robot sent back (`request_sessions`).

| Option | |
|---|---|
| `--trace` | Print the trace above. |
| `--frames DIR` | Write the screen as PNGs into `DIR` every `--frame-every` ms (default 250). |
| `--seed N` | Seed for blink and glance timing (default 1). Same log and seed, same pixels. |
| `--step MS` | Simulation step (default 1 ms, close to the device's loop rate). |
| `--tail MS` | Keep running this long after the last frame (default 4000). |
| `--frame-hash` | Print a hash over every frame pushed, to check whether anything on screen changed. |
| `--final-state` | Print the core's state JSON at the end. |
| `--logs` | Show the firmware's `LOG_*` output on stderr. |
| `--preset FILE` | Load a face preset from its blob before the replay, in place of the built-in. Exits 1, saying why, if the firmware refuses it. |

Two more forms need no log:

| | |
|---|---|
| `sultana-replay --check-preset FILE …` | Say whether the firmware would load each blob, and if not, why not. Exits 1 if any is refused. |
| `sultana-replay --dump-builtin FILE` | Write the built-in preset as a blob. |

A blob is a preset compiled for a device
([`docs/firmware/PRESET_BLOB.md`](../../../docs/firmware/PRESET_BLOB.md));
`bridge-server/scripts/compile-preset.mjs` makes one from a preset document.

The log is JSONL, one received WebSocket frame per line, as written by
`bridge-server/scripts/record-ws.mjs`:

```
{"t": 2538, "frame": {"type": "agent_event", ...}}
{"t": 27258, "connected": false}
```

`{"t", "text": "<raw frame>"}` also works. The clock comes from `t`, so a
replay is deterministic.

## Fixtures and golden traces

`fixtures/*.jsonl` are real bridge recordings, except `commands.jsonl`,
which is written by hand and drives the firmware with raw commands;
`fixtures/*.trace.txt` are the traces they produce today. `make test` fails
if the firmware now behaves differently. If the change was intended, run
`make golden` and commit the new traces with the firmware change, so the
diff shows the behaviour change. Recording new fixtures:
[`fixtures/README.md`](fixtures/README.md).

`fixtures/builtin.blob` is the built-in preset as a blob. `make test` fails
if the built-in no longer matches it, and replays every fixture a second
time with the built-in loaded from it: the trace and every frame must be
the same as from the compiled-in tables. `make golden` rewrites it too, so
run that after the built-in changes (`npm run builtin` in `bridge-server`).
The bridge's tests
compile the same preset and compare against this file, which is what keeps
the bridge's compiler and the firmware's loader in step.

## How it works

```
stubs/        Arduino.h, TFT_eSPI.h, Preferences.h, esp_random.h
hal/          Display_host.cpp, LedRing_host.cpp, Stepper_host.cpp, Bridge_host.cpp:
              host versions of the matching src/hal/ headers and of
              src/bridge/BridgeClient.h; PresetStore_host.cpp, the preset
              store as files in a folder (the desktop apps) or in memory
              (the preset test)
stepper-sim/  the real src/hal/Stepper.cpp run against a simulated clock
sound-test/   the synth and the verb sound player, checked against the host build
preset-test/  the firmware run on a face preset other than the built-in, the
              blob loader given damaged blobs, a robot's choice of stored
              preset (src/app/StoredPreset.cpp) put through restarts, crashes
              and a damaged store, the rules of asking the bridge
              (src/app/PresetCheck.cpp), and the core's stored-preset
              functions over a real folder (built with the sanitizers)
core/         sultana_core.h / .cpp: the C API (read the header for the contract);
              blob_writer.h, which writes a preset as a blob for the tests
cli/          sultana-replay, plus a dependency-free PNG writer
third_party/  ArduinoJson 7.4.3 (single header), TFT_eSPI licence
fixtures/     logs (recorded, and one written by hand), golden traces, the
              scenario script that made the recordings
```

- **The firmware files compile as they are.** `FIRMWARE_SRCS` in the
  `Makefile` lists them: everything under `agents/`, `app/`, `behaviour/`,
  `core/` and `face/`, plus `hal/Motion.cpp`, `MotionBehaviors.cpp` and
  `Settings.cpp`. WiFi, provisioning, serial debugging, bridge discovery, the
  hosted-bridge client (`CloudLink`, `CloudConfig`), the hardware drivers
  (display, stepper, LED ring, touch, IMU, sound, mic) and the real
  WebSocket client are left out.
- **The sprite is pixel-faithful.** `stubs/TFT_eSPI.h` ports TFT_eSPI's
  sprite primitives (lines, circles, the anti-aliased `fillSmoothCircle`)
  so edges land on the same pixels as the panel. Text drawing is a no-op;
  only the text and debug render modes use it, and the host forces face mode.
- **Clock and randomness are injected.** `millis()` is whatever the host
  passed to the last API call, plus 10 s so it is never 0. `random()` and
  `esp_random()` share one seeded xorshift generator.
- **Loop order matches `sultana-bot-v4.ino`.** `sultana_core_tick()` runs
  `EventRouter::tick`, `SceneContextFill::fill`, `Face::tickEffectiveParams`,
  `MotionBehaviors::tick`, `Motion::tick`, `Face::tick`, then sets the LED
  ring (mood-ring colour, scaled and spotlit per LED), in that order. The face throttles itself to
  33 ms (16 ms while code streams show), so ticking faster changes nothing.
- **The stepper is ideal here.** `hal/Stepper_host.cpp` reaches every target
  at once, so traces show the arm angle the firmware commanded. The real
  step-pulse logic is checked separately by `stepper-sim/`, which runs
  `src/hal/Stepper.cpp` itself against a simulated microsecond clock and
  checks homing, exact arrival, the speed limit and even step spacing. It
  does not model the motor, so it says nothing about whether the speed and
  acceleration limits suit the real arm.

Adding a firmware source file means adding it to `FIRMWARE_SRCS` here and to
the `SultanaCore` target in `sultana-app/macos/`, which compiles the same
list. (The Windows app reads `FIRMWARE_SRCS` and `HOST_SRCS` from this
Makefile, so it needs nothing.) If it needs a new Arduino or ESP-IDF API, extend the matching stub; if it is a
hardware driver, give it a host version under `hal/` instead.

## Sound

The synth and the verb sound player are the firmware's own files; only the
speaker driver has a host version (`hal/Sound_host.cpp`). A host that wants
sound calls `sultana_core_audio_enable(true, rate)` and then pulls samples
with `sultana_core_audio_render()` from its audio callback, the one core
call that may come from another thread. Until then notes are dropped, so the
replay CLI and the traces are unaffected by them.

`sound-test/` checks both parts: the synth by its samples (a note sounds,
stays in range, starts and ends without a click, frees its voice), the
player by counting what it asks the speaker for as a timeline is stepped.

## The preset test

The fixtures only ever run the built-in face preset, where each trigger
plays a verb of its own. `preset-test/` checks that the firmware goes by
the active preset and by triggers, not by what the built-in happens to
contain. `make test` runs it last. Its first three parts are about the
preset; the rest are about loading one from a blob, below.

- **The built-in is well formed.** Every count is within capacity, and
  every index a table holds (an emotion's row, a trigger's verb, a
  timeline's verb, a keyframe's field, an anchor's emotion, a triangle's
  corners) points inside the table it indexes.
- **A variant is obeyed.** A copy of the built-in is made active with
  `FaceConfig::setActive()`: triggers moved to other verbs, three of them
  (Asleep, Waking, Celebrating) playing nothing, other background and
  foreground colours, another resting emotion and a shorter strain delay.
  Events and direct calls then check that:
  - the robot starts asleep with no verb, on the preset's resting
    expression, and the frame is drawn on the preset's background;
  - a turn that starts while asleep reaches Thinking although Waking plays
    nothing;
  - a reading tool sets the Reading trigger and plays the verb the preset
    gives it, the verb lingers after its tool, and Executing becomes
    Straining after the preset's delay;
  - an overlay with a verb plays and gives back what was there, and one
    with nothing to play only does what was to follow it;
  - a verb started by name counts as the first trigger that plays it;
  - `setActive(nullptr)` restores the built-in.
- **Breathing follows the preset.** `Face::faceBreathes()` is true for an
  emotion flagged as breathing, false for one flagged as holding still,
  false while asleep, and false for a verb with a timeline.

The loader (`src/face/PresetBlob.cpp`) is the only firmware that reads
bytes from outside, so the same test tries to break it. The whole test, and
all the firmware it links, is built with the address and
undefined-behaviour sanitizers (`SANITIZE=` on the `make` command line turns
them off, for a compiler without them):

- **A round trip.** The built-in, written as a blob, loads back as a preset
  that writes out as the same bytes. A blob that is refused leaves the
  loaded preset alone.
- **A variant from its blob.** A preset that differs from the built-in is
  loaded through `sultana_core_load_preset()` and run: its triggers, tuning
  and background are the ones in use, and the core's state names it.
- **Damage.** A blob cut short at any length is refused, with or without
  its length and checksum made to agree. So is one with any single bit
  changed. Then 58 particular kinds: a wrong format or ID, sections missing,
  doubled or overlong, every count past its capacity, every kind of index
  pointing outside its table, values the firmware would divide by, numbers
  that are not finite, names it cannot hold, a field outside its range.
- **Extremes.** Every field at the least it may be, and at the most, in
  every emotion and in a verb's keyframes, is loaded and drawn.
- **Fuzzing.** 400 blobs damaged at random, with the checksum made to
  agree so that it is the checks on the contents that are tried. Whatever
  the loader accepts must be well formed and is run. `PRESET_FUZZ=30000
  build/preset-test` does more.

## What matches the robot

Identical: every rule in the event-to-verb and emotion logic, frame cadence,
face geometry, mood ring, code streams, activity dots, and the arm angle the
firmware commands. Not identical: blink and glance timing (random), how far
the arm motor has actually travelled, the panel's colour response, and
text/debug render modes. More detail in
[`docs/archive/mac-app/PLAN.md`](../../../docs/archive/mac-app/PLAN.md) §4.7.

Behaviour the replays have surfaced, all real firmware behaviour:

- A turn that starts within 1.5 s of `session.started` plays Waking again,
  because the current trigger is still Asleep until the first Waking overlay
  finishes (`two-sessions` fixture, t=1535).
