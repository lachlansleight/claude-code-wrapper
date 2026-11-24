#pragma once

#include <Arduino.h>

/**
 * @file Sound.h
 * @brief Beeps and pips through the on-board speaker amplifier.
 *
 * Tones are synthesised as sine waves with a short fade at each end (so
 * they do not click) and streamed to the PCM5101 DAC over I2S by a small
 * background task. Every call returns immediately.
 *
 * Starting a new sound cuts off whatever is playing. Loudness is the
 * product of setVolume() and the volume pot on the board.
 */
namespace Sound {

/// One step of a tune. A frequency of 0 is a rest.
struct Note {
  uint16_t freqHz;
  uint16_t durationMs;
};

/// Longest tune play() accepts; extra notes are dropped.
static constexpr size_t kMaxNotes = 16;

/// Start the I2S output and the synth task. Returns false on failure.
bool begin();

/// True once begin() has succeeded.
bool ready();

/// Software volume, 0..100 (default 50). Applies from the next audio block.
void setVolume(uint8_t pct);
uint8_t volume();

/// Play one tone.
void beep(uint16_t freqHz, uint16_t durationMs);

/// A very short, high blip.
void pip();

/// Play up to kMaxNotes notes back to back. The notes are copied.
void play(const Note* notes, size_t count);

/// Silence whatever is playing.
void stop();

/// True while a tune is still sounding.
bool isPlaying();

}  // namespace Sound
