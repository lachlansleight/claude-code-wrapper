#pragma once

#include <Arduino.h>

/**
 * @file Settings.h
 * @brief NVS-backed runtime settings: display mode, motors, sound.
 *
 * Holds this robot's own settings, persisted to NVS in the `settings_v3`
 * namespace. Colours are not among them: they belong to the face preset
 * (`face/FacePreset.h`). The store contains:
 *  - a single `face_mode` boolean (true = procedural face, false =
 *    minimal text mode);
 *  - a `motors_disabled` boolean (true = servo held centred);
 *  - the speaker's volume (0..100) and a mute flag;
 *  - a schema version key — on mismatch the entire namespace is reset
 *    to the compiled-in defaults.
 *
 * Mutations are immediately persisted to NVS and bump
 * settingsVersion(). Renderers that cache derived state poll this
 * counter to know when to invalidate. `BridgeControl` is the main
 * writer: the face/text toggle and the rest arrive over WS.
 */
namespace Settings {


/**
 * Open the NVS namespace, validate the schema version (resetting to
 * defaults on mismatch) and load the settings into RAM.
 * Must be called once in `setup()` before any Settings reader runs.
 */
void begin();

/// True if procedural face rendering is enabled; false = text mode.
bool faceModeEnabled();

/**
 * Toggle face / text mode. No-op if the value is unchanged. Otherwise
 * persists to NVS and bumps settingsVersion() so dependent caches
 * invalidate.
 */
void setFaceModeEnabled(bool enabled);

/// True if servo motion is disabled.
bool motorsDisabled();

/**
 * Toggle servo movement disable state. No-op if unchanged; otherwise persists
 * to NVS and bumps settingsVersion().
 */
void setMotorsDisabled(bool disabled);

/// Speaker volume, 0..100 (default 50).
uint8_t soundVolume();

/// Set the speaker volume. No-op if unchanged; otherwise persists to NVS.
/// Applying it to the speaker is the caller's job. Sound settings leave
/// settingsVersion() alone: nothing drawn depends on them.
void setSoundVolume(uint8_t pct);

/// True if the speaker is muted (the volume is kept).
bool soundMuted();

/// Mute or unmute. No-op if unchanged; otherwise persists.
void setSoundMuted(bool muted);

/**
 * Monotonic counter that increments on every face-mode or motors
 * change. Renderers compare against the last-seen value to know when to
 * rebuild what they cache.
 */
uint32_t settingsVersion();

}  // namespace Settings
