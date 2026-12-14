#include "PresetStore.h"

#include <Arduino.h>
#include <LittleFS.h>
#include <Preferences.h>
#include <esp_heap_caps.h>
#include <esp_partition.h>
#include <esp_system.h>

#include "../core/DebugLog.h"

namespace PresetStore {

namespace {

static constexpr const char* kMountPoint = "/presets";
static constexpr const char* kNamespace = "preset";
static constexpr const char* kKeyState = "state";
/// Changes whenever Record does; a record of another layout is ignored.
static constexpr uint8_t kRecordLayout = 1;

/// State as it is stored: fixed layout, no padding the compiler chooses.
struct __attribute__((packed)) Record {
  uint8_t layout;
  uint8_t active;
  uint8_t trial;
  uint8_t trialStarted;
  uint8_t crashes;
  uint32_t refusedVersion;
  char refusedId[kIdBytes];
  char refusedReason[kReasonBytes];
};

bool sTried = false;
bool sReady = false;

const char* fileOf(Slot slot) {
  switch (slot) {
    case kSlotA: return "/a.blob";
    case kSlotB: return "/b.blob";
    default: return nullptr;
  }
}

bool isSlot(uint8_t value) { return value == kNone || value == kSlotA || value == kSlotB; }

/**
 * The data partition nothing else uses: `spiffs` in v3's partition scheme,
 * `ffat` in v4's. LittleFS is mounted on it by label, whatever its subtype
 * says; it is the one filesystem here that a power cut cannot corrupt.
 */
const esp_partition_t* sparePartition() {
  static const esp_partition_subtype_t kKinds[] = {
      ESP_PARTITION_SUBTYPE_DATA_SPIFFS, ESP_PARTITION_SUBTYPE_DATA_LITTLEFS, ESP_PARTITION_SUBTYPE_DATA_FAT};
  for (const esp_partition_subtype_t kind : kKinds) {
    if (const esp_partition_t* p = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, kind, nullptr)) return p;
  }
  return nullptr;
}

}  // namespace

bool begin() {
  if (sTried) return sReady;
  sTried = true;
  if (!psramFound()) {
    LOG_WARN("presets: no PSRAM to unpack one into; this robot runs the built-in face");
    return false;
  }
  const esp_partition_t* part = sparePartition();
  if (!part) {
    LOG_WARN("presets: the partition scheme has no spare data partition; this robot runs the built-in face");
    return false;
  }
  // The first mount on a blank or foreign partition formats it.
  if (!LittleFS.begin(true, kMountPoint, 4, part->label)) {
    LOG_WARN("presets: could not mount a filesystem on \"%s\"; this robot runs the built-in face", part->label);
    return false;
  }
  sReady = true;
  LOG_INFO("presets: store on \"%s\" (%u KB, %u KB used)", part->label, (unsigned)(LittleFS.totalBytes() / 1024),
           (unsigned)(LittleFS.usedBytes() / 1024));
  return true;
}

void loadState(State& out) {
  out = State();
  Preferences p;
  p.begin(kNamespace, false);
  Record r;
  const bool have = p.getBytesLength(kKeyState) == sizeof(r) && p.getBytes(kKeyState, &r, sizeof(r)) == sizeof(r);
  p.end();
  if (!have || r.layout != kRecordLayout || !isSlot(r.active) || !isSlot(r.trial)) return;
  out.active = (Slot)r.active;
  out.trial = (Slot)r.trial;
  out.trialStarted = r.trialStarted != 0;
  out.crashes = r.crashes;
  out.refusedVersion = r.refusedVersion;
  memcpy(out.refusedId, r.refusedId, kIdBytes);
  memcpy(out.refusedReason, r.refusedReason, kReasonBytes);
  out.refusedId[kIdBytes - 1] = '\0';
  out.refusedReason[kReasonBytes - 1] = '\0';
}

bool saveState(const State& state) {
  Record r;
  memset(&r, 0, sizeof(r));
  r.layout = kRecordLayout;
  r.active = state.active;
  r.trial = state.trial;
  r.trialStarted = state.trialStarted ? 1 : 0;
  r.crashes = state.crashes;
  r.refusedVersion = state.refusedVersion;
  strlcpy(r.refusedId, state.refusedId, kIdBytes);
  strlcpy(r.refusedReason, state.refusedReason, kReasonBytes);
  Preferences p;
  p.begin(kNamespace, false);
  const bool ok = p.putBytes(kKeyState, &r, sizeof(r)) == sizeof(r);
  p.end();
  if (!ok) LOG_ERR("presets: could not write the record");
  return ok;
}

uint8_t* read(Slot slot, size_t maxBytes, size_t* len) {
  const char* path = fileOf(slot);
  if (!sReady || !path || !LittleFS.exists(path)) return nullptr;
  File f = LittleFS.open(path, "r");
  if (!f) return nullptr;
  const size_t size = f.size();
  uint8_t* blob = (size > 0 && size <= maxBytes) ? alloc(size) : nullptr;
  const bool ok = blob && f.read(blob, size) == size;
  f.close();
  if (!ok) {
    release(blob);
    return nullptr;
  }
  if (len) *len = size;
  return blob;
}

bool write(Slot slot, const uint8_t* data, size_t len) {
  const char* path = fileOf(slot);
  if (!sReady || !path || !data || len == 0) return false;
  File f = LittleFS.open(path, "w");
  if (!f) return false;
  const bool wrote = f.write(data, len) == len;
  f.close();
  if (!wrote) {
    LittleFS.remove(path);
    return false;
  }
  size_t back = 0;
  uint8_t* check = read(slot, len, &back);
  const bool same = check && back == len && memcmp(check, data, len) == 0;
  release(check);
  if (!same) LittleFS.remove(path);
  return same;
}

void erase(Slot slot) {
  const char* path = fileOf(slot);
  if (sReady && path && LittleFS.exists(path)) LittleFS.remove(path);
}

uint8_t* alloc(size_t bytes) {
  return (uint8_t*)heap_caps_malloc(bytes ? bytes : 1, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
}

void release(uint8_t* blob) { free(blob); }

bool startedAfterCrash() {
  switch (esp_reset_reason()) {
    case ESP_RST_PANIC:
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT:
      return true;
    default:
      return false;
  }
}

}  // namespace PresetStore
