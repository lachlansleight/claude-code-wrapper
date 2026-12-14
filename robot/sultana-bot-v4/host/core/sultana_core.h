#ifndef SULTANA_CORE_H
#define SULTANA_CORE_H

/*
 * SultanaCore: the sultana-bot-v4 firmware's behaviour, face and motion code,
 * compiled for a desktop host and driven through this C API.
 *
 * The host owns the WebSocket to the bridge and the clock. It feeds the core
 * the same text frames the robot receives, calls sultana_core_tick() often
 * (every display refresh is fine; the face throttles itself to the robot's
 * 33 ms / 16 ms cadence), and reads back a 360x360 RGB565 frame and the
 * commanded arm angle.
 *
 * Threading: single instance, not thread-safe. Make every call from one
 * thread, except sultana_core_audio_render(), which is for an audio callback.
 *
 * Time: every now_ms is the host's monotonic clock in milliseconds, from any
 * epoch (0 at start is fine). It must never go backwards. The core adds a
 * fixed offset before handing it to the firmware as millis(), because the
 * firmware uses 0 to mean "unset" in several places. Like the device's
 * millis(), it wraps after ~49.7 days.
 */

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define SULTANA_SCREEN_WIDTH 360
#define SULTANA_SCREEN_HEIGHT 360
#define SULTANA_FRAME_RGBA_BYTES (SULTANA_SCREEN_WIDTH * SULTANA_SCREEN_HEIGHT * 4)
#define SULTANA_LED_RING_COUNT 8

/* Outbound WebSocket text (today only {"type":"request_sessions"}). */
typedef void (*sultana_send_fn)(const char* json, void* user);
/* One firmware log line (LOG_INFO etc.), without the trailing newline. */
typedef void (*sultana_log_fn)(const char* line, void* user);

/*
 * The device's setup() minus WiFi, provisioning and bridge discovery:
 * Settings, Display, Motion, MotionBehaviors, Face, EventRouter, and the
 * bridge callbacks. Starts disconnected, asleep. May be called again to
 * reset behaviour (the in-memory settings and some animation phases survive).
 * rng_seed seeds random() and esp_random(); 0 is treated as 1.
 */
void sultana_core_init(uint32_t now_ms, uint32_t rng_seed);

void sultana_core_set_send_callback(sultana_send_fn fn, void* user);
/* NULL restores the default (stderr). */
void sultana_core_set_log_callback(sultana_log_fn fn, void* user);

/* Socket opened / closed. Same moment the device sees WStype_CONNECTED or
 * WStype_DISCONNECTED. Repeated calls with the same value are ignored. */
void sultana_core_set_connected(bool connected, uint32_t now_ms);

/* One received WebSocket text frame. Returns false if it was not valid JSON
 * (the device drops those too). The core always stays in face render mode,
 * whatever config_change frames say. */
bool sultana_core_inject(const char* json, size_t len, uint32_t now_ms);

/* One iteration of the device's loop(). Returns true if the face pushed a new
 * frame (it may be pixel-identical to the previous one). */
bool sultana_core_tick(uint32_t now_ms);

/* The last pushed frame: 360x360 RGB565, row-major, native byte order.
 * Valid until the next sultana_core_tick(). */
const uint16_t* sultana_core_frame565(void);
/* Number of frames pushed since init. */
uint32_t sultana_core_frame_count(void);
/* The last pushed frame as RGBA8888 (alpha 255), channels expanded from
 * 5/6 bits the way a panel shows them. out must hold
 * SULTANA_FRAME_RGBA_BYTES. */
void sultana_core_frame_rgba(uint8_t* out);

/* Arm offset in degrees the firmware last commanded
 * (Motion::currentOffsetDeg): fractional, clamped to the safe range (+-45).
 * The physical gear mirrors it: one arm at +theta, the other at -theta. */
float sultana_core_arm_offset_deg(void);

/* Colour of the LED ring on the base as RGB888 (the same colour as the ring
 * drawn on the face), before the face data's led_* fields scale it and add
 * the spotlight. out must hold 3 bytes. */
void sultana_core_led_ring_rgb(uint8_t* out);

/* What each LED emits, as R, G, B in 0..1 linear light, after the led_*
 * fields (Face::ledRingLights) and before the master brightness. LED i is
 * i/8 of a turn from LED 0. out must hold SULTANA_LED_RING_COUNT * 3
 * floats. */
void sultana_core_led_ring_light(float* out);

/*
 * Sound. The firmware plays each verb's notes through a four-voice synth
 * (src/audio/Synth.h); the host turns its samples into sound. Output starts
 * off, and notes are dropped while it is: a host that wants sound enables it,
 * giving the rate its audio device runs at, and then pulls samples.
 */
void sultana_core_audio_enable(bool enabled, double sample_rate);

/* The next `frames` mono samples, each -1..1 (silence while output is off).
 * The one call that may be made from another thread, at the same time as any
 * other: it is meant for an audio device's render callback. */
void sultana_core_audio_render(float* out, size_t frames);

