#include "CloudLink.h"

#include <ArduinoJson.h>
#include <time.h>

#include "../agents/AgentEvents.h"
#include "../core/DebugLog.h"
#include "../face/PresetBlob.h"
#include "../hal/Display.h"
#include "../hal/Provisioning.h"
#include "../hal/Settings.h"
#include "CloudHttp.h"
#include "PresetSync.h"

namespace CloudLink {

namespace {

/// Any time after this (November 2023) means the clock has been set.
static constexpr time_t kPlausibleTime = 1700000000;
/// A setting has to hold still this long before it is reported.
static constexpr uint32_t kReportSettleMs = 300;

Bridge::MessageHandler sMessages = nullptr;
Bridge::ConnectionHandler sConnection = nullptr;
bool sCloud = false;
String sBus;

/// The settings last reported, to notice when one changes.
struct Reported {
  uint32_t version;
  int mode;
  bool motorsDisabled;
  uint8_t soundVolume;
  bool soundMuted;
};
Reported sReported{0, -1, false, 0, false};

Reported currentSettings() {
  return {Settings::settingsVersion(), (int)AgentEvents::renderMode(), Settings::motorsDisabled(),
          Settings::soundVolume(), Settings::soundMuted()};
}
bool sReportDue = false;
uint32_t sReportDueAt = 0;

const char* modeName(AgentEvents::RenderMode mode) {
  switch (mode) {
    case AgentEvents::RENDER_TEXT: return "text";
    case AgentEvents::RENDER_DEBUG: return "debug";
    case AgentEvents::RENDER_FACE:
    default: return "face";
  }
}

void sendState() {
  JsonDocument doc;
  doc["type"] = "device.state";
  doc["kind"] = "robot";
  doc["model"] = "sultana-bot-v4";
  doc["fw"] = kFirmwareVersion;
  doc["name"] = Provisioning::deviceName();
  if (sBus.length() > 0) doc["bus"] = sBus;
  else doc["bus"] = nullptr;
  doc["display_mode"] = modeName(AgentEvents::renderMode());
  doc["motors_disabled"] = Settings::motorsDisabled();
  doc["sound_volume"] = Settings::soundVolume();
  doc["sound_muted"] = Settings::soundMuted();
  const FaceConfig::PresetInfo& preset = FaceConfig::activeInfo();
  doc["preset"] = preset.id;
  doc["preset_version"] = preset.version;

  String json;
  serializeJson(doc, json);
  if (Bridge::sendRaw(json.c_str())) {
    sReported = currentSettings();
    sReportDue = false;
  }
}

void subscribe(const String& bus) {
  JsonDocument doc;
  doc["type"] = "subscribe";
  doc["bus"] = bus;
  doc["max_text"] = Bridge::kMaxText;
  String json;
  serializeJson(doc, json);
  Bridge::sendRaw(json.c_str());
}

void onMessage(JsonDocument& doc) {
  const char* type = doc["type"] | "";

  if (strcmp(type, "hello") == 0) {
    const char* bus = doc["bus"] | "";
    LOG_INFO("bridge: hello mode=%s bus=%s", (const char*)(doc["mode"] | "local"), *bus ? bus : "(none)");
    if (sCloud && sBus.length() > 0 && !*bus) {
      LOG_WARN("bridge: bus %s is not there any more; waiting to be given one", sBus.c_str());
    }
    sendState();
    // Every connection begins by asking which face preset to run.
    PresetSync::request();
    // Carries on to the handlers below, which use hello too.
  } else if (strcmp(type, "device.preset_changed") == 0) {
    // The preset this robot was given was saved, or it was given another.
    // The frame says nothing more, and need not be believed: ask.
    PresetSync::request();
    return;
  } else if (strcmp(type, "device.set_bus") == 0) {
    // The dashboard moving this robot. Remember it, then switch.
    const char* bus = doc["bus"] | "";
    if (sCloud && *bus) {
      sBus = bus;
      CloudConfig::setBus(sBus);
      subscribe(sBus);
    }
    return;
  } else if (strcmp(type, "subscribed") == 0) {
    const char* bus = doc["bus"] | "";
    LOG_INFO("bridge: following %s", *bus ? bus : "(no bus)");
    // What the old bus's agent was doing no longer applies: start clean,
    // exactly as after a reconnect.
    if (sConnection) {
      sConnection(false);
      sConnection(true);
    }
    sendState();
    return;
  }

  if (sMessages) sMessages(doc);
}

void onConnection(bool connected) {
  if (sConnection) sConnection(connected);
}

}  // namespace

bool syncClock(uint32_t timeoutMs) {
  if (time(nullptr) > kPlausibleTime) return true;
  configTime(0, 0, "pool.ntp.org", "time.google.com", "time.cloudflare.com");
  const uint32_t start = millis();
  while (millis() - start < timeoutMs) {
    if (time(nullptr) > kPlausibleTime) {
      LOG_INFO("cloud: clock set");
      return true;
    }
    delay(200);
  }
  LOG_WARN("cloud: clock not set after %lu ms; certificate checks will fail until it is",
           (unsigned long)timeoutMs);
  return false;
}

int checkKey(const CloudConfig::Config& cfg) {
  JsonDocument doc;
  const int status = CloudHttp::requestJson(cfg, "GET", "/api/me", String(), cfg.key, doc);
  if (status == 200) return 1;
  if (status == 401) return 0;
  LOG_WARN("cloud: couldn't check the key (status %d)", status);
  return -1;
}

void pair(CloudConfig::Config& cfg) {
  const String name = Provisioning::deviceName();
  for (;;) {
    JsonDocument started;
    JsonDocument ask;
    ask["kind"] = "robot";
    ask["model"] = "sultana-bot-v4";
    ask["name"] = name;
    String body;
    serializeJson(ask, body);
    const int status = CloudHttp::requestJson(cfg, "POST", "/api/pair/start", body, String(), started);
    const char* pairingId = started["pairing_id"] | "";
    const char* code = started["user_code"] | "";
    if (status != 200 || !*pairingId || !*code) {
      LOG_WARN("cloud: pairing not started (status %d); trying again", status);
      Display::drawCloudUnreachable(cfg.host.c_str());
      delay(5000);
      continue;
    }
    const String id = pairingId;
    const uint32_t intervalMs = (uint32_t)(started["interval"] | 3) * 1000;
    LOG_INFO("cloud: pairing code %s (enter it in the dashboard at %s)", code, cfg.host.c_str());
    Display::drawPairingCode(code, cfg.host.c_str());

    for (;;) {
      delay(intervalMs < 1000 ? 1000 : intervalMs);
      JsonDocument poll;
      JsonDocument answer;
      poll["pairing_id"] = id;
      String pollBody;
      serializeJson(poll, pollBody);
      const int polled = CloudHttp::requestJson(cfg, "POST", "/api/pair/poll", pollBody, String(), answer);
      if (polled == 202 || polled < 0) continue;  // not yet, or a network blip
      if (polled != 200) break;                   // the code ran out: get a new one
      const char* key = answer["key"] | "";
      const char* device = answer["device_id"] | "";
      if (!*key || !*device) break;
      cfg.key = key;
      cfg.device_id = device;
      cfg.bus = (const char*)(answer["bus"] | "");
      CloudConfig::setCredentials(cfg.device_id, cfg.key, cfg.bus);
      return;
    }
  }
}

void begin(const CloudConfig::Config* cfg, Bridge::MessageHandler messages,
           Bridge::ConnectionHandler connection) {
  sCloud = cfg != nullptr;
  sBus = cfg ? cfg->bus : String();
  sMessages = messages;
  sConnection = connection;
  PresetSync::begin(cfg);
  Bridge::onMessage(&onMessage);
  Bridge::onConnection(&onConnection);
}

void tick() {
  PresetSync::tick();
  if (!Bridge::isConnected()) return;
  const Reported now = currentSettings();
  if (now.version != sReported.version || now.mode != sReported.mode ||
      now.motorsDisabled != sReported.motorsDisabled || now.soundVolume != sReported.soundVolume ||
      now.soundMuted != sReported.soundMuted) {
    if (!sReportDue) {
      sReportDue = true;
      sReportDueAt = millis() + kReportSettleMs;
    }
  }
  if (sReportDue && (int32_t)(millis() - sReportDueAt) >= 0) sendState();
}

}  // namespace CloudLink
