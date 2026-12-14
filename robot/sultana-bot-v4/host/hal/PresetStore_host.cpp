// Host version of hal/PresetStore.cpp: the two slots and the record.
//
// Two ways of keeping them:
//
//  - In a directory, for the desktop apps: `a.blob`, `b.blob` and `state.txt`.
//    Each is written to a temporary file and renamed into place, so a crash
//    or a power cut leaves the old file or the new one.
//  - In memory, when no directory has been given. Only the preset test uses
//    this: it is how the test restarts a "robot", damages its store and says
//    how it last stopped.
//
// A desktop app is never "started after a crash": it has no reset reason to
// read, so the three-crashes rule does not apply to it. The trial does.

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <filesystem>
#include <fstream>
#include <string>
#include <system_error>
#include <vector>

#include "PresetStore_host.h"

namespace {

namespace fs = std::filesystem;

// ---- In memory ------------------------------------------------------------

PresetStore::State gState;
std::vector<uint8_t> gSlots[3];
bool gAvailable = true;
bool gCrashed = false;
bool gFailWrites = false;
uint32_t gStateWrites = 0;

// ---- In a directory ---------------------------------------------------------

bool gUseFiles = false;
fs::path gDirectory;

constexpr const char* kStateHeader = "sultana-presets 1";

bool isSlot(PresetStore::Slot slot) { return slot == PresetStore::kSlotA || slot == PresetStore::kSlotB; }

fs::path slotPath(PresetStore::Slot slot) { return gDirectory / (slot == PresetStore::kSlotA ? "a.blob" : "b.blob"); }
fs::path statePath() { return gDirectory / "state.txt"; }

bool writeFile(const fs::path& target, const void* data, size_t len) {
  fs::path temporary = target;
  temporary += ".tmp";
  std::error_code ec;
  {
    std::ofstream out(temporary, std::ios::binary | std::ios::trunc);
    if (!out) return false;
    out.write((const char*)data, (std::streamsize)len);
    out.flush();
    if (!out) {
      out.close();
      fs::remove(temporary, ec);
      return false;
    }
  }
  fs::rename(temporary, target, ec);
  if (ec) {
    fs::remove(temporary, ec);
    return false;
  }
  return true;
}

bool readFile(const fs::path& path, size_t maxBytes, std::vector<uint8_t>& out) {
  std::error_code ec;
  const uintmax_t size = fs::file_size(path, ec);
  if (ec || size == 0 || size > maxBytes) return false;
  std::ifstream in(path, std::ios::binary);
  if (!in) return false;
  out.resize((size_t)size);
  in.read((char*)out.data(), (std::streamsize)size);
  return (uintmax_t)in.gcount() == size;
}

void copyText(char* to, size_t size, const std::string& from) { snprintf(to, size, "%s", from.c_str()); }

PresetStore::Slot slotFrom(const std::string& text) {
  if (text == "1") return PresetStore::kSlotA;
  if (text == "2") return PresetStore::kSlotB;
  return PresetStore::kNone;
}

// "key value" a line, after a first line that names the layout. Anything
// unreadable leaves the defaults, which mean "the built-in".
void readState(PresetStore::State& out) {
  out = PresetStore::State();
  std::ifstream in(statePath());
  std::string line;
  if (!in || !std::getline(in, line) || line != kStateHeader) return;
  PresetStore::State state;
  while (std::getline(in, line)) {
    if (!line.empty() && line.back() == '\r') line.pop_back();
    const size_t space = line.find(' ');
    const std::string key = line.substr(0, space);
    const std::string value = space == std::string::npos ? "" : line.substr(space + 1);
    if (key == "active") state.active = slotFrom(value);
    else if (key == "trial") state.trial = slotFrom(value);
    else if (key == "trial_started") state.trialStarted = value == "1";
    else if (key == "crashes") state.crashes = (uint8_t)strtoul(value.c_str(), nullptr, 10);
    else if (key == "refused_version") state.refusedVersion = (uint32_t)strtoul(value.c_str(), nullptr, 10);
    else if (key == "refused_id") copyText(state.refusedId, sizeof(state.refusedId), value);
    else if (key == "refused_reason") copyText(state.refusedReason, sizeof(state.refusedReason), value);
  }
  out = state;
}

std::string oneLine(const char* text) {
  std::string s = text;
  for (char& c : s) {
    if (c == '\n' || c == '\r') c = ' ';
  }
  return s;
}

bool writeState(const PresetStore::State& state) {
  std::string text = kStateHeader;
  text += "\nactive " + std::to_string((unsigned)state.active);
  text += "\ntrial " + std::to_string((unsigned)state.trial);
  text += std::string("\ntrial_started ") + (state.trialStarted ? "1" : "0");
  text += "\ncrashes " + std::to_string((unsigned)state.crashes);
  text += "\nrefused_version " + std::to_string((unsigned long)state.refusedVersion);
  text += "\nrefused_id " + oneLine(state.refusedId);
  text += "\nrefused_reason " + oneLine(state.refusedReason);
  text += "\n";
  return writeFile(statePath(), text.data(), text.size());
}

}  // namespace

namespace PresetStore {

bool begin() {
  if (!gUseFiles) return gAvailable;
  std::error_code ec;
  fs::create_directories(gDirectory, ec);
  return fs::is_directory(gDirectory, ec);
}

void loadState(State& out) {
  if (gUseFiles) readState(out);
  else out = gState;
}

bool saveState(const State& state) {
  if (gUseFiles) return writeState(state);
  if (gFailWrites) return false;
  gState = state;
  ++gStateWrites;
  return true;
}

uint8_t* read(Slot slot, size_t maxBytes, size_t* len) {
  if (!isSlot(slot)) return nullptr;
  std::vector<uint8_t> fromFile;
  if (gUseFiles) {
    if (!readFile(slotPath(slot), maxBytes, fromFile)) return nullptr;
  } else if (!gAvailable) {
    return nullptr;
  }
  const std::vector<uint8_t>& bytes = gUseFiles ? fromFile : gSlots[slot];
  if (bytes.empty() || bytes.size() > maxBytes) return nullptr;
  uint8_t* blob = alloc(bytes.size());
  if (!blob) return nullptr;
  memcpy(blob, bytes.data(), bytes.size());
  if (len) *len = bytes.size();
  return blob;
}

bool write(Slot slot, const uint8_t* data, size_t len) {
  if (!isSlot(slot) || !data || len == 0) return false;
  if (gUseFiles) {
    // Written, then read back, as on a robot.
    std::vector<uint8_t> back;
    return writeFile(slotPath(slot), data, len) && readFile(slotPath(slot), len, back) && back.size() == len &&
           memcmp(back.data(), data, len) == 0;
  }
  if (!gAvailable || gFailWrites) return false;
  gSlots[slot].assign(data, data + len);
  return true;
}

void erase(Slot slot) {
  if (!isSlot(slot)) return;
  if (gUseFiles) {
    std::error_code ec;
    fs::remove(slotPath(slot), ec);
  } else {
    gSlots[slot].clear();
  }
}

uint8_t* alloc(size_t bytes) { return (uint8_t*)malloc(bytes ? bytes : 1); }
void release(uint8_t* blob) { free(blob); }

bool startedAfterCrash() { return gUseFiles ? false : gCrashed; }

}  // namespace PresetStore

namespace SultanaHost {

void presetStoreUseDirectory(const char* utf8Path) {
  gUseFiles = utf8Path != nullptr && *utf8Path != '\0';
  // The path is UTF-8 on every platform, Windows included.
  gDirectory = gUseFiles ? fs::u8path(utf8Path) : fs::path();
}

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
