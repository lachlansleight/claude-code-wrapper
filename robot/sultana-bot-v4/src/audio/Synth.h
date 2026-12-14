#pragma once

#include <stddef.h>
#include <stdint.h>

/**
 * @file Synth.h
 * @brief A four-voice synthesiser: the robot's sound effects, as samples.
 *
 * Each voice is one oscillator (sine, triangle, square, saw, or pitched
 * noise) shaped by an attack/decay/sustain/release envelope. The voices are
 * summed, soft-limited, and scaled by a master gain.
 *
 * This file knows nothing about hardware or threads. `hal/Sound` owns an
 * Engine and feeds its samples to the speaker; the host build does the same
 * for a desktop's audio output. The Face Editor's preview is a line-for-line
 * port (`bridge-server/dashboard/public/verb-synth.worklet.js`): change one,
 * change the other.
 *
 * An Engine is not thread-safe. Its owner makes every call from one thread,
 * or guards them.
 */
namespace Synth {

/// Voices that can sound at once. A note that starts when all are busy takes
/// over a voice that is fading out, or else the one that started first.
constexpr uint8_t kVoiceCount = 4;

/// Shortest attack, decay or release, whatever the note asks for: an
/// instant change of level is heard as a click.
constexpr float kMinRampMs = 3.0f;

enum class Wave : uint8_t {
  Sine = 0,
  Triangle,
  Square,
  Saw,
  /// Sample-and-hold noise. The pitch sets how often a new random level is
  /// taken (16 times a cycle): low notes crunch, high notes hiss.
  Noise,
};

struct NoteParams {
  Wave wave;
  float freqHz;
  /// Peak level, 0..1.
  float level;
  float attackMs;
  float decayMs;
  /// Level held after the decay, as a fraction of `level`, 0..1.
  float sustain;
  float releaseMs;
};

/// Frequency of a MIDI note number (69 = A4 = 440 Hz).
float midiToHz(uint8_t midi);

class Engine {
 public:
  /// Set the output rate and silence everything. Call before anything else.
  void begin(float sampleRate);

  /**
   * Start a note. @p tag names it for noteOff(); several voices may share a
   * tag. With @p holdMs above zero the note releases by itself after that
   * long; otherwise it sustains until noteOff().
   */
  void noteOn(const NoteParams& params, uint16_t tag, uint32_t holdMs = 0);

  /// Release every voice started with @p tag.
  void noteOff(uint16_t tag);

  /// Release every voice, each over its own release time.
  void allNotesOff();

  /// Silence every voice at once (no fade).
  void reset();

  /// Master gain, 0..1. While a voice sounds, a change is spread over a few
  /// milliseconds; in silence it applies at once.
  void setGain(float gain);

  /// True when no voice is sounding or waiting to.
  bool idle() const;

  /// Next @p frames mono samples, as 16-bit PCM.
  void render(int16_t* out, size_t frames);

  /// Next @p frames mono samples, in -1..1.
  void render(float* out, size_t frames);

 private:
  enum class Stage : uint8_t { Idle, Attack, Decay, Sustain, Release };

  struct Voice {
    Stage stage = Stage::Idle;
    Wave wave = Wave::Sine;
    uint16_t tag = 0;
    float level = 0.0f;
    float sustain = 1.0f;
    float phase = 0.0f;
    float phaseInc = 0.0f;
    float env = 0.0f;
    float attackInc = 0.0f;
    float decayDec = 0.0f;
    float releaseFrames = 1.0f;
    float releaseDec = 0.0f;
    uint32_t holdFrames = 0;
    uint32_t age = 0;
    uint32_t rng = 1;
    float noise = 0.0f;
    // A note waiting for this voice to finish fading out.
    bool hasPending = false;
    NoteParams pending = {};
    uint16_t pendingTag = 0;
    uint32_t pendingHoldMs = 0;
  };

  void start(Voice& v, const NoteParams& params, uint16_t tag, uint32_t holdMs);
  void release(Voice& v, float frames);
  float framesFor(float ms) const;
  float nextSample();

  Voice mVoices[kVoiceCount];
  float mSampleRate = 44100.0f;
  float mGain = 1.0f;
  float mGainTarget = 1.0f;
  float mGainStep = 0.0f;
  uint32_t mNoiseSeed = 0x9E3779B9u;
};

}  // namespace Synth
