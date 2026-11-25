#pragma once

/**
 * @file SerialDebugging.h
 * @brief Slash-command Serial console for runtime debugging.
 *
 * Polls `Serial` for newline-terminated commands and dispatches the
 * recognised ones. Commands are prefixed with `/` so they're easy to
 * pick out of log noise:
 *
 *  - `/reboot`             — `ESP.restart()`.
 *  - `/provision`          — set the one-shot portal flag and reboot,
 *                            so the next boot enters the captive AP
 *                            even if no button is held.
 *  - `/clear-provisioning` — wipe the entire `bridge_cfg` NVS namespace
 *                            (all remembered networks + legacy keys).
 *  - `/set-provisioning-address <url>` — re-point the bridge endpoint
 *                            (host + port) of the most-recent network
 *                            and the legacy keys, leaving SSID/password/
 *                            token untouched, then reboot. Accepts a URL
 *                            like `http://192.168.1.150:8787` (scheme and
 *                            path optional). This only seeds the last
 *                            known good address: boot-time discovery
 *                            still sweeps the subnet if it doesn't
 *                            answer.
 *
 * Hardware checks, for bringing parts up one at a time:
 *
 *  - `/beep [hz] [ms]`, `/tune`, `/volume [0-100]` — speaker.
 *  - `/led [r g b]`       — LED ring: a colour for 3 s, or with no
 *                            arguments red, green, blue, white in turn.
 *                            Blocks while it shows, then prints how many
 *                            frames were sent and how many failed.
 *  - `/led-boot`          — replay the LED boot animation.
 *  - `/led-brightness [0-100]` — LED ring master brightness.
 *  - `/backlight <0-100>` — screen backlight.
 *  - `/touch`             — toggle printing of touch changes.
 *  - `/imu`               — print one accelerometer + gyro sample.
 *  - `/mic`               — run the microphone for 2 s, printing levels.
 *  - `/arm <deg>`         — hold the arm at an offset for 3 s.
 *  - `/home`              — re-home the arm stepper against its stop.
 *
 * Unknown commands log a warning and are otherwise ignored. Call
 * tick() from the main loop.
 */
namespace SerialDebugging {

/**
 * Log the boot banner and the list of commands to Serial.
 */
void displayStartMessage();

/**
 * Drain any pending bytes from `Serial`, accumulating into a
 * line buffer. When a `\n` arrives, the assembled line is trimmed and
 * dispatched (the command token is lowercased; any argument keeps its
 * original case). Non-blocking — safe to call every loop.
 */
void tick();

}  // namespace SerialDebugging
