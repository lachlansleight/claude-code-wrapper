#include "Settings.h"

#include <Preferences.h>

#include "../core/DebugLog.h"

namespace Settings {

namespace {

static constexpr const char* kNamespace = "settings_v3";
static constexpr const char* kKeySchema = "schema";
static constexpr const char* kKeyFaceMode = "face_mode";
static constexpr const char* kKeyMotorsDisabled = "motors_dis";
static constexpr uint16_t kSettingsSchemaVersion = 2;

bool g_faceModeEnabled = true;
bool g_motorsDisabled = false;
uint32_t g_settingsVersion = 1;

// An earlier build kept a palette here: one entry per colour, "c0" to "c19".
// Colours are the face preset's now, so what such a build left is dropped.
static constexpr uint8_t kLegacyColourKeys = 20;

void removeLegacyColours(Preferences& p) {
  for (uint8_t i = 0; i < kLegacyColourKeys; ++i) {
    char key[8];
    snprintf(key, sizeof(key), "c%u", (unsigned)i);
    if (p.isKey(key)) p.remove(key);
  }
}

void resetToDefaults(Preferences& p) {
  p.clear();
  p.putUShort(kKeySchema, kSettingsSchemaVersion);
  p.putBool(kKeyFaceMode, true);
  p.putBool(kKeyMotorsDisabled, false);
}

}  // namespace

void begin() {
  Preferences p;
  p.begin(kNamespace, false);
  const uint16_t schema = p.getUShort(kKeySchema, 0);
  if (schema != kSettingsSchemaVersion) {
    LOG_WARN("settings schema mismatch (%u -> %u), resetting defaults",
             (unsigned)schema, (unsigned)kSettingsSchemaVersion);
    resetToDefaults(p);
  }

  g_faceModeEnabled = p.getBool(kKeyFaceMode, true);
  g_motorsDisabled = p.getBool(kKeyMotorsDisabled, false);
  removeLegacyColours(p);
  p.end();
}

bool faceModeEnabled() { return g_faceModeEnabled; }

void setFaceModeEnabled(bool enabled) {
  if (g_faceModeEnabled == enabled) return;
  g_faceModeEnabled = enabled;
  ++g_settingsVersion;

  Preferences p;
  p.begin(kNamespace, false);
  p.putBool(kKeyFaceMode, enabled);
  p.end();
}

bool motorsDisabled() { return g_motorsDisabled; }

void setMotorsDisabled(bool disabled) {
  if (g_motorsDisabled == disabled) return;
  g_motorsDisabled = disabled;
  ++g_settingsVersion;

  Preferences p;
  p.begin(kNamespace, false);
  p.putBool(kKeyMotorsDisabled, disabled);
  p.end();
}

uint32_t settingsVersion() { return g_settingsVersion; }

}  // namespace Settings
