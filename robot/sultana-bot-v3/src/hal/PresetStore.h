#pragma once

#include <stddef.h>
#include <stdint.h>

/**
 * @file PresetStore.h
 * @brief Where a robot keeps the face presets it has downloaded.
 *
 * Two things survive a restart:
 *
 *  - **Two slots**, each holding one preset blob (a file on the flash
 *    filesystem). There are two so that a newly downloaded preset never
 *    overwrites the one that is known to work.
 *  - **A small record** (in NVS) saying which slot to run, which is being
 *    tried, and which preset this robot has refused. It is written as one
 *    value, so a power cut leaves the old record or the new one, never a
 *    mixture.
 *
 * This file only stores. What the record means, and what to do at start-up,
 * is `app/StoredPreset`. On the robots the filesystem is LittleFS, mounted
 * on whichever spare data partition the board's partition scheme has; the
 * host build keeps everything in memory (`host/hal/PresetStore_host.cpp`).
 */
namespace PresetStore {

enum Slot : uint8_t { kNone = 0, kSlotA = 1, kSlotB = 2 };

/// The slot that is not @p s.
inline Slot other(Slot s) { return s == kSlotA ? kSlotB : kSlotA; }

/// Longest ID and reason kept for a refused preset, with their terminators.
inline constexpr size_t kIdBytes = 24;
inline constexpr size_t kReasonBytes = 64;

struct State {
  Slot active = kNone;        ///< The slot to run; kNone for the built-in.
  Slot trial = kNone;         ///< A slot holding a preset not yet proven, or kNone.
  bool trialStarted = false;  ///< The robot has started on the trial slot once.
  uint8_t crashes = 0;        ///< Starts in a row that crashed before the active preset had run its 30 s.
  char refusedId[kIdBytes] = {0};  ///< A preset not to fetch again; empty for none.
  uint32_t refusedVersion = 0;
  char refusedReason[kReasonBytes] = {0};
};

/**
 * Get the store ready. False if this robot cannot keep presets: no PSRAM to
 * unpack one into, no spare partition, or a filesystem that will not mount.
 * Safe to call again.
 */
bool begin();

/// The stored record; all defaults if there is none or it cannot be read.
void loadState(State& out);

/// Replace the stored record. False if it could not be written.
bool saveState(const State& state);

/**
 * A slot's blob, in memory from alloc() that the caller release()s, with
 * its length in @p len. nullptr if the slot is empty, unreadable, or holds
 * more than @p maxBytes.
 */
uint8_t* read(Slot slot, size_t maxBytes, size_t* len);

/// Put a blob in a slot, then read it back to be sure. False if it did not take.
bool write(Slot slot, const uint8_t* data, size_t len);

/// Empty a slot.
void erase(Slot slot);

/// Memory for a blob (PSRAM on the robots). nullptr if there is none.
uint8_t* alloc(size_t bytes);
void release(uint8_t* blob);

/**
 * Whether this start follows a crash (a panic or a watchdog), as opposed to
 * power arriving, a reset button, or a restart the firmware asked for.
 */
bool startedAfterCrash();

}  // namespace PresetStore
