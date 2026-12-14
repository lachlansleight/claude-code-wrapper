#include "BridgeControl.h"

#include "../core/DebugLog.h"

namespace BridgeControl {

namespace {
DisplayModeHandler sModeHandler = nullptr;
MotorsDisabledHandler sMotorsDisabledHandler = nullptr;
ServoOverrideHandler sServoHandler = nullptr;
SoundChangeHandler sSoundHandler = nullptr;
}

void onDisplayModeChange(DisplayModeHandler handler) { sModeHandler = handler; }
void onMotorsDisabledChange(MotorsDisabledHandler handler) { sMotorsDisabledHandler = handler; }
void onServoOverride(ServoOverrideHandler handler) { sServoHandler = handler; }
void onSoundChange(SoundChangeHandler handler) { sSoundHandler = handler; }

void dispatch(JsonDocument& doc) {
  const char* type = doc["type"] | "";

  if (strcmp(type, "config_change") == 0) {
    if (sMotorsDisabledHandler) {
      JsonVariantConst motorsVar = doc["motors_disabled"];
      if (motorsVar.isNull()) motorsVar = doc["config"]["motors_disabled"];
      if (!motorsVar.isNull() && motorsVar.is<bool>()) {
        sMotorsDisabledHandler(motorsVar.as<bool>());
      }
    }
    if (sSoundHandler) {
      JsonVariantConst volumeVar = doc["sound_volume"];
      if (volumeVar.isNull()) volumeVar = doc["config"]["sound_volume"];
      JsonVariantConst mutedVar = doc["sound_muted"];
      if (mutedVar.isNull()) mutedVar = doc["config"]["sound_muted"];
      int volumePct = -1;
      if (volumeVar.is<float>()) {
        const float v = volumeVar.as<float>();
        volumePct = v <= 0.0f ? 0 : (v >= 100.0f ? 100 : (int)(v + 0.5f));
      }
      const int muted = mutedVar.is<bool>() ? (mutedVar.as<bool>() ? 1 : 0) : -1;
      if (volumePct >= 0 || muted >= 0) sSoundHandler(volumePct, muted);
    }
    if (!sModeHandler) return;
    JsonVariantConst modeVar = doc["display_mode"];
    if (modeVar.isNull()) modeVar = doc["config"]["display_mode"];
    if (!modeVar.isNull()) {
      const char* mode = modeVar.as<const char*>();
      if (mode && !strcmp(mode, "text")) {
        sModeHandler(DisplayMode::Text);
        return;
      }
      if (mode && !strcmp(mode, "debug")) {
        sModeHandler(DisplayMode::Debug);
        return;
      }
      if (mode && !strcmp(mode, "face")) {
        sModeHandler(DisplayMode::Face);
        return;
      }
    }
    JsonVariantConst faceModeVar = doc["face_mode_enabled"];
    if (faceModeVar.isNull()) faceModeVar = doc["config"]["face_mode_enabled"];
    if (!faceModeVar.isNull()) {
      const bool faceEnabled = faceModeVar.as<bool>();
      sModeHandler(faceEnabled ? DisplayMode::Face : DisplayMode::Text);
    }
    return;
  }

  if (strcmp(type, "set_servo_position") == 0) {
    if (!sServoHandler) return;
    const float angle = doc["angle"] | 0.0f;
    const uint32_t durationMs = (uint32_t)(doc["duration_ms"] | 1000);
    sServoHandler(angle, durationMs);
    return;
  }
}

}  // namespace BridgeControl
