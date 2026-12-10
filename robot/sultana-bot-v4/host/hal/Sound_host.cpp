// Host implementation of hal/Sound.h: the firmware's synth, rendered whenever
// the host asks for samples (sultana_core_audio_render). Until a host turns
// output on, notes are counted and dropped, so nothing piles up unheard.

#include "hal/Sound.h"

#include <mutex>

#include "host_internal.h"

namespace Sound {

namespace {

// The same peak level as the device's hal/Sound.cpp.
constexpr float kFullScale = 0.9f;
constexpr float kDefaultRate = 44100.0f;

// Guards everything below: the host's audio callback renders on its own
// thread while the main thread starts and stops notes.
std::mutex gLock;
Synth::Engine gEngine;
float gRate = 0.0f;
bool gOutput = false;
uint8_t gVolume = 50;
bool gMuted = false;
SultanaHost::SoundCounts gCounts = {};

void applyGain() { gEngine.setGain(gMuted ? 0.0f : kFullScale * (float)gVolume / 100.0f); }

}  // namespace

bool begin() {
  std::lock_guard<std::mutex> lock(gLock);
  if (gRate <= 0.0f) gRate = kDefaultRate;
  gEngine.begin(gRate);
  applyGain();
  gCounts = {};
  return true;
}

bool ready() { return true; }

void setVolume(uint8_t pct) {
  std::lock_guard<std::mutex> lock(gLock);
  gVolume = pct > 100 ? 100 : pct;
  applyGain();
}
uint8_t volume() { return gVolume; }

void setMuted(bool muted) {
  std::lock_guard<std::mutex> lock(gLock);
  gMuted = muted;
  applyGain();
}
bool muted() { return gMuted; }

void noteOn(const Synth::NoteParams& params, uint16_t tag, uint32_t holdMs) {
  std::lock_guard<std::mutex> lock(gLock);
  ++gCounts.notesOn;
  if (gOutput) gEngine.noteOn(params, tag, holdMs);
}

void noteOff(uint16_t tag) {
  std::lock_guard<std::mutex> lock(gLock);
  ++gCounts.notesOff;
  gEngine.noteOff(tag);
}

void allNotesOff() {
  std::lock_guard<std::mutex> lock(gLock);
  ++gCounts.allOff;
  gEngine.allNotesOff();
}

void beep(uint16_t freqHz, uint16_t durationMs) {
  const Synth::NoteParams tone = {Synth::Wave::Sine, (float)freqHz, 0.8f, 4.0f, 0.0f, 1.0f, 4.0f};
  noteOff(kBeepTag);
  noteOn(tone, kBeepTag, durationMs);
}

void pip() { beep(1760, 35); }

bool isPlaying() {
  std::lock_guard<std::mutex> lock(gLock);
  return !gEngine.idle();
}

}  // namespace Sound

namespace SultanaHost {

void setAudioOutput(bool enabled, float sampleRate) {
  std::lock_guard<std::mutex> lock(Sound::gLock);
  const float rate = sampleRate > 1000.0f ? sampleRate : Sound::kDefaultRate;
  if (rate != Sound::gRate) {
    Sound::gRate = rate;
    Sound::gEngine.begin(rate);
    Sound::applyGain();
  }
  if (!enabled) Sound::gEngine.reset();
  Sound::gOutput = enabled;
}

void renderAudio(float* out, size_t frames) {
  std::lock_guard<std::mutex> lock(Sound::gLock);
  if (!Sound::gOutput || Sound::gRate <= 0.0f) {
    for (size_t i = 0; i < frames; ++i) out[i] = 0.0f;
    return;
  }
  Sound::gEngine.render(out, frames);
}

SoundCounts soundCounts() {
  std::lock_guard<std::mutex> lock(Sound::gLock);
  return Sound::gCounts;
}

}  // namespace SultanaHost
