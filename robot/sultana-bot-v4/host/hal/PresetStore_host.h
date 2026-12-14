#pragma once
// The host's preset store (PresetStore_host.cpp) beyond hal/PresetStore.h:
// where it keeps things, and what the preset test can do to it (look at it,
// damage it, and say how the "robot" last stopped).

#include <stdint.h>

#include <vector>

#include "hal/PresetStore.h"

namespace SultanaHost {

/// Keep the slots and the record as files in this directory (a UTF-8 path;
/// it is made if missing). nullptr or "" keeps them in memory, which is all
/// the calls below this one act on.
void presetStoreUseDirectory(const char* utf8Path);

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
