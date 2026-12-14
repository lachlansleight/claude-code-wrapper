#pragma once

/**
 * @file PresetBlob.h
 * @brief Loading a face preset from its compiled form, a blob.
 *
 * A blob is a preset as bytes: what the bridge compiles a stored preset
 * into and a device downloads. The layout is in
 * `docs/firmware/PRESET_BLOB.md`; the bridge's writer of it is
 * `bridge-server/src/presets/blob.ts`.
 *
 * The loader is the only code that reads a blob, and it trusts nothing in
 * one. A blob is refused, with nothing changed, if it is truncated, fails
 * its checksum, holds more than the firmware has room for, has an index
 * that points outside the table it indexes, or carries a value the
 * firmware would divide by or could not draw. What it accepts, the rest of
 * the firmware can use without checking again.
 *
 * Loading unpacks the blob into tables of the firmware's own types
 * (`FacePreset.h`), in PSRAM where there is some, and makes them the active
 * preset. The blob's bytes are not needed afterwards.
 */

#include <stddef.h>
#include <stdint.h>

#include "FacePreset.h"

namespace FaceConfig {

/// The blob layout this firmware reads. A device tells the bridge this
/// number and is sent a blob laid out for it.
inline constexpr uint16_t kBlobFormat = 1;

/// No blob is larger than this; one that says it is, is refused unread.
inline constexpr size_t kBlobMaxBytes = 128 * 1024;

/// Longest preset ID, in characters.
inline constexpr uint8_t kPresetIdMax = 23;

/// Which preset this is, beyond its tables.
struct PresetInfo {
  char id[kPresetIdMax + 1];  ///< "builtin" for the built-in.
  uint32_t version;           ///< 0 for the built-in.
  bool builtin;
};

/**
 * Read a blob's header: which preset and version it holds. Checks the
 * header only, not the checksum or the contents, so this says what a
 * stored blob claims to be, not that it would load.
 */
bool readBlobHeader(const uint8_t* data, size_t len, PresetInfo* out, const char** error);

/**
 * What loadPresetBlob() would say, without loading: true if @p data is a
 * preset this firmware can run. On false, *error is why (a constant string).
 */
bool checkPresetBlob(const uint8_t* data, size_t len, const char** error);

/**
 * Check @p data and, if it is a preset this firmware can run, make it the
 * active preset in place of whichever was. On false nothing has changed and
 * *error is why.
 *
 * As with FaceConfig::setActive(), nothing is restarted: the caller starts
 * VerbSystem, EmotionSystem and the face again before the next loop.
 */
bool loadPresetBlob(const uint8_t* data, size_t len, const char** error);

/// Drop a loaded preset and go back to the built-in. The caller restarts
/// what holds state, as above.
void unloadPreset();

/// The active preset's ID and version.
const PresetInfo& activeInfo();

}  // namespace FaceConfig
