#pragma once

#include <Arduino.h>

#include "../audio/Synth.h"

/**
 * @file Sound.h
 * @brief The speaker: a four-voice synth streamed to the on-board amplifier.
 *
 * Notes are synthesised by a Synth::Engine and streamed to the PCM5101 DAC
 * over I2S by a small background task. Every call returns immediately; the
 * task picks the request up at its next block of samples (a few
 * milliseconds).
 *
 * Loudness is the product of setVolume(), setMuted() and the volume pot on
 * the board. Volume and mute are the caller's to remember (Settings holds
 * them; app/VerbSound applies them at boot).
 */
namespace Sound {

/// Tag used by beep() and pip(), so they never collide with a verb's notes.
static constexpr uint16_t kBeepTag = 0xFFFF;

/// Start the I2S output and the synth task. Returns false on failure.
bool begin();

/// True once begin() has succeeded.
bool ready();

/// Software volume, 0..100 (default 50).
void setVolume(uint8_t pct);
uint8_t volume();

/// Mute without forgetting the volume. Notes still run, silently.
void setMuted(bool muted);
bool muted();

/**
 * Start a note on a free voice (see Synth::Engine::noteOn). @p tag names it
 * for noteOff(). With @p holdMs above zero it releases by itself.
 */
void noteOn(const Synth::NoteParams& params, uint16_t tag, uint32_t holdMs = 0);

/// Release the voices started with @p tag.
void noteOff(uint16_t tag);

/// Release everything, each voice over its own release time.
void allNotesOff();

/// Play one sine tone.
void beep(uint16_t freqHz, uint16_t durationMs);

/// A very short, high blip.
void pip();

/// True while any voice is still sounding.
bool isPlaying();

}  // namespace Sound
