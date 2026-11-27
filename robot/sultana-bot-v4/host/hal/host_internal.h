#pragma once
// Glue between the host HAL files and host/core/sultana_core.cpp.

#include <ArduinoJson.h>
#include <stddef.h>
#include <stdint.h>

namespace SultanaHost {

// Display_host.cpp
const uint16_t* pushedFrame();  // last frame passed to Display::pushFrame()
uint32_t pushCount();

// Bridge_host.cpp
void setConnected(bool connected);
void deliver(JsonDocument& doc);

// Sound_host.cpp
struct SoundCounts {
  uint32_t notesOn;   // Sound::noteOn calls (one per voice asked for)
  uint32_t notesOff;  // Sound::noteOff calls
  uint32_t allOff;    // Sound::allNotesOff calls
};
void setAudioOutput(bool enabled, float sampleRate);
void renderAudio(float* out, size_t frames);  // may be called from an audio thread
SoundCounts soundCounts();  // since the last Sound::begin()

// sultana_core.cpp
bool send(const char* json);

}  // namespace SultanaHost
