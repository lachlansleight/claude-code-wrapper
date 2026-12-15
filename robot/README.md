# robot

Everything for the physical Sultana: its firmware and its body.

| Folder | What it is |
|---|---|
| [`sultana-bot-v4/`](sultana-bot-v4/README.md) | Firmware for the next body, on a Waveshare ESP32-S3-Touch-LCD-1.85 (360×360 display, gauge-stepper arm, LED ring, touch, speaker, mic, IMU). **The primary target**: flashed and starting (2026-12-14), its hardware not yet checked by eye; the Mac app compiles its core. |
| [`sultana-bot-v3/`](sultana-bot-v3/README.md) | Firmware for the robot built today (XIAO ESP32-S3, 240×240 GC9A01, servo arm). Runs today, on a bridge on its network or the hosted one. Kept for that robot until v4 works. |
| [`cad/`](cad/README.md) | Parametric build123d model of the v4 body: printed parts, fit and torque checks, an assembly viewer. |

Both firmwares share most of their code: `src/agents/`, `src/app/` and
`src/behaviour/` are identical (but for `app/VerbSound`, which only v4 has); `src/bridge/` differs only in the model name and settings reported; and
`src/face/` differs by scaling to 360 px and v4's LED-ring code. Behaviour fixes need making in both. Each has a `host/`
folder that builds the firmware for a desktop and runs replay tests
(`make test`).

The face data in both is the built-in face preset,
`src/face/BuiltinPreset.generated.h`, generated from
`bridge-server/presets/builtin.json`
([face presets](../docs/FACE_PRESETS.md)). How the firmware works is in
[`docs/firmware/`](../docs/firmware/README.md).
