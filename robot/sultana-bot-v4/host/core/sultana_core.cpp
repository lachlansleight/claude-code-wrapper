// SultanaCore implementation: wires the firmware modules together the way
// sultana-bot-v4.ino does, minus the hardware.

#include "sultana_core.h"

#include <Arduino.h>
#include <ArduinoJson.h>
#include <stdio.h>
#include <string.h>

#include <string>

#include "agents/AgentEvents.h"
#include "app/EventRouter.h"
#include "app/PresetCheck.h"
#include "app/SceneContextFill.h"
#include "app/StoredPreset.h"
#include "app/VerbSound.h"
#include "behaviour/EmotionSystem.h"
#include "behaviour/VerbSystem.h"
#include "bridge/BridgeClient.h"
#include "face/FrameController.h"
#include "face/FrameEffective.h"
#include "face/LedSpotlight.h"
#include "face/PresetBlob.h"
#include "face/SceneTypes.h"
#include "hal/Board.h"
#include "hal/Display.h"
#include "hal/LedRing.h"
#include "hal/Motion.h"
#include "hal/MotionBehaviors.h"
#include "hal/Settings.h"
#include "hal/Sound.h"
#include "core/DebugLog.h"
#include "PresetStore_host.h"
#include "host_internal.h"

// ---- Clock ----------------------------------------------------------------

uint32_t g_sultana_millis = 1;

namespace {

constexpr uint32_t kClockOffsetMs = 10000;

void setClock(uint32_t nowMs) {
  const uint32_t t = nowMs + kClockOffsetMs;  // wraps like the device's millis()
  g_sultana_millis = (t == 0) ? 1 : t;
}

// ---- RNG ------------------------------------------------------------------

uint32_t gRngState = 1;

// ---- Callbacks ------------------------------------------------------------

sultana_send_fn gSend = nullptr;
void* gSendUser = nullptr;
sultana_log_fn gLog = nullptr;
void* gLogUser = nullptr;
std::string gLogLine;

// ---- Presets --------------------------------------------------------------

// A new preset is not safe to run until everything that holds state from the
// old one has started again.
bool gRestartDue = false;
uint32_t gSeed = 1;
const char* gPresetError = "";
// The preset the bridge's last answer asked for: what a blob is checked against.
PresetCheck::Wanted gWanted = {};

// ---- Cached per-tick state --------------------------------------------------

Face::Expression gLastExpression = Face::kNoExpression;

void forceFaceMode() {
  if (AgentEvents::renderMode() != AgentEvents::RENDER_FACE) {
    AgentEvents::setRenderMode(AgentEvents::RENDER_FACE);
  }
}

size_t copyOut(const std::string& s, char* out, size_t cap) {
  if (!out || cap == 0) return 0;
  const size_t n = s.size() < cap - 1 ? s.size() : cap - 1;
  memcpy(out, s.data(), n);
  out[n] = '\0';
  return n;
}

// Start on whatever the store now says to run, as a robot's restart would.
void startOnStored(bool use) {
  StoredPreset::begin(use);
  gRestartDue = true;
}

void appendJsonString(std::string& out, const char* s) {
  out += '"';
  for (const char* p = s ? s : ""; *p; ++p) {
    const unsigned char c = (unsigned char)*p;
    if (c == '"' || c == '\\') {
      out += '\\';
      out += (char)c;
    } else if (c < 0x20) {
      char esc[8];
      snprintf(esc, sizeof(esc), "\\u%04x", c);
      out += esc;
    } else {
      out += (char)c;
    }
  }
  out += '"';
}

}  // namespace

uint32_t sultana_random_u32() {
  // xorshift32
  uint32_t x = gRngState;
  x ^= x << 13;
  x ^= x >> 17;
  x ^= x << 5;
  gRngState = x;
  return x;
}

void sultana_random_seed(uint32_t seed) { gRngState = seed ? seed : 1; }

void sultana_log_write(const char* text, size_t len) {
  for (size_t i = 0; i < len; ++i) {
    const char c = text[i];
    if (c != '\n') {
      gLogLine += c;
      continue;
    }
    if (gLog) {
      gLog(gLogLine.c_str(), gLogUser);
    } else {
      fprintf(stderr, "%s\n", gLogLine.c_str());
    }
    gLogLine.clear();
  }
}

