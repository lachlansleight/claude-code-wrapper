#pragma once

#include "../hal/CloudConfig.h"

/**
 * @file PresetSync.h
 * @brief Asking the hosted bridge which face preset to run, and fetching it.
 *
 * A robot is never sent a preset. It asks (`POST /api/device/preset/check`),
 * saying what it runs now and anything it has refused, and the bridge
 * answers with the preset it was given or "the built-in". If that is a
 * different preset, or a newer version of the same one, the robot downloads
 * it compiled (`GET /api/device/preset/blob`), hands it to
 * `StoredPreset::stage()`, and restarts onto it. `StoredPreset` decides
 * whether it stays.
 *
 * It asks when it connects, and again whenever the bridge sends
 * `device.preset_changed` (CloudLink calls request() for both). The asking
 * and the download run on a task of their own, so the face never waits for
 * them; what is done with the answer happens on the main loop, in tick().
 *
 * While a preset is on trial nothing is asked: the spare slot holds the
 * last good preset until the trial ends, so there is nowhere to put another.
 * A request made meanwhile waits for it.
 */
namespace PresetSync {

/// @p cfg is the hosted bridge in use, or nullptr for a bridge on this
/// network, where none of this happens. It must outlive the robot's run.
void begin(const CloudConfig::Config* cfg);

/// Ask, as soon as nothing stops it. Safe to call at any time, any number of times.
void request();

/// Start what was requested and act on what has come back. Call every loop.
void tick();

}  // namespace PresetSync
