#include "VerbSound.h"

#include "../agents/BridgeControl.h"
#include "../audio/Synth.h"
#include "../core/DebugLog.h"
#include "../hal/Settings.h"
#include "../hal/Sound.h"

namespace VerbSound {

namespace {

// A verb first seen this soon after it began plays from its start; any
// later and the notes already passed are skipped.
constexpr uint32_t kEntrySlackMs = 150;
// A longer gap between two loops than this is a stall, not a frame: the
// notes inside it are skipped, not played in a burst.
constexpr uint32_t kMaxStepMs = 500;

const FaceConfig::VerbSound* sSound = nullptr;
int64_t sLastTimeMs = 0;
// Where the timeline was last loop; -1 before its first instant.
int64_t sPrevPos = -1;
// Notes started and waiting for their end, one bit per note.
uint64_t sHeld = 0;

static_assert(FaceConfig::kVerbSoundNotesMax <= 64, "sHeld has one bit per note");

const FaceConfig::VerbSound* soundFor(Face::Expression e) {
  const FaceConfig::Preset& preset = FaceConfig::active();
  for (size_t i = 0; i < preset.verbSoundCount; ++i) {
    const FaceConfig::VerbSound& s = preset.verbSounds[i];
    if (s.verb == e) return s.note_count > 0 ? &s : nullptr;
  }
  return nullptr;
}

Synth::Wave synthWave(FaceConfig::SoundWave w) {
  switch (w) {
    case FaceConfig::SoundWave::Triangle: return Synth::Wave::Triangle;
    case FaceConfig::SoundWave::Square: return Synth::Wave::Square;
    case FaceConfig::SoundWave::Saw: return Synth::Wave::Saw;
    case FaceConfig::SoundWave::Sine:
    default: return Synth::Wave::Sine;
  }
}

uint16_t tagFor(uint8_t noteIndex) { return (uint16_t)(noteIndex + 1u); }

// A note is a tone, noise, or both: one voice each, sharing the envelope.
void startNote(const FaceConfig::SoundNote& n, uint16_t tag, uint32_t holdMs) {
  Synth::NoteParams p = {};
  p.freqHz = Synth::midiToHz(n.midi);
  p.attackMs = (float)n.attack_ms;
  p.decayMs = (float)n.decay_ms;
  p.sustain = (float)n.sustain / 100.0f;
  p.releaseMs = (float)n.release_ms;
  if (n.amplitude > 0) {
    p.wave = synthWave(n.wave);
    p.level = (float)n.amplitude / 100.0f;
    Sound::noteOn(p, tag, holdMs);
  }
  if (n.noise > 0) {
    p.wave = Synth::Wave::Noise;
    p.level = (float)n.noise / 100.0f;
    Sound::noteOn(p, tag, holdMs);
  }
}

void releaseAll() {
  Sound::allNotesOff();
  sHeld = 0;
}

// Start and stop the notes whose edges lie in (from, to].
void playWindow(const FaceConfig::VerbSound& s, int64_t from, int64_t to) {
  if (to <= from) return;
  for (uint8_t i = 0; i < s.note_count && i < FaceConfig::kVerbSoundNotesMax; ++i) {
    const FaceConfig::SoundNote& n = s.notes[i];
    const int64_t start = n.start_ms;
    const int64_t end = start + n.duration_ms;
    const uint64_t bit = (uint64_t)1 << i;
    const bool ends = end > from && end <= to;
    if (start > from && start <= to) {
      if (ends) {
        // Began and ended inside one loop: the synth times it.
        startNote(n, tagFor(i), n.duration_ms);
      } else {
        startNote(n, tagFor(i), 0);
        sHeld |= bit;
      }
    } else if (ends && (sHeld & bit)) {
      Sound::noteOff(tagFor(i));
      sHeld &= ~bit;
    }
  }
}

int64_t positionOf(const FaceConfig::VerbSound& s, uint32_t timeMs) {
  if (s.loop && s.loop_duration_ms > 0) return (int64_t)(timeMs % s.loop_duration_ms);
  return (int64_t)timeMs;
}

void onSoundChange(int volumePct, int muted) {
  if (volumePct >= 0) setVolume((uint8_t)(volumePct > 100 ? 100 : volumePct));
  if (muted >= 0) setMuted(muted != 0);
}

}  // namespace

void begin() {
  sSound = nullptr;
  sLastTimeMs = 0;
  sPrevPos = -1;
  sHeld = 0;
  Sound::setVolume(Settings::soundVolume());
  Sound::setMuted(Settings::soundMuted());
  BridgeControl::onSoundChange(&onSoundChange);
}

void setVolume(uint8_t pct) {
  Settings::setSoundVolume(pct);
  Sound::setVolume(Settings::soundVolume());
}

void setMuted(bool muted) {
  Settings::setSoundMuted(muted);
  Sound::setMuted(muted);
}

void tick(const Face::SceneContext& ctx) {
  follow(soundFor(ctx.effective_expression), ctx.verb_time_in_current_ms);
}

void follow(const FaceConfig::VerbSound* sound, uint32_t timeMs) {
  if (sound && sound->note_count == 0) sound = nullptr;

  const bool changed = sound != sSound;
  if (changed && sSound) releaseAll();
  sSound = sound;
  if (!sound) return;

  const int64_t t = (int64_t)timeMs;
  const int64_t pos = positionOf(*sound, timeMs);
  if (changed || t < sLastTimeMs) {
    // A new verb, or the same one started again.
    if (!changed) releaseAll();
    sPrevPos = timeMs <= kEntrySlackMs ? -1 : pos;
  } else if (t - sLastTimeMs > (int64_t)kMaxStepMs) {
    releaseAll();
    sPrevPos = pos;
  } else if (pos < sPrevPos) {
    // The loop came round: finish the old pass, then start the new one.
    playWindow(*sound, sPrevPos, (int64_t)sound->loop_duration_ms);
    if (sHeld) releaseAll();
    sPrevPos = -1;
  }
  sLastTimeMs = t;

  playWindow(*sound, sPrevPos, pos);
  sPrevPos = pos;
}

}  // namespace VerbSound
