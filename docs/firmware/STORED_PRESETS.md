# Stored presets: which face a robot runs

A robot on a hosted bridge can be given a face preset other than the one
compiled into it. It downloads that preset as a
[blob](PRESET_BLOB.md), keeps it in flash, and runs it from then on, with or
without a network. This page is how it does that without ever being left
unable to start. The desktop apps do the same with the same code:
[the last section](#the-desktop-apps) is what differs.

A robot on a bridge on its own network does none of this: it runs the
built-in preset and its store is left alone. The bridge's side (who gives a
robot which preset, and the two routes a robot calls) is in
[`bridge-server/README.md`](../../bridge-server/README.md#face-presets).

| File | Job |
|---|---|
| `src/hal/PresetStore` | The storage: two slots and one record. |
| `src/app/StoredPreset` | What to run at start-up, the trial, what is refused. No network. |
| `src/app/PresetCheck` | What a device sends when it asks which preset to run, and what each answer means. No network, no state. |
| `src/bridge/PresetSync` | Asking the bridge and fetching the blob, on a task of its own. |
| `src/bridge/CloudHttp` | One HTTPS request at a time to the hosted bridge. |

All five are the same file in both robots. `StoredPreset` and `PresetCheck`
are also part of SultanaCore, over a host version of the store
(`host/hal/PresetStore_host.cpp`), which is how the desktop apps come to
follow the same rules and how v4's preset test can restart a "robot" at
will.

## What is kept

- **Two slots**, each one blob, as files on a LittleFS filesystem
  (`/a.blob`, `/b.blob`). The filesystem is mounted on whichever spare data
  partition the board's partition scheme has: `spiffs` (1.5 MB) on v3,
  `ffat` (9.9 MB) on v4. LittleFS is used on both, by the partition's label
  whatever its subtype says, because a power cut cannot corrupt it. The
  first start formats the partition.
- **One record** in NVS (namespace `preset`, key `state`), written as a
  single value so that a power cut leaves the old record or the new one:

  | Field | Meaning |
  |---|---|
  | `active` | The slot to run, or none for the built-in. |
  | `trial` | A slot holding a preset that has not proven itself, or none. |
  | `trialStarted` | The robot has started on the trial slot once. |
  | `crashes` | Crashed starts in a row with the active preset. |
  | `refused…` | The ID, version and reason of a preset not to fetch again. |

A robot with no PSRAM (v3 built with `PSRAM=disabled`), no spare partition,
or a filesystem that will not mount keeps no presets and runs the built-in.

## Start-up

`StoredPreset::begin()` runs in `setup()` after the display is up and before
anything reads the active preset. It never waits for a network.

1. Not on a hosted bridge: the built-in. Stop.
2. A trial slot marked **started**: the last start did not last its trial.
   That preset is refused ("did not stay up for 30 s when tried"), and the
   trial is cleared.
3. A trial slot not yet started: mark it started and write the record
   **before** loading it, then load it. The robot is now running it on
   trial. If the mark cannot be written the preset is not tried at all; if
   the loader refuses the blob, it is refused with the loader's reason.
4. Otherwise the active slot, if there is one. If this start follows a
   crash (a panic or a watchdog, from `esp_reset_reason()`), the crash
   count goes up first, and at three the preset is refused and the robot
   runs the built-in.
5. A kept preset whose blob no longer loads (the store has gone bad) leaves
   the robot on the built-in with nothing refused, so that the next check
   fetches it again.

`StoredPreset::tick()` runs every loop. Once the loop has run for 30 s
(`kTrialMs`), a preset on trial is **kept**: its slot becomes the active
one, and whatever was refused is forgotten. The same moment clears the
crash count.

So the mark is what protects the robot. A preset that brings it down at any
point in its first 30 s, including while being loaded, is found marked at
the next start and never run again.

## A new preset arriving

`PresetSync` asks the bridge (`POST /api/device/preset/check`) each time the
robot connects, and whenever the bridge sends `device.preset_changed`. It
sends what the robot is running and anything it has refused. The asking and
any download happen on a task of their own, so the face does not stall; what
is done with the answer happens on the main loop.

| The bridge says | The robot |
|---|---|
| A different preset, or a newer version of the one running | Downloads the blob, checks it is the size and checksum the bridge described, and hands it to `StoredPreset::stage()`. |
| The preset it is running, at that version or older | Nothing. |
| A preset and version it has refused | Nothing: it is reported, not fetched. |
| The built-in (`null`) | Empties the store, forgets anything refused, and restarts if a stored preset was running. |
| 404, 409 (a layout the bridge cannot write, or a preset that no longer compiles) | Keeps what it is running. |
| No answer | Tries again in a minute, five times. |

`stage()` runs the loader's complete check over the blob without loading
it. A blob it accepts is written to the slot the robot is **not** running
from, read back and compared, and marked for trial; then the robot
restarts. A blob it refuses is remembered as refused and reported at once.

While a preset is on trial nothing is asked: the other slot holds the last
good preset until the trial ends, so there is nowhere to put another. A
request made meanwhile waits for it.

A refused preset stays refused until the bridge wants something else: a
newer version (saving the preset again makes one), another preset, or the
built-in. Choosing the built-in for the robot and then the preset again
makes it try the same version once more.

## The escape

For a preset that passed its trial and is still wrong:

- **Serial: `/preset-builtin`.** Empties the store, refuses the preset that
  was running (so it is not fetched straight back) and restarts on the
  built-in.
- **v4: the button on the back of the body**, between GPIO13 (test pad TP2)
  and ground, held for half a second while the robot powers on. The same,
  before anything is loaded: only the blob's header is read, to learn which
  preset to refuse. The button is not built yet; with nothing connected the
  pin's pull-up reads as "not held". v3 has no spare pin for one.
- **Choosing the built-in** for the robot on the bridge does it for a robot
  that can still connect.

## Serial commands

| Command | Does |
|---|---|
| `/preset` | Which preset is running, whether it is on trial, the record, anything refused, free memory. |
| `/preset-check` | Ask the bridge again now. |
| `/preset-builtin` | The escape, above. |
| `/cloud-stash`, `/cloud-unstash` | Copy the hosted-bridge settings (key included) aside, and put them back. Pointing a robot at another bridge with `/set-cloud` forgets its key; stash first and the robot can be returned to its own bridge without pairing again. |

To try a real robot against a test bridge: `node
bridge-server/scripts/dev-bridges.mjs --lan` (`bridge-dev-lan` in
`.claude/launch.json`) listens on the LAN; `/cloud-stash`, then `/set-cloud
http://<this machine>:8798`; the robot shows a pairing code, which
`POST /api/pair/claim` on the test bridge accepts; `/cloud-unstash` puts the
robot back.

## What is tested

`cd robot/sultana-bot-v4/host && make test` runs the preset test, built with
the address and undefined-behaviour sanitizers, which drives
`StoredPreset` through restarts over the in-memory store: staging, the
trial, a trial cut short, the slots taking turns, a first preset failing
with nothing to go back to, damaged blobs, a store that will not take a
write (at staging, and at the mark), a kept preset whose slot has gone bad,
the crash count, the built-in chosen, the escape at run time and at
start-up, and a robot that is not on a hosted bridge. The rule for what to
download (`StoredPreset::shouldFetch`) is checked there too.

The same test covers `PresetCheck` (every status and shape of answer, and
what counts as the blob that was described) and the core's side for the
desktop apps, with the presets in a real directory: a launch, an answer, a
download, a relaunch during a trial, a damaged blob, a record that is not
one, signing out.

`PresetStore.cpp` (LittleFS and NVS), `PresetSync` and `CloudHttp` run only
on a robot. They have run on both: v3 first, and v4 on 2026-12-14 (a
preset fetched, tried and kept; a later version taken; an interrupted trial
refused; back to the built-in from the bridge). v4's escape button is not
built, and has never been read.

## The desktop apps

A Mac or PC signed in to the hosted bridge is a device there like any
other, and can be given a preset. The apps run the firmware through
SultanaCore, so the rules above are theirs too; the core's "Stored presets"
functions (`host/core/sultana_core.h`) are the way in. What an app adds is
in `Presets.swift` and `Presets.cs` (`PresetSync`), and is small:

- **A connection of its own to the hosted bridge**, as itself, following no
  bus. `device.preset_changed` arrives on it. (The app's robot usually
  watches the app's own bridge, and the relay only goes up, so neither would
  hear it.)
- **The two HTTP requests.** The core writes the check's body
  (`sultana_core_presets_check_body`) and reads the answer
  (`sultana_core_presets_check_answer`), which says what to do next: fetch
  the blob, ask again, ask later, wait, or nothing.
  `sultana_core_presets_blob` takes the download.
- **Telling the engine where things stand** after it starts again on
  another preset. The core goes back to asleep and disconnected, as a robot
  does when it restarts; the app tells it whether its socket is open, and
  the firmware asks the bridge which sessions are live.

What differs from a robot:

| | Robot | Desktop app |
|---|---|---|
| Where presets are kept | LittleFS on a flash partition; the record in NVS | A folder: `a.blob`, `b.blob`, `state.txt`, each written to a temporary file and renamed into place. `~/Library/Application Support/Sultana/Presets` on a Mac, `%LOCALAPPDATA%\Sultana\Presets` on Windows. |
| Switching to a new preset | Restarts the robot | Starts the engine again, at once |
| A trial cut short | The robot restarted within 30 s | The app quit or died within 30 s, and is launched again |
| Three crashed starts | Refuses a kept preset | Not applied: an app has no reset reason to read |
| Not on a hosted bridge | The built-in; the store is left alone | Not signed in: the built-in. Signing out empties the store. |
| The way back by hand | `/preset-builtin`, or v4's button | Choose the built-in for it on the bridge, sign out, or delete the folder |

During a replay started with `SULTANA_REPLAY` the apps load no stored preset
and ask for none, so that the frame hash still equals `sultana-replay`'s.
`SULTANA_PRESET_DIR` keeps the presets in another folder, for a second copy
of an app run beside the installed one.

The Mac app has been run through all of it against the dev bridges. The
Windows app's code compiles, and has not been run.