namespace SultanaHost {
bool send(const char* json) {
  if (!gSend) return false;
  gSend(json, gSendUser);
  return true;
}
}  // namespace SultanaHost

// ---- C API ------------------------------------------------------------------

extern "C" {

void sultana_core_init(uint32_t now_ms, uint32_t rng_seed) {
  gSeed = rng_seed;
  gRestartDue = false;
  setClock(now_ms);
  SultanaHost::setConnected(false);
  sultana_random_seed(rng_seed);

  // Same order as sultana-bot-v4.ino setup().
  Settings::begin();
  Display::begin();
  LedRing::begin();
  Sound::begin();
  VerbSound::begin();
  Motion::begin();
  MotionBehaviors::begin();
  Face::begin();
  Face::ledRingBlendReset();

  EventRouter::begin();
  Bridge::onMessage(&EventRouter::onBridgeMessage);
  Bridge::onConnection(&EventRouter::onBridgeConnection);
  forceFaceMode();
  gLastExpression = FaceConfig::restingExpression();
}

void sultana_core_set_send_callback(sultana_send_fn fn, void* user) {
  gSend = fn;
  gSendUser = user;
}

void sultana_core_set_log_callback(sultana_log_fn fn, void* user) {
  gLog = fn;
  gLogUser = user;
}

void sultana_core_set_connected(bool connected, uint32_t now_ms) {
  if (gRestartDue) sultana_core_init(now_ms, gSeed);
  setClock(now_ms);
  SultanaHost::setConnected(connected);
}

bool sultana_core_inject(const char* json, size_t len, uint32_t now_ms) {
  if (!json) return false;
  if (gRestartDue) sultana_core_init(now_ms, gSeed);
  setClock(now_ms);
  JsonDocument doc;
  const DeserializationError err = deserializeJson(doc, json, len);
  if (err) {
    LOG_WARN("json parse failed: %s", err.c_str());
    return false;
  }
  SultanaHost::deliver(doc);
  forceFaceMode();
  return true;
}

bool sultana_core_tick(uint32_t now_ms) {
  if (gRestartDue) sultana_core_init(now_ms, gSeed);
  setClock(now_ms);
  const uint32_t before = SultanaHost::pushCount();

  // Same order as sultana-bot-v4.ino loop(), minus serial and WiFi.
  Bridge::tick();
  EventRouter::tick();
  Face::SceneContext ctx;
  SceneContextFill::fill(ctx);
  StoredPreset::tick(millis());
  Face::tickEffectiveParams(ctx, millis());
  VerbSound::tick(ctx);
  MotionBehaviors::tick(ctx);
  Motion::tick();
  Face::tick(ctx);
  {
    Face::ledRingBlendTick(ctx.effective_expression, millis(), ctx.verb_time_in_current_ms,
                           Face::smoothedEmotionParams());
    uint8_t r, g, b;
    Face::moodRingColor(r, g, b);
    Face::LedLight lights[Board::kLedRingCount];
    Face::ledRingBlendedLights(Board::kLedRingFrontTurns, Board::kLedRingClockwise, lights,
                               Board::kLedRingCount);
    for (uint8_t i = 0; i < Board::kLedRingCount; ++i) {
      LedRing::setPixel(i, r, g, b, lights[i].scale, lights[i].add);
    }
    LedRing::show();
  }

  gLastExpression = ctx.effective_expression;
  return SultanaHost::pushCount() != before;
}

const uint16_t* sultana_core_frame565(void) { return SultanaHost::pushedFrame(); }

uint32_t sultana_core_frame_count(void) { return SultanaHost::pushCount(); }

void sultana_core_frame_rgba(uint8_t* out) {
  if (!out) return;
  const uint16_t* src = SultanaHost::pushedFrame();
  for (int i = 0; i < SULTANA_SCREEN_WIDTH * SULTANA_SCREEN_HEIGHT; ++i) {
    const uint16_t p = src[i];
    const uint8_t r5 = (uint8_t)((p >> 11) & 0x1F);
    const uint8_t g6 = (uint8_t)((p >> 5) & 0x3F);
    const uint8_t b5 = (uint8_t)(p & 0x1F);
    out[i * 4 + 0] = (uint8_t)((r5 << 3) | (r5 >> 2));
    out[i * 4 + 1] = (uint8_t)((g6 << 2) | (g6 >> 4));
    out[i * 4 + 2] = (uint8_t)((b5 << 3) | (b5 >> 2));
    out[i * 4 + 3] = 255;
  }
}

float sultana_core_arm_offset_deg(void) { return Motion::currentOffsetDeg(); }

void sultana_core_led_ring_rgb(uint8_t* out) {
  if (!out) return;
  LedRing::color(out[0], out[1], out[2]);
}

static_assert(SULTANA_LED_RING_COUNT == Board::kLedRingCount, "LED count out of step with Board.h");

void sultana_core_led_ring_light(float* out) {
  if (!out) return;
  for (uint8_t i = 0; i < SULTANA_LED_RING_COUNT; ++i) {
    LedRing::light(i, out[i * 3], out[i * 3 + 1], out[i * 3 + 2]);
  }
}

void sultana_core_audio_enable(bool enabled, double sample_rate) {
  SultanaHost::setAudioOutput(enabled, (float)sample_rate);
}

void sultana_core_audio_render(float* out, size_t frames) {
  if (out) SultanaHost::renderAudio(out, frames);
}

bool sultana_core_load_preset(const uint8_t* bytes, size_t len) {
  gPresetError = "";
  if (!bytes || len == 0) {
    FaceConfig::unloadPreset();
    gRestartDue = true;
    return true;
  }
  const char* error = nullptr;
  if (!FaceConfig::loadPresetBlob(bytes, len, &error)) {
    gPresetError = error ? error : "the preset could not be loaded";
    return false;
  }
  gRestartDue = true;
  return true;
}

const char* sultana_core_preset_error(void) { return gPresetError; }

const char* sultana_core_preset_id(void) { return FaceConfig::activeInfo().id; }

uint32_t sultana_core_preset_version(void) { return FaceConfig::activeInfo().version; }

void sultana_core_presets_begin(const char* directory) {
  const bool use = directory && *directory;
  if (use) SultanaHost::presetStoreUseDirectory(directory);
  gWanted = {};
  startOnStored(use);
}

void sultana_core_presets_forget(void) {
  if (StoredPreset::inUse()) StoredPreset::useBuiltin();
  gWanted = {};
  startOnStored(false);
}

size_t sultana_core_presets_check_body(char* out, size_t cap) {
  StoredPreset::Refused refused;
  const bool has = StoredPreset::refused(refused);
  JsonDocument doc;
  PresetCheck::request(FaceConfig::activeInfo(), has ? &refused : nullptr, doc);
  std::string body;
  serializeJson(doc, body);
  return copyOut(body, out, cap);
}

int sultana_core_presets_check_answer(int http_status, const char* json, size_t len) {
  if (!StoredPreset::inUse()) return SULTANA_PRESETS_NOTHING;
  JsonDocument answer;
  if (!json || len == 0 || deserializeJson(answer, json, len)) answer.clear();
  StoredPreset::Refused refused;
  const bool has = StoredPreset::refused(refused);
  // A copy: choosing the built-in below replaces what this refers to.
  const FaceConfig::PresetInfo running = FaceConfig::activeInfo();
  switch (PresetCheck::read(http_status, answer, running, has ? &refused : nullptr, gWanted)) {
    case PresetCheck::Answer::NoAnswer:
      LOG_WARN("presets: could not ask the bridge which to run (status %d)", http_status);
      return SULTANA_PRESETS_ASK_LATER;
    case PresetCheck::Answer::NotOffered:
      LOG_INFO("presets: the bridge has none for this device (status %d); keeping %s", http_status, running.id);
      return SULTANA_PRESETS_NOTHING;
    case PresetCheck::Answer::Builtin:
      // Nothing is wanted of this device, so nothing it refused matters now.
      if (StoredPreset::useBuiltin()) {
        LOG_INFO("presets: back to the built-in face, as the bridge says");
        startOnStored(true);
        return SULTANA_PRESETS_RESTARTED;
      }
      return SULTANA_PRESETS_NOTHING;
    case PresetCheck::Answer::UpToDate:
      return SULTANA_PRESETS_NOTHING;
    case PresetCheck::Answer::Fetch:
      break;
  }
  if (!PresetCheck::sizeAllowed(gWanted.size)) {
    StoredPreset::refuse(gWanted.id, gWanted.version, "it is not a size this build can hold");
    return SULTANA_PRESETS_ASK_AGAIN;
  }
  return StoredPreset::onTrial() ? SULTANA_PRESETS_WAIT : SULTANA_PRESETS_FETCH;
}

size_t sultana_core_presets_blob_path(char* out, size_t cap) {
  char path[64];
  PresetCheck::blobPath(path, sizeof(path));
  return copyOut(path, out, cap);
}

int sultana_core_presets_blob(int http_status, const uint8_t* bytes, size_t len) {
  if (!StoredPreset::inUse() || !gWanted.id[0]) return SULTANA_PRESETS_NOTHING;
  // The blob must be the one the answer described. If the preset was saved
  // again in between, it is not: ask afresh.
  if (http_status != 200 || !PresetCheck::isBlob(bytes, len, gWanted)) {
    LOG_WARN("presets: the download of %s was not what the bridge described (status %d)", gWanted.id, http_status);
    return SULTANA_PRESETS_ASK_LATER;
  }
  const char* why = nullptr;
  switch (StoredPreset::stage(bytes, len, &why)) {
    case StoredPreset::Staged::Ok:
      LOG_INFO("presets: fetched %s version %lu (%u bytes)", gWanted.id, (unsigned long)gWanted.version, (unsigned)len);
      // A robot restarts here. A host starts its engine again instead, which
      // is the same thing to the store: the preset's trial begins.
      startOnStored(true);
      return SULTANA_PRESETS_RESTARTED;
    case StoredPreset::Staged::Refused:
      // Remembered, so it is not fetched again, and reported at once.
      StoredPreset::refuse(gWanted.id, gWanted.version, why);
      return SULTANA_PRESETS_ASK_AGAIN;
    case StoredPreset::Staged::Busy:
      return SULTANA_PRESETS_WAIT;
    default:
      LOG_WARN("presets: %s version %lu was fetched but not kept: %s", gWanted.id, (unsigned long)gWanted.version,
               why ? why : "");
      return SULTANA_PRESETS_NOTHING;
  }
}

bool sultana_core_presets_on_trial(void) { return StoredPreset::onTrial(); }

bool sultana_core_presets_refused(char* id_out, size_t id_cap, uint32_t* version_out, char* reason_out,
                                  size_t reason_cap) {
  StoredPreset::Refused refused;
  if (!StoredPreset::refused(refused)) return false;
  copyOut(refused.id, id_out, id_cap);
  if (version_out) *version_out = refused.version;
  copyOut(refused.reason, reason_out, reason_cap);
  return true;
}

size_t sultana_core_state_json(char* out, size_t cap) {
  if (!out || cap == 0) return 0;
  const AgentEvents::AgentState& st = AgentEvents::state();
  const EmotionSystem::Emotion e = EmotionSystem::raw();
  char num[64];

  std::string s = "{\"verb\":";
  appendJsonString(s, VerbSystem::verbName(VerbSystem::current()));
  s += ",\"effective_verb\":";
  appendJsonString(s, VerbSystem::verbName(VerbSystem::effective()));
  s += ",\"expression\":";
  appendJsonString(s, Face::expressionName(gLastExpression));
  snprintf(num, sizeof(num), ",\"valence\":%.3f,\"activation\":%.3f", e.valence, e.activation);
  s += num;
  s += ",\"latched_session\":";
  appendJsonString(s, st.latched_session);
  s += ",\"pending_permission\":";
  appendJsonString(s, st.pending_permission);
  snprintf(num, sizeof(num), ",\"read_tools\":%u,\"write_tools\":%u", (unsigned)st.read_tools_this_turn,
           (unsigned)st.write_tools_this_turn);
  s += num;
  s += ",\"connected\":";
  s += Bridge::isConnected() ? "true" : "false";
  snprintf(num, sizeof(num), ",\"arm_deg\":%.2f", (double)Motion::currentOffsetDeg());
  s += num;
  const FaceConfig::PresetInfo& preset = FaceConfig::activeInfo();
  s += ",\"preset\":";
  appendJsonString(s, preset.id);
  snprintf(num, sizeof(num), ",\"preset_version\":%u,\"millis\":%u}", (unsigned)preset.version,
           (unsigned)g_sultana_millis);
  s += num;

  return copyOut(s, out, cap);
}

}  // extern "C"
