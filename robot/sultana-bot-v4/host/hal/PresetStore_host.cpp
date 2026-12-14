// Host stand-in for hal/PresetStore.cpp: the two slots and the record, kept
// in memory. Only the preset test links it; it is how that test restarts a
// "robot" and looks at what it kept.

#include <stdlib.h>
#include <string.h>

#include <vector>

#include "PresetStore_host.h"

namespace {

PresetStore::State gState;
std::vector<uint8_t> gSlots[3];
bool gAvailable = true;
bool gCrashed = false;
bool gFailWrites = false;
uint32_t gStateWrites = 0;

}  // namespace

namespace PresetStore {

bool begin() { return gAvailable; }

void loadState(State& out) { out = gState; }

bool saveState(const State& state) {
  if (gFailWrites) return false;
  gState = state;
  ++gStateWrites;
  return true;
}

uint8_t* read(Slot slot, size_t maxBytes, size_t* len) {
  if (!gAvailable || (slot != kSlotA && slot != kSlotB)) return nullptr;
  const std::vector<uint8_t>& bytes = gSlots[slot];
  if (bytes.empty() || bytes.size() > maxBytes) return nullptr;
  uint8_t* blob = alloc(bytes.size());
  memcpy(blob, bytes.data(), bytes.size());
  if (len) *len = bytes.size();
  return blob;
}

bool write(Slot slot, const uint8_t* data, size_t len) {
  if (!gAvailable || gFailWrites || (slot != kSlotA && slot != kSlotB) || !data || len == 0) return false;
  gSlots[slot].assign(data, data + len);
  return true;
}

void erase(Slot slot) {
  if (slot == kSlotA || slot == kSlotB) gSlots[slot].clear();
}

uint8_t* alloc(size_t bytes) { return (uint8_t*)malloc(bytes ? bytes : 1); }
void release(uint8_t* blob) { free(blob); }

bool startedAfterCrash() { return gCrashed; }

}  // namespace PresetStore

namespace SultanaHost {

void presetStoreWipe() {
  gState = PresetStore::State();
  for (auto& slot : gSlots) slot.clear();
  gAvailable = true;
  gCrashed = false;
  gFailWrites = false;
  gStateWrites = 0;
}

PresetStore::State& presetStoreState() { return gState; }
std::vector<uint8_t>& presetStoreSlot(uint8_t slot) { return gSlots[slot]; }
void presetStoreSetAvailable(bool available) { gAvailable = available; }
void presetStoreSetCrashed(bool crashed) { gCrashed = crashed; }
void presetStoreFailWrites(bool fail) { gFailWrites = fail; }
uint32_t presetStoreStateWrites() { return gStateWrites; }

}  // namespace SultanaHost
