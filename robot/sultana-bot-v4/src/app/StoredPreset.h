#pragma once

#include <stddef.h>
#include <stdint.h>

#include "../face/PresetBlob.h"

/**
 * @file StoredPreset.h
 * @brief Which face preset a robot runs: one it downloaded and kept, or the
 * built-in. This is the part that must never leave a robot unable to start.
 *
 * The rules (docs/firmware/STORED_PRESETS.md has them with the reasons):
 *
 *  - A downloaded preset is checked by the loader, written to the slot the
 *    robot is *not* running from, and marked **on trial**. The robot
 *    restarts onto it.
 *  - A start that finds a preset on trial marks it "started" before loading
 *    it. Once the main loop has run for kTrialMs with it, it is **kept**:
 *    it becomes the active slot.
 *  - A start that finds a trial already marked "started" knows the last
 *    start did not last: that preset is **refused**. The robot runs what it
 *    ran before, and remembers the refused preset's ID and version so that
 *    it is reported and not fetched again.
 *  - A kept preset is also refused if the robot crashes on kMaxCrashes
 *    starts in a row, each before the loop has run kTrialMs.
 *  - Setting a preset aside by hand (serial, or v4's button) refuses it the
 *    same way and returns to the built-in.
 *
 * Everything here runs on the main loop. Nothing here talks to a bridge:
 * `bridge/PresetSync` asks which preset to run and hands blobs to stage().
 * The storage is `hal/PresetStore`, which has a host version, so the preset
 * test in `host/` can restart a "robot" as often as it likes.
 */
namespace StoredPreset {

/// How long the main loop must run on a new preset before it is kept.
inline constexpr uint32_t kTrialMs = 30000;
/// Crashed starts in a row that send a kept preset back.
inline constexpr uint8_t kMaxCrashes = 3;

/**
 * Decide what to run and load it. Call once at start-up, before anything
 * reads the active preset.
 *
 * @param use            False for a robot that is not on a hosted bridge:
 *                       it runs the built-in and its store is left alone.
 * @param setAsideReason Not null to set aside whatever is stored before
 *                       loading anything (the escape), with this reason.
 */
void begin(bool use, const char* setAsideReason = nullptr);

/// Call every loop. Keeps a preset on trial once it has lasted kTrialMs.
void tick(uint32_t nowMs);

/// Whether this robot keeps presets at all (see begin(), and PresetStore::begin()).
bool inUse();

/// Whether the running preset is still on trial.
bool onTrial();

enum class Staged : uint8_t {
  Ok,           ///< Stored and marked for trial: restart to run it.
  Refused,      ///< Not a preset this firmware can run. Nothing has changed.
  StoreFailed,  ///< It is a preset, but it could not be kept. Nothing has changed.
  Busy,         ///< A trial is under way; the spare slot holds the last good preset until it ends.
  Unavailable,  ///< This robot does not keep presets.
};

/**
 * Check a downloaded blob completely and, if this firmware can run it, keep
 * it in the spare slot to be tried at the next start. On anything but Ok,
 * *why says what was wrong (a constant string).
 */
Staged stage(const uint8_t* data, size_t len, const char** why);

/**
 * Go back to the built-in: forget the stored presets and anything refused.
 * Returns whether a stored preset is running now, in which case the caller
 * restarts the robot.
 */
bool useBuiltin();

/**
 * The escape: as useBuiltin(), but the preset that was running (or was
 * about to) is remembered as refused, so it is not fetched straight back.
 * Returns whether a stored preset is running now.
 */
bool setAside(const char* reason);

/// Remember a preset as one this robot will not fetch again, and why.
void refuse(const char* id, uint32_t version, const char* reason);

/// A refused preset, as it is reported to the bridge.
struct Refused {
  char id[FaceConfig::kPresetIdMax + 1];
  uint32_t version;
  char reason[64];
};

/// The preset this robot has refused, if it remembers one.
bool refused(Refused& out);

/// Forget it: the bridge no longer wants that preset run.
void forgetRefused();

/**
 * Whether a robot running @p running, which has refused @p refusedId at
 * @p refusedVersion (empty for nothing), should download preset @p id at
 * @p version: it is a different preset, or a newer version of the same one,
 * and it is not the one refused. Touches no state, so any task may call it.
 */
bool shouldFetch(const FaceConfig::PresetInfo& running, const char* refusedId, uint32_t refusedVersion,
                 const char* id, uint32_t version);

}  // namespace StoredPreset
