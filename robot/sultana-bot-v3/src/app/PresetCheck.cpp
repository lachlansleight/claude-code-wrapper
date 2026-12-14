#include "PresetCheck.h"

#include <stdio.h>
#include <string.h>

namespace PresetCheck {

namespace {

constexpr size_t kHeaderBytes = 48;

uint32_t readU32(const uint8_t* p) {
  return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}

}  // namespace

void blobPath(char* out, size_t cap) {
  snprintf(out, cap, "/api/device/preset/blob?format=%u", (unsigned)FaceConfig::kBlobFormat);
}

void request(const FaceConfig::PresetInfo& running, const StoredPreset::Refused* refused, JsonDocument& out) {
  out.clear();
  out["format"] = FaceConfig::kBlobFormat;
  out["running"]["id"] = running.id;
  out["running"]["version"] = running.version;
  if (refused && refused->id[0]) {
    out["failed"]["id"] = refused->id;
    out["failed"]["version"] = refused->version;
    out["failed"]["reason"] = refused->reason;
  }
}

Answer read(int status, JsonDocument& answer, const FaceConfig::PresetInfo& running,
            const StoredPreset::Refused* refused, Wanted& wanted) {
  memset(&wanted, 0, sizeof(wanted));
  // No presets on this bridge (404); a preset this build cannot be given
  // (409); or a key that no longer works, which the connection will find
  // out for itself (401, 403).
  if (status == 404 || status == 409 || status == 401 || status == 403) return Answer::NotOffered;
  if (status != 200 || answer["preset"].isUnbound()) return Answer::NoAnswer;
  if (answer["preset"].isNull()) return Answer::Builtin;

  const char* id = answer["preset"]["id"] | "";
  if (!*id || strlen(id) > FaceConfig::kPresetIdMax) return Answer::NoAnswer;
  snprintf(wanted.id, sizeof(wanted.id), "%s", id);
  wanted.version = answer["preset"]["version"] | 0u;
  wanted.size = answer["preset"]["size"] | 0u;
  wanted.crc32 = answer["preset"]["crc32"] | 0u;

  const bool has = refused && refused->id[0];
  return StoredPreset::shouldFetch(running, has ? refused->id : "", has ? refused->version : 0, wanted.id,
                                   wanted.version)
             ? Answer::Fetch
             : Answer::UpToDate;
}

bool sizeAllowed(uint32_t size) { return size >= kHeaderBytes && size <= FaceConfig::kBlobMaxBytes; }

bool isBlob(const uint8_t* data, size_t len, const Wanted& wanted) {
  return data && len >= kHeaderBytes && len == wanted.size && readU32(data + 8) == wanted.size &&
         readU32(data + 12) == wanted.crc32;
}

}  // namespace PresetCheck
