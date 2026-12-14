#pragma once

#include <ArduinoJson.h>
#include <stddef.h>
#include <stdint.h>

#include "../face/PresetBlob.h"
#include "StoredPreset.h"

/**
 * @file PresetCheck.h
 * @brief A device asking a hosted bridge which face preset to run: what it
 * sends, and what the answer means.
 *
 * The exchange is one request (`POST /api/device/preset/check`) and, when
 * the answer calls for it, one download (`GET /api/device/preset/blob`).
 * This file is the rules of it and nothing else: it makes no request and
 * keeps no state, so any task may call it. The robots call it from
 * `bridge/PresetSync`, and the host core calls it for the desktop apps, which
 * is how the two are kept to the same rules.
 */
namespace PresetCheck {

/// The preset the bridge wants a device to run, as its answer describes it.
struct Wanted {
  char id[FaceConfig::kPresetIdMax + 1];
  uint32_t version;
  uint32_t size;   ///< Of its blob, in bytes.
  uint32_t crc32;  ///< The checksum in its blob's header.
};

enum class Answer : uint8_t {
  NoAnswer,    ///< The bridge could not be asked, or what it sent made no sense. Ask again later.
  NotOffered,  ///< It keeps no presets, or has none this device can read. Keep what is running.
  Builtin,     ///< Run the built-in.
  UpToDate,    ///< Run the preset in `wanted`, and nothing needs fetching: it is running, or was refused.
  Fetch,       ///< Download the blob of the preset in `wanted`.
};

/// The request's path, and the download's (which names the blob layout).
inline constexpr const char* kCheckPath = "/api/device/preset/check";
void blobPath(char* out, size_t cap);

/**
 * The request's body: the blob layout this build reads, the preset it is
 * running, and the one it has refused, if any (@p refused may be nullptr).
 */
void request(const FaceConfig::PresetInfo& running, const StoredPreset::Refused* refused, JsonDocument& out);

/**
 * What the answer means for a device running @p running that has refused
 * @p refused (or nullptr). @p status is the HTTP status, or anything below
 * 100 if there was no answer. @p wanted is filled in for UpToDate and Fetch.
 */
Answer read(int status, JsonDocument& answer, const FaceConfig::PresetInfo& running,
            const StoredPreset::Refused* refused, Wanted& wanted);

/// Whether a blob of the size the bridge gave could be one this build loads.
/// One that could not is refused without being downloaded.
bool sizeAllowed(uint32_t size);

/**
 * Whether a downloaded blob is the one the answer described: the length and
 * checksum its header claims. It is not the check that the blob is sound
 * (the loader's): it catches the preset having been saved again between the
 * answer and the download.
 */
bool isBlob(const uint8_t* data, size_t len, const Wanted& wanted);

}  // namespace PresetCheck