/*
 * Face presets. The core starts on the built-in preset. A compiled preset (a
 * blob, as the bridge serves it to a device) can take its place.
 *
 * sultana_core_load_preset() checks the blob and, if this build can run it,
 * makes it the active preset. NULL, or a length of 0, goes back to the
 * built-in. It returns false, and changes nothing, for a blob it will not
 * run; sultana_core_preset_error() then says why. The bytes are unpacked, not
 * kept: the caller may free them once it returns.
 *
 * The engine holds state from the preset it began on, so after a load the
 * core starts again from scratch, as sultana_core_init() does: at the next
 * call that takes a time, with the seed of the last init. Call
 * sultana_core_init() yourself first to choose the time and the seed.
 */
bool sultana_core_load_preset(const uint8_t* bytes, size_t len);
/* Why the last sultana_core_load_preset() returned false; "" if it did not. */
const char* sultana_core_preset_error(void);

/* The active preset: its ID ("builtin" for the built-in; valid until the
 * preset next changes) and its version (0 for the built-in). */
const char* sultana_core_preset_id(void);
uint32_t sultana_core_preset_version(void);

/*
 * Stored presets, for a host that is signed in to a hosted bridge.
 *
 * Such a host is given a preset as a robot is: it asks the bridge which to
 * run, downloads it, and keeps it, so that it is there at the next launch
 * with or without a network. The core holds the rules (the same code the
 * robots run: src/app/StoredPreset.cpp and PresetCheck.cpp), and the host
 * does the two HTTP requests. A new preset is on trial until the engine has
 * ticked for 30 s on it; a launch that finds a trial already begun (the last
 * run died first) refuses that preset and runs what was kept before it.
 *
 * The exchange, with the host's device key as a Bearer token:
 *
 *   1. POST /api/device/preset/check with sultana_core_presets_check_body().
 *   2. Give the status and the answer to sultana_core_presets_check_answer()
 *      and do what it returns.
 *   3. For SULTANA_PRESETS_FETCH: GET sultana_core_presets_blob_path(), and
 *      give the status and the bytes to sultana_core_presets_blob().
 *
 * Do it at launch, whenever the bridge sends {"type":"device.preset_changed"},
 * and when an earlier answer said to.
 *
 * Whenever a call here changes the active preset, the engine starts again
 * from scratch at the next call that takes a time, as after
 * sultana_core_load_preset(): asleep and disconnected. The host then tells
 * it again whether its socket is open (sultana_core_set_connected).
 */
enum {
  /* Nothing more to do. */
  SULTANA_PRESETS_NOTHING = 0,
  /* Download the blob (step 3). */
  SULTANA_PRESETS_FETCH = 1,
  /* The active preset changed, and the engine starts again. */
  SULTANA_PRESETS_RESTARTED = 2,
  /* Ask again now (step 1): there is a refusal to report. */
  SULTANA_PRESETS_ASK_AGAIN = 3,
  /* The bridge could not be asked, or sent a blob other than the one it
   * described. Ask again in a minute or so. */
  SULTANA_PRESETS_ASK_LATER = 4,
  /* A preset is on trial, so there is nowhere to put another yet. Ask again
   * once sultana_core_presets_on_trial() is false. */
  SULTANA_PRESETS_WAIT = 5
};

/*
 * Start keeping presets in `directory` (a UTF-8 path; made if missing), and
 * load whichever is kept there. NULL is a host that is not signed in: the
 * built-in, with whatever is stored left alone. Call it after
 * sultana_core_init() at launch, and again when the host signs in. The
 * engine starts again (see above).
 */
void sultana_core_presets_begin(const char* directory);

/* Signing out: forget everything stored and run the built-in. The engine
 * starts again. */
void sultana_core_presets_forget(void);

/* The check's request body, as JSON. Returns the length written (excluding
 * the terminator), truncated to cap - 1; 512 bytes is always enough. */
size_t sultana_core_presets_check_body(char* out, size_t cap);

/* The check's answer: the HTTP status (0 if there was none) and the body.
 * Returns one of SULTANA_PRESETS_*. */
int sultana_core_presets_check_answer(int http_status, const char* json, size_t len);

/* The path and query to GET for the blob. Returns the length written. */
size_t sultana_core_presets_blob_path(char* out, size_t cap);

/* The download's answer: the HTTP status (0 if there was none) and the
 * bytes. Returns one of SULTANA_PRESETS_*. The bytes are not kept. */
int sultana_core_presets_blob(int http_status, const uint8_t* bytes, size_t len);

/* Whether the active preset is still on trial. */
bool sultana_core_presets_on_trial(void);

/* The preset this host has refused and will not fetch again, if any: its ID
 * (id_out, at least 24 bytes), its version, and why (reason_out, at least 64
 * bytes). Any of the three may be NULL. Returns false if there is none. */
bool sultana_core_presets_refused(char* id_out, size_t id_cap, uint32_t* version_out, char* reason_out,
                                  size_t reason_cap);

/* Debug snapshot as a JSON object: verb, effective_verb, expression,
 * valence, activation, latched_session, pending_permission, read_tools,
 * write_tools, connected, arm_deg, preset (its ID; "builtin" for the
 * built-in), preset_version, millis. Returns the length written (excluding
 * the terminator), truncated to cap - 1. */
size_t sultana_core_state_json(char* out, size_t cap);

#ifdef __cplusplus
}
#endif

#endif /* SULTANA_CORE_H */
