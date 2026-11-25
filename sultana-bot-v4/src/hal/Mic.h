#pragma once

#include <Arduino.h>

/**
 * @file Mic.h
 * @brief On-board I2S MEMS microphone, 16 kHz mono.
 *
 * Nothing in the firmware listens yet, so the microphone stays off until
 * begin() is called and can be turned off again with end(). While it is
 * running, samples pile up in a small driver buffer (about a quarter of a
 * second) and the oldest are dropped if nobody reads them.
 */
namespace Mic {

static constexpr uint32_t kSampleRate = 16000;

/// Start capturing. Returns false on failure.
bool begin();

/// Stop capturing and release the I2S port.
void end();

/// True between begin() and end().
bool running();

/**
 * Copy up to @p maxSamples signed 16-bit samples into @p out, waiting at
 * most @p timeoutMs for them. Returns how many were written.
 */
size_t read(int16_t* out, size_t maxSamples, uint32_t timeoutMs = 0);

/**
 * Loudness of the next @p windowMs of sound, as RMS on a 0..1 scale
 * (1 = full scale). Blocks for the window. Returns 0 if not running.
 */
float level(uint16_t windowMs = 50);

}  // namespace Mic
