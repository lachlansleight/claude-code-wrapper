#include "Synth.h"

#include <math.h>

namespace Synth {

namespace {

constexpr float kTwoPi = 6.28318530717958647692f;

// Sine by table: sinf() per voice per sample costs the ESP32 too much.
constexpr int kSineSize = 1024;
float gSine[kSineSize + 1];
bool gSineReady = false;

// How much of the summed voices reaches the limiter: two voices at full
// level just reach it.
constexpr float kMixGain = 0.5f;
// Time for the master gain to cross its whole range.
constexpr float kGainRampMs = 10.0f;
// Noise takes a new level this many times per cycle of its note.
constexpr float kNoiseStepsPerCycle = 16.0f;

// Square, saw and noise carry far more energy than a sine at the same peak,
// so they are turned down to sit level with it.
float waveGain(Wave w) {
  switch (w) {
    case Wave::Square: return 0.5f;
    case Wave::Saw: return 0.6f;
    case Wave::Noise: return 0.7f;
    case Wave::Sine:
    case Wave::Triangle:
    default: return 1.0f;
  }
}

float clamp01(float x) { return x < 0.0f ? 0.0f : (x > 1.0f ? 1.0f : x); }

// Rounds off the step in a square or saw so it does not alias (polyBLEP).
float polyBlep(float t, float dt) {
  if (t < dt) {
    t /= dt;
    return t + t - t * t - 1.0f;
  }
  if (t > 1.0f - dt) {
    t = (t - 1.0f) / dt;
    return t * t + t + t + 1.0f;
  }
  return 0.0f;
}

uint32_t xorshift32(uint32_t x) {
  x ^= x << 13;
  x ^= x >> 17;
  x ^= x << 5;
  return x;
}

// Gentle limiter: straight for small signals, flat by full scale.
float softClip(float x) {
  if (x >= 1.0f) return 1.0f;
  if (x <= -1.0f) return -1.0f;
  return 1.5f * x - 0.5f * x * x * x;
}

}  // namespace

float midiToHz(uint8_t midi) { return 440.0f * powf(2.0f, ((float)midi - 69.0f) / 12.0f); }

void Engine::begin(float sampleRate) {
  if (!gSineReady) {
    for (int i = 0; i <= kSineSize; ++i) gSine[i] = sinf(kTwoPi * (float)i / (float)kSineSize);
    gSineReady = true;
  }
  mSampleRate = sampleRate > 1000.0f ? sampleRate : 44100.0f;
  mGainStep = 1000.0f / (kGainRampMs * mSampleRate);
  mGain = mGainTarget;
  reset();
}

float Engine::framesFor(float ms) const {
  const float frames = (ms < kMinRampMs ? kMinRampMs : ms) * mSampleRate / 1000.0f;
  return frames < 1.0f ? 1.0f : frames;
}

void Engine::start(Voice& v, const NoteParams& p, uint16_t tag, uint32_t holdMs) {
  v.stage = Stage::Attack;
  v.wave = p.wave;
  v.tag = tag;
  v.level = clamp01(p.level) * waveGain(p.wave);
  v.sustain = clamp01(p.sustain);
  v.phase = 0.0f;
  float cyclesPerFrame = p.freqHz / mSampleRate;
  if (p.wave == Wave::Noise) cyclesPerFrame *= kNoiseStepsPerCycle;
  // Above half the sample rate a tone cannot be made; noise just becomes white.
  const float limit = p.wave == Wave::Noise ? 1.0f : 0.45f;
  v.phaseInc = cyclesPerFrame < 0.0f ? 0.0f : (cyclesPerFrame > limit ? limit : cyclesPerFrame);
  v.env = 0.0f;
  v.attackInc = 1.0f / framesFor(p.attackMs);
  v.decayDec = (1.0f - v.sustain) / framesFor(p.decayMs);
  v.releaseFrames = framesFor(p.releaseMs);
  v.releaseDec = 0.0f;
  v.holdFrames = holdMs == 0 ? 0 : (uint32_t)((float)holdMs * mSampleRate / 1000.0f) + 1u;
  v.age = 0;
  mNoiseSeed = xorshift32(mNoiseSeed);
  v.rng = mNoiseSeed;
  v.noise = (float)(int32_t)v.rng / 2147483648.0f;
  v.hasPending = false;
}

void Engine::release(Voice& v, float frames) {
  if (v.env <= 0.0f) {
    v.stage = Stage::Idle;
    return;
  }
  v.stage = Stage::Release;
  v.releaseDec = v.env / frames;
  v.holdFrames = 0;
}

void Engine::noteOn(const NoteParams& params, uint16_t tag, uint32_t holdMs) {
  if (params.level <= 0.0f || params.freqHz <= 0.0f) return;

  for (Voice& v : mVoices) {
    if (v.stage == Stage::Idle && !v.hasPending) {
      start(v, params, tag, holdMs);
      return;
    }
  }

  // All busy. Take the quietest voice that is already fading out, else the
  // one that has been sounding longest, and fade it quickly; the new note
  // starts on it the moment it is silent.
  Voice* victim = nullptr;
  for (Voice& v : mVoices) {
    if (v.stage != Stage::Release) continue;
    if (!victim || v.env < victim->env) victim = &v;
  }
  if (!victim) {
    for (Voice& v : mVoices) {
      if (!victim || v.age > victim->age) victim = &v;
    }
  }
  release(*victim, framesFor(kMinRampMs));
  victim->hasPending = true;
  victim->pending = params;
  victim->pendingTag = tag;
  victim->pendingHoldMs = holdMs;
}

void Engine::noteOff(uint16_t tag) {
  for (Voice& v : mVoices) {
    if (v.hasPending && v.pendingTag == tag) v.hasPending = false;
    if (v.tag != tag) continue;
    if (v.stage == Stage::Attack || v.stage == Stage::Decay || v.stage == Stage::Sustain) {
      release(v, v.releaseFrames);
    }
  }
}

void Engine::allNotesOff() {
  for (Voice& v : mVoices) {
    v.hasPending = false;
    if (v.stage == Stage::Attack || v.stage == Stage::Decay || v.stage == Stage::Sustain) {
      release(v, v.releaseFrames);
    }
  }
}

void Engine::reset() {
  for (Voice& v : mVoices) v = Voice();
}

void Engine::setGain(float gain) {
  mGainTarget = clamp01(gain);
  // Nothing sounding, nothing to click: no need to ramp.
  if (idle()) mGain = mGainTarget;
}

bool Engine::idle() const {
  for (const Voice& v : mVoices) {
    if (v.stage != Stage::Idle || v.hasPending) return false;
  }
  return true;
}

float Engine::nextSample() {
  float sum = 0.0f;
  for (Voice& v : mVoices) {
    if (v.stage == Stage::Idle) {
      if (!v.hasPending) continue;
      start(v, v.pending, v.pendingTag, v.pendingHoldMs);
    }

    switch (v.stage) {
      case Stage::Attack:
        v.env += v.attackInc;
        if (v.env >= 1.0f) {
          v.env = 1.0f;
          v.stage = Stage::Decay;
        }
        break;
      case Stage::Decay:
        v.env -= v.decayDec;
        if (v.env <= v.sustain) {
          v.env = v.sustain;
          // Nothing left to hold: free the voice.
          v.stage = v.sustain > 0.0f ? Stage::Sustain : Stage::Idle;
        }
        break;
      case Stage::Release:
        v.env -= v.releaseDec;
        if (v.env <= 0.0f) {
          v.env = 0.0f;
          v.stage = Stage::Idle;
        }
        break;
      case Stage::Sustain:
      case Stage::Idle:
        break;
    }
    if (v.stage == Stage::Idle) continue;

    float s = 0.0f;
    const float p = v.phase;
    switch (v.wave) {
      case Wave::Sine: {
        const float x = p * (float)kSineSize;
        const int i = (int)x;
        s = gSine[i] + (gSine[i + 1] - gSine[i]) * (x - (float)i);
        break;
      }
      case Wave::Triangle:
        s = p < 0.25f ? 4.0f * p : (p < 0.75f ? 2.0f - 4.0f * p : 4.0f * p - 4.0f);
        break;
      case Wave::Square: {
        float half = p + 0.5f;
        if (half >= 1.0f) half -= 1.0f;
        s = (p < 0.5f ? 1.0f : -1.0f) + polyBlep(p, v.phaseInc) - polyBlep(half, v.phaseInc);
        break;
      }
      case Wave::Saw:
        s = 2.0f * p - 1.0f - polyBlep(p, v.phaseInc);
        break;
      case Wave::Noise:
        s = v.noise;
        break;
    }
    sum += s * v.env * v.level;

    v.phase += v.phaseInc;
    if (v.phase >= 1.0f) {
      v.phase -= 1.0f;
      if (v.wave == Wave::Noise) {
        v.rng = xorshift32(v.rng);
        v.noise = (float)(int32_t)v.rng / 2147483648.0f;
      }
    }
    ++v.age;
    if (v.holdFrames != 0 && --v.holdFrames == 0) release(v, v.releaseFrames);
  }

  if (mGain < mGainTarget) {
    mGain += mGainStep;
    if (mGain > mGainTarget) mGain = mGainTarget;
  } else if (mGain > mGainTarget) {
    mGain -= mGainStep;
    if (mGain < mGainTarget) mGain = mGainTarget;
  }
  return softClip(sum * kMixGain) * mGain;
}

void Engine::render(int16_t* out, size_t frames) {
  for (size_t i = 0; i < frames; ++i) out[i] = (int16_t)lrintf(nextSample() * 32767.0f);
}

void Engine::render(float* out, size_t frames) {
  for (size_t i = 0; i < frames; ++i) out[i] = nextSample();
}

}  // namespace Synth
