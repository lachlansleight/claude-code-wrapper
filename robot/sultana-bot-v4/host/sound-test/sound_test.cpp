// sound-test: checks the synth (src/audio/Synth) and the verb sound player
// (src/app/VerbSound) on the host. Run by `make test`.
//
// The synth is checked by listening to its samples: that a note sounds, stays
// in range, starts and ends without a click, and frees its voice. The player
// is checked by counting what it asks the speaker for as a timeline is
// stepped the way the main loop steps it.

#include <math.h>
#include <stdio.h>

#include <vector>

#include "app/VerbSound.h"
#include "audio/Synth.h"
#include "face/FACE_CONFIG.h"
#include "hal/Sound.h"
#include "host_internal.h"
#include "sultana_core.h"

namespace {

int gFailures = 0;

void check(bool ok, const char* what) {
  if (ok) return;
  ++gFailures;
  printf("FAILED  %s\n", what);
}

constexpr float kRate = 44100.0f;

Synth::NoteParams note(Synth::Wave wave, uint8_t midi, float level = 1.0f) {
  return {wave, Synth::midiToHz(midi), level, 0.0f, 0.0f, 1.0f, 100.0f};
}

std::vector<float> renderMs(Synth::Engine& e, float ms) {
  std::vector<float> out((size_t)(ms * kRate / 1000.0f));
  e.render(out.data(), out.size());
  return out;
}

float peak(const std::vector<float>& s) {
  float p = 0.0f;
  for (float x : s) p = fmaxf(p, fabsf(x));
  return p;
}

// Largest change between neighbouring samples: a click shows up as a jump.
float biggestStep(const std::vector<float>& s) {
  float d = 0.0f;
  for (size_t i = 1; i < s.size(); ++i) d = fmaxf(d, fabsf(s[i] - s[i - 1]));
  return d;
}

void testSynth() {
  const Synth::Wave waves[] = {Synth::Wave::Sine, Synth::Wave::Triangle, Synth::Wave::Square,
                               Synth::Wave::Saw, Synth::Wave::Noise};
  for (Synth::Wave w : waves) {
    Synth::Engine e;
    e.begin(kRate);
    check(e.idle(), "a new engine is idle");
    e.noteOn(note(w, 60), 1);
    const std::vector<float> held = renderMs(e, 200.0f);
    check(peak(held) > 0.2f, "a held note sounds");
    check(peak(held) <= 1.0f, "samples stay within -1..1");
    check(fabsf(held[0]) < 0.02f, "a note starts from silence, even with zero attack");
    check(!e.idle(), "a held note keeps its voice");
    e.noteOff(1);
    const std::vector<float> tail = renderMs(e, 150.0f);
    check(e.idle(), "a released note frees its voice");
    check(fabsf(tail.back()) < 1e-6f, "a released note ends in silence");
  }

  {  // Low sine: slow enough that any jump between samples is a click.
    Synth::Engine e;
    e.begin(kRate);
    Synth::NoteParams p = note(Synth::Wave::Sine, 36);
    p.releaseMs = 0.0f;
    e.noteOn(p, 1, 50);
    const std::vector<float> all = renderMs(e, 100.0f);
    check(e.idle(), "a timed note releases by itself");
    check(biggestStep(all) < 0.02f, "zero attack and release are ramped, not stepped");
  }

  {  // Four voices, then a fifth.
    Synth::Engine e;
    e.begin(kRate);
    for (uint16_t i = 0; i < 4; ++i) e.noteOn(note(Synth::Wave::Sine, (uint8_t)(48 + i * 4)), i + 1);
    const std::vector<float> chord = renderMs(e, 100.0f);
    check(peak(chord) <= 1.0f, "four full voices are limited, not wrapped");
    e.noteOn(note(Synth::Wave::Sine, 84), 5);
    const std::vector<float> steal = renderMs(e, 50.0f);
    check(biggestStep(steal) < 0.25f, "taking over a voice does not click");
    for (uint16_t tag = 2; tag <= 5; ++tag) e.noteOff(tag);
    renderMs(e, 150.0f);
    check(e.idle(), "the oldest voice was the one taken over");
  }

  {  // Volume and mute.
    Synth::Engine e;
    e.begin(kRate);
    e.setGain(0.0f);
    e.noteOn(note(Synth::Wave::Square, 60), 1);
    check(peak(renderMs(e, 50.0f)) == 0.0f, "a gain of zero set in silence is silent from the first sample");
    e.setGain(1.0f);
    const std::vector<float> up = renderMs(e, 50.0f);
    check(peak(up) > 0.2f, "raising the gain is heard");
    check(fabsf(up[0]) < 0.01f, "a gain change while sounding is ramped");
  }
}

// A verb with three notes: one at the very start, one held across several
// loops of the main loop, and one shorter than a frame.
FaceConfig::VerbSound makeSound(bool loop) {
  FaceConfig::VerbSound s = {};
  s.verb = Face::Expression::Neutral;
  s.loop_duration_ms = 1000;
  s.loop = loop;
  s.note_count = 3;
  const FaceConfig::SoundNote base = {0, 120, 60, FaceConfig::SoundWave::Triangle, 50, 0, 0, 0, 100, 100};
  s.notes[0] = base;
  s.notes[1] = base;
  s.notes[1].start_ms = 300;
  s.notes[1].duration_ms = 400;
  s.notes[1].noise = 40;  // tone and noise: two voices
  s.notes[2] = base;
  s.notes[2].start_ms = 800;
  s.notes[2].duration_ms = 10;
  return s;
}

// Step a timeline like the main loop does: every stepMs from fromMs to toMs.
void run(const FaceConfig::VerbSound* s, uint32_t fromMs, uint32_t toMs, uint32_t stepMs = 33) {
  for (uint32_t t = fromMs; t <= toMs; t += stepMs) VerbSound::follow(s, t);
}

void testVerbSound() {
  const FaceConfig::VerbSound once = makeSound(false);
  const FaceConfig::VerbSound looped = makeSound(true);
  auto counts = [] { return SultanaHost::soundCounts(); };

  Sound::begin();
  VerbSound::begin();
  run(&once, 0, 2500);
  check(counts().notesOn == 4, "a verb's notes each start once (4 voices for 3 notes)");
  check(counts().notesOff == 2, "the two notes longer than a frame are stopped by the timeline");
  run(&once, 2500, 6000);
  check(counts().notesOn == 4, "a sound that does not loop stays quiet after its first pass");

  run(&once, 0, 2500);
  check(counts().notesOn == 8, "starting the verb again plays its sound again");

  VerbSound::follow(nullptr, 0);
  check(counts().allOff >= 1, "leaving a verb releases its notes");

  Sound::begin();
  VerbSound::begin();
  run(&looped, 0, 3999);
  check(counts().notesOn == 16, "a looping sound plays every pass of the loop");

  Sound::begin();
  VerbSound::begin();
  run(&once, 0, 2500, 250);
  check(counts().notesOn == 4, "no note is missed at 4 frames a second");

  Sound::begin();
  VerbSound::begin();
  run(&once, 600, 2500);
  check(counts().notesOn == 1, "a verb first seen part-way through skips the notes already passed");

  Sound::begin();
  VerbSound::begin();
  VerbSound::follow(&once, 0);
  VerbSound::follow(&once, 5000);
  check(counts().notesOn == 1, "a stall does not play the missed notes in a burst");
}

// The player through the real audio path: enabled output turns into samples.
void testAudioOutput() {
  const FaceConfig::VerbSound once = makeSound(false);
  std::vector<float> buf(4410);

  Sound::begin();
  VerbSound::begin();
  VerbSound::follow(&once, 0);
  sultana_core_audio_render(buf.data(), buf.size());
  check(peak(buf) == 0.0f, "nothing is heard until a host turns output on");

  sultana_core_audio_enable(true, 48000.0);
  Sound::begin();
  VerbSound::begin();
  VerbSound::follow(&once, 0);
  sultana_core_audio_render(buf.data(), buf.size());
  check(peak(buf) > 0.05f, "with output on, a verb's note is heard");

  VerbSound::setMuted(true);
  sultana_core_audio_render(buf.data(), buf.size());
  sultana_core_audio_render(buf.data(), buf.size());
  check(peak(buf) == 0.0f, "mute silences it");
  VerbSound::setMuted(false);
  sultana_core_audio_enable(false, 48000.0);
}

}  // namespace

int main() {
  testSynth();
  testVerbSound();
  testAudioOutput();
  if (gFailures) {
    printf("sound test: %d FAILED\n", gFailures);
    return 1;
  }
  printf("sound test: ok\n");
  return 0;
}
