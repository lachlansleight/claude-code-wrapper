#include "PresetSync.h"

#include <Arduino.h>
#include <ArduinoJson.h>
#include <atomic>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>

#include "../app/PresetCheck.h"
#include "../app/StoredPreset.h"
#include "../core/DebugLog.h"
#include "../face/PresetBlob.h"
#include "../hal/PresetStore.h"
#include "CloudHttp.h"

namespace PresetSync {

namespace {

// Enough stack for a TLS handshake, on the core the Arduino loop is not on.
static constexpr uint32_t kTaskStack = 12288;
static constexpr BaseType_t kTaskCore = 0;
/// No two checks closer together than this, whatever asks for them.
static constexpr uint32_t kMinGapMs = 3000;
/// After a check that got no answer: when to try again, and how often.
static constexpr uint32_t kRetryMs = 60000;
static constexpr uint8_t kMaxRetries = 5;

/// What one run of the task found.
enum class Outcome : uint8_t {
  NoAnswer,   ///< The bridge could not be asked, or what it sent made no sense. Try again later.
  NotOffered, ///< The bridge keeps no presets, or cannot give this robot one it can read. Keep what is running.
  Builtin,    ///< The robot should run the built-in.
  UpToDate,   ///< It should run a preset, and nothing needs fetching.
  Fetched,    ///< A blob to try, in `blob`.
};

/// One check: what the main loop tells the task, and what the task tells it back.
struct Job {
  // In.
  FaceConfig::PresetInfo running;
  bool hasRefused;
  StoredPreset::Refused refused;
  // Out.
  Outcome outcome;
  int status;
  char id[FaceConfig::kPresetIdMax + 1];
  uint32_t version;
  uint8_t* blob;
  size_t length;
};

enum Phase : uint8_t { kIdle, kRunning, kDone };

const CloudConfig::Config* sCfg = nullptr;
Job sJob;
std::atomic<uint8_t> sPhase{kIdle};
bool sWanted = false;
bool sStarted = false;
uint32_t sLastStartMs = 0;
uint8_t sRetries = 0;
bool sRetryDue = false;
uint32_t sRetryAtMs = 0;

// Runs on the task. Touches only `job` and the network.
void check(Job& job) {
  job.outcome = Outcome::NoAnswer;
  job.blob = nullptr;
  job.length = 0;
  job.id[0] = '\0';
  job.version = 0;
  const StoredPreset::Refused* refused = job.hasRefused ? &job.refused : nullptr;

  JsonDocument ask;
  PresetCheck::request(job.running, refused, ask);
  String body;
  serializeJson(ask, body);

  JsonDocument answer;
  job.status = CloudHttp::requestJson(*sCfg, "POST", PresetCheck::kCheckPath, body, sCfg->key, answer);
  PresetCheck::Wanted wanted;
  const PresetCheck::Answer what = PresetCheck::read(job.status, answer, job.running, refused, wanted);
  snprintf(job.id, sizeof(job.id), "%s", wanted.id);
  job.version = wanted.version;
  switch (what) {
    case PresetCheck::Answer::NoAnswer: return;
    case PresetCheck::Answer::NotOffered: job.outcome = Outcome::NotOffered; return;
    case PresetCheck::Answer::Builtin: job.outcome = Outcome::Builtin; return;
    case PresetCheck::Answer::UpToDate: job.outcome = Outcome::UpToDate; return;
    case PresetCheck::Answer::Fetch: break;
  }
  // A size this firmware would refuse anyway is not worth the download.
  if (!PresetCheck::sizeAllowed(wanted.size)) {
    job.outcome = Outcome::Fetched;  // with no blob: refused, below
    return;
  }

  uint8_t* blob = PresetStore::alloc(wanted.size);
  if (!blob) return;
  char path[64];
  PresetCheck::blobPath(path, sizeof(path));
  job.status = CloudHttp::getBytes(*sCfg, path, sCfg->key, blob, wanted.size);
  // The blob must be the one the check described. If the preset was saved
  // again in between, it is not: ask afresh.
  if (job.status != 200 || !PresetCheck::isBlob(blob, wanted.size, wanted)) {
    PresetStore::release(blob);
    return;
  }
  job.blob = blob;
  job.length = wanted.size;
  job.outcome = Outcome::Fetched;
}

void taskMain(void*) {
  check(sJob);
  sPhase = kDone;
  vTaskDelete(nullptr);
}

void restart(const char* why) {
  LOG_INFO("presets: restarting %s", why);
  delay(200);
  ESP.restart();
}

void start() {
  sWanted = false;
  sRetryDue = false;
  sStarted = true;
  sLastStartMs = millis();
  sJob.running = FaceConfig::activeInfo();
  sJob.hasRefused = StoredPreset::refused(sJob.refused);
  if (!sJob.hasRefused) memset(&sJob.refused, 0, sizeof(sJob.refused));
  sPhase = kRunning;
  if (xTaskCreatePinnedToCore(taskMain, "preset", kTaskStack, nullptr, 1, nullptr, kTaskCore) != pdPASS) {
    LOG_ERR("presets: could not start the task that asks the bridge");
    sPhase = kIdle;
  }
}

void retryLater() {
  if (sRetries >= kMaxRetries) return;
  ++sRetries;
  sRetryDue = true;
  sRetryAtMs = millis() + kRetryMs;
}

// On the main loop, with the task gone.
void finish() {
  Job& job = sJob;
  sPhase = kIdle;
  switch (job.outcome) {
    case Outcome::NoAnswer:
      LOG_WARN("presets: could not ask the bridge which to run (status %d)", job.status);
      retryLater();
      return;
    case Outcome::NotOffered:
      LOG_INFO("presets: the bridge has none for this robot (status %d); keeping %s", job.status, job.running.id);
      break;
    case Outcome::Builtin:
      // Nothing is wanted of this robot, so nothing it refused matters now.
      if (StoredPreset::useBuiltin()) restart("onto the built-in face, as the bridge says");
      LOG_INFO("presets: the built-in face is what the bridge wants");
      break;
    case Outcome::UpToDate:
      if (job.hasRefused && strcmp(job.refused.id, job.id) == 0 && job.refused.version == job.version) {
        LOG_INFO("presets: the bridge wants %s version %lu, which this robot refused (%s)", job.id,
                 (unsigned long)job.version, job.refused.reason);
      } else {
        LOG_INFO("presets: %s version %lu is what the bridge wants", job.id, (unsigned long)job.version);
      }
      break;
    case Outcome::Fetched: {
      const char* why = "it is not a size this firmware can hold";
      StoredPreset::Staged result = StoredPreset::Staged::Refused;
      if (job.blob) result = StoredPreset::stage(job.blob, job.length, &why);
      PresetStore::release(job.blob);
      job.blob = nullptr;
      if (result == StoredPreset::Staged::Ok) {
        LOG_INFO("presets: fetched %s version %lu (%u bytes)", job.id, (unsigned long)job.version, (unsigned)job.length);
        restart("to try it");
      } else if (result == StoredPreset::Staged::Refused) {
        // Remembered, so it is not fetched again, and reported at once.
        StoredPreset::refuse(job.id, job.version, why);
        sWanted = true;
      } else {
        LOG_WARN("presets: %s version %lu was fetched but not kept: %s", job.id, (unsigned long)job.version, why);
      }
      break;
    }
  }
  sRetries = 0;
}

}  // namespace

void begin(const CloudConfig::Config* cfg) {
  sCfg = (cfg && StoredPreset::inUse()) ? cfg : nullptr;
}

void request() {
  if (sCfg) sWanted = true;
}

void tick() {
  if (!sCfg) return;
  if (sPhase == kDone) finish();
  if (sPhase != kIdle) return;
  if (sRetryDue && (int32_t)(millis() - sRetryAtMs) >= 0) {
    sRetryDue = false;
    sWanted = true;
  }
  if (!sWanted || StoredPreset::onTrial()) return;
  if (sStarted && millis() - sLastStartMs < kMinGapMs) return;
  start();
}

}  // namespace PresetSync
