#pragma once

#include <Arduino.h>
#include <ArduinoJson.h>

#include "../hal/Settings.h"

/**
 * @file BridgeControl.h
 * @brief Parser for **non-semantic** bridge control frames.
 *
 * Where AgentEvents handles the agent lifecycle vocabulary, BridgeControl
 * handles "device-level" remote-control messages — the
 * face/text/debug display-mode toggle, motors, sound, and direct servo
 * overrides for testing. These are typically sent by an operator UI rather than a
 * running agent.
 *
 * Each handler is a single-slot callback. Composition is done at the
 * sketch level: the registered handler is responsible for actually
 * applying the change (e.g. calling Settings::setFaceModeEnabled,
 * Motion::holdPosition).
 */
namespace BridgeControl {

/// Mirrors AgentEvents::RenderMode but as a strongly-typed enum class.
enum class DisplayMode : uint8_t { Face = 0, Text, Debug };

/**
 * Fired on `config_change` frames. Recognises an explicit
 * `display_mode` string ("face"/"text"/"debug") at either the top
 * level or under `config.display_mode`, and falls back to the legacy
 * boolean `face_mode_enabled` (defaulting to true) when none is
 * present.
 */
using DisplayModeHandler = void (*)(DisplayMode mode);
using MotorsDisabledHandler = void (*)(bool motorsDisabled);

/**
 * Fired on `config_change` frames that carry `sound_volume` (0..100) or
 * `sound_muted` (boolean), at the top level or under `config`. A field the
 * frame lacks arrives as -1; @p muted is otherwise 0 or 1. A robot with no
 * speaker registers no handler.
 */
using SoundChangeHandler = void (*)(int volumePct, int muted);

/**
 * Fired on `set_servo_position` frames. `angle` is the offset from
 * centre in degrees, fractional; `duration_ms` defaults to 1000. Typically wired
 * to Motion::holdPosition().
 */
using ServoOverrideHandler = void (*)(float angle, uint32_t durationMs);

/// Register a display-mode handler. Single slot.
void onDisplayModeChange(DisplayModeHandler handler);
/// Register a motors-disabled handler. Single slot.
void onMotorsDisabledChange(MotorsDisabledHandler handler);
/// Register a servo-override handler. Single slot.
void onServoOverride(ServoOverrideHandler handler);
/// Register a speaker volume/mute handler. Single slot.
void onSoundChange(SoundChangeHandler handler);

/**
 * Inspect @p doc and route to the appropriate handler. Recognised
 * `type` values: `config_change`, `set_servo_position`.
 * Frames with other types or no registered handler are silently
 * ignored — AgentEvents::dispatch handles `agent_event` etc.
 */
void dispatch(JsonDocument& doc);

}  // namespace BridgeControl
