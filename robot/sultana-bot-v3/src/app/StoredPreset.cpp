#include "StoredPreset.h"

#include <Arduino.h>
#include <stdio.h>
#include <string.h>

#include "../core/DebugLog.h"
#include "../hal/PresetStore.h"

namespace StoredPreset {

namespace {

using PresetStore::kNone;
using PresetStore::Slot;

bool sUse = false;
/// The running preset is the one in the trial slot, not yet kept.
bool sTrial = false;
bool sTicking = false;
/// The first kTrialMs of this start have passed.
bool sSettled = false;
uint32_t sStartMs = 0;
/// The stored record. This file is its only writer.
PresetStore::State sState;

bool save() { return PresetStore::saveState(sState); }

void copyText(char* to, size_t size, const char* from) { snprintf(to, size, "%s", from ? from : ""); }

void remember(const char* id, uint32_t version, const char* reason) {
  copyText(sState.refusedId, sizeof(sState.refusedId), id);
  sState.refusedVersion = version;
  copyText(sState.refusedReason, sizeof(sState.refusedReason), reason);
}

void forget() {
  sState.refusedId[0] = '\0';
  sState.refusedVersion = 0;
  sState.refusedReason[0] = '\0';
}

/// Which preset a slot's blob says it holds. Reads the header only: this is
/// also used on blobs the robot dare not load.
bool slotInfo(Slot slot, FaceConfig::PresetInfo& info) {
  size_t len = 0;
  uint8_t* blob = PresetStore::read(slot, FaceConfig::kBlobMaxBytes, &len);
  if (!blob) return false;
  const bool ok = FaceConfig::readBlobHeader(blob, len, &info, nullptr);
  PresetStore::release(blob);
  return ok;
}

void refuseSlot(Slot slot, const char* reason) {
  FaceConfig::PresetInfo info;
  if (slotInfo(slot, info)) {
    remember(info.id, info.version, reason);
    LOG_WARN("presets: %s version %lu refused: %s", info.id, (unsigned long)info.version, reason);
  } else {
    LOG_WARN("presets: the preset in slot %u refused: %s", (unsigned)slot, reason);
  }
}

bool loadSlot(Slot slot, const char** why) {
  size_t len = 0;
  uint8_t* blob = PresetStore::read(slot, FaceConfig::kBlobMaxBytes, &len);
  if (!blob) {
    *why = "nothing readable in its slot";
    return false;
  }
  const bool ok = FaceConfig::loadPresetBlob(blob, len, why);
  PresetStore::release(blob);
  return ok;
}

/// Forget everything stored, leaving @p refused (if any) as the one thing
/// remembered. The record is written once, before the slots are emptied.
void clearStore(const FaceConfig::PresetInfo* refused = nullptr, const char* reason = nullptr) {
  sState = PresetStore::State();
  if (refused) remember(refused->id, refused->version, reason);
  save();
  PresetStore::erase(PresetStore::kSlotA);
  PresetStore::erase(PresetStore::kSlotB);
}

}  // namespace

void begin(bool use, const char* setAsideReason) {
  FaceConfig::unloadPreset();
  sUse = false;
  sTrial = false;
  sTicking = false;
  sSettled = false;
  sState = PresetStore::State();

  if (!use) {
    LOG_INFO("presets: not on a hosted bridge; running the built-in face");
    return;
  }
  if (!PresetStore::begin()) return;
  sUse = true;
  PresetStore::loadState(sState);

  if (setAsideReason) {
    setAside(setAsideReason);
    return;
  }

  // On trial when the robot last stopped, and already started once: it did
  // not last. Back to what ran before it.
  if (sState.trial != kNone && sState.trialStarted) {
    refuseSlot(sState.trial, "did not stay up for 30 s when tried");
    sState.trial = kNone;
    sState.trialStarted = false;
    save();
  }

  if (sState.trial != kNone) {
    // Marked before it is loaded, so that if loading or running it brings
    // the robot down, the next start finds the mark and refuses it. If the
    // mark cannot be written, the preset is not tried at all.
    sState.trialStarted = true;
    if (save()) {
      const char* why = nullptr;
      if (loadSlot(sState.trial, &why)) {
        sTrial = true;
        const FaceConfig::PresetInfo& info = FaceConfig::activeInfo();
        LOG_INFO("presets: trying %s version %lu", info.id, (unsigned long)info.version);
        return;
      }
      refuseSlot(sState.trial, why);
      sState.trial = kNone;
      sState.trialStarted = false;
      save();
    } else {
      sState.trialStarted = false;
      LOG_ERR("presets: the record cannot be written, so the new preset is not tried");
    }
  }

  if (sState.active != kNone && PresetStore::startedAfterCrash()) {
    if (++sState.crashes >= kMaxCrashes) {
      refuseSlot(sState.active, "the robot crashed on three starts in a row");
      sState.active = kNone;
      sState.crashes = 0;
    }
    save();
  }

  if (sState.active != kNone) {
    const char* why = nullptr;
    if (loadSlot(sState.active, &why)) {
      const FaceConfig::PresetInfo& info = FaceConfig::activeInfo();
      LOG_INFO("presets: running %s version %lu", info.id, (unsigned long)info.version);
      return;
    }
    // A preset that was kept no longer loads: the store has gone bad under
    // it. It is not refused, so the next check fetches it again.
    LOG_WARN("presets: the kept preset no longer loads (%s); running the built-in face", why);
    sState.active = kNone;
    sState.crashes = 0;
    save();
  }
  LOG_INFO("presets: running the built-in face");
}

void tick(uint32_t nowMs) {
  if (!sUse || sSettled) return;
  if (!sTicking) {
    sTicking = true;
    sStartMs = nowMs;
    return;
  }
  if ((uint32_t)(nowMs - sStartMs) < kTrialMs) return;
  sSettled = true;

  if (sTrial) {
    sState.active = sState.trial;
    sState.trial = kNone;
    sState.trialStarted = false;
    sState.crashes = 0;
    forget();
    sTrial = false;
    const FaceConfig::PresetInfo& info = FaceConfig::activeInfo();
    if (save()) LOG_INFO("presets: %s version %lu kept", info.id, (unsigned long)info.version);
    else LOG_ERR("presets: could not record that %s was kept; it will be refused at the next start", info.id);
  } else if (sState.crashes != 0) {
    sState.crashes = 0;
    save();
  }
}

bool inUse() { return sUse; }

bool onTrial() { return sTrial; }

Staged stage(const uint8_t* data, size_t len, const char** why) {
  const char* reason = nullptr;
  const char** out = why ? why : &reason;
  *out = nullptr;
  if (!sUse) {
    *out = "this robot does not keep presets";
    return Staged::Unavailable;
  }
  if (sTrial || sState.trial != kNone) {
    *out = "a preset is already on trial";
    return Staged::Busy;
  }
  if (!FaceConfig::checkPresetBlob(data, len, out)) return Staged::Refused;

  // Never the slot the robot is running from.
  const Slot spare = sState.active == kNone ? PresetStore::kSlotA : PresetStore::other(sState.active);
  if (!PresetStore::write(spare, data, len)) {
    *out = "could not be written to the store";
    return Staged::StoreFailed;
  }
  sState.trial = spare;
  sState.trialStarted = false;
  if (!save()) {
    sState.trial = kNone;
    *out = "the record could not be written";
    return Staged::StoreFailed;
  }
  return Staged::Ok;
}

bool useBuiltin() {
  if (!sUse) return false;
  const bool running = !FaceConfig::activeInfo().builtin;
  const bool anything = sState.active != kNone || sState.trial != kNone || sState.crashes != 0 || sState.refusedId[0] != '\0';
  if (anything) clearStore();
  sTrial = false;
  return running;
}

bool setAside(const char* reason) {
  if (!sUse) return false;
  // The preset to refuse: the one running, or, before anything is loaded,
  // the one the robot was about to start on.
  FaceConfig::PresetInfo info = FaceConfig::activeInfo();
  const bool running = !info.builtin;
  bool have = running;
  if (!have) {
    const Slot slot = sState.trial != kNone ? sState.trial : sState.active;
    have = slot != kNone && slotInfo(slot, info);
  }
  clearStore(have ? &info : nullptr, reason);
  sTrial = false;
  if (have) {
    LOG_WARN("presets: %s version %lu set aside: %s", info.id, (unsigned long)info.version, reason);
  } else {
    LOG_INFO("presets: nothing stored to set aside");
  }
  return running;
}

void refuse(const char* id, uint32_t version, const char* reason) {
  if (!sUse || !id || !*id) return;
  remember(id, version, reason);
  save();
  LOG_WARN("presets: %s version %lu refused: %s", id, (unsigned long)version, reason ? reason : "");
}

bool refused(Refused& out) {
  if (!sUse || sState.refusedId[0] == '\0') return false;
  copyText(out.id, sizeof(out.id), sState.refusedId);
  out.version = sState.refusedVersion;
  copyText(out.reason, sizeof(out.reason), sState.refusedReason);
  return true;
}

void forgetRefused() {
  if (!sUse || sState.refusedId[0] == '\0') return;
  forget();
  save();
}

bool shouldFetch(const FaceConfig::PresetInfo& running, const char* refusedId, uint32_t refusedVersion,
                 const char* id, uint32_t version) {
  if (!id || !*id) return false;
  if (refusedId && *refusedId && strcmp(refusedId, id) == 0 && refusedVersion == version) return false;
  if (strcmp(running.id, id) != 0) return true;
  return version > running.version;
}

}  // namespace StoredPreset
