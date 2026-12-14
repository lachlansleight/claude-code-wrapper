#pragma once
// What the preset test can do to the host's stand-in for a robot's preset
// store (PresetStore_host.cpp): look at it, damage it, and say how the
// "robot" last stopped.

#include <stdint.h>

#include <vector>

#include "hal/PresetStore.h"

namespace SultanaHost {

/// A robot fresh from the factory: nothing stored, nothing wrong.
void presetStoreWipe();
/// The stored record, to read or to change behind the firmware's back.
PresetStore::State& presetStoreState();
/// A slot's bytes (1 or 2), likewise.
std::vector<uint8_t>& presetStoreSlot(uint8_t slot);
/// False makes PresetStore::begin() fail, as on a robot with no PSRAM.
void presetStoreSetAvailable(bool available);
/// Whether the next start is to look like one that follows a crash.
void presetStoreSetCrashed(bool crashed);
/// True makes every write fail, of the record and of the slots.
void presetStoreFailWrites(bool fail);
/// How many times the record has been written since the last wipe.
uint32_t presetStoreStateWrites();

}  // namespace SultanaHost
