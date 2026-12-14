#pragma once

#include <Arduino.h>

#include "../face/FacePreset.h"
#include "../face/SceneTypes.h"

/**
 * @file VerbSound.h
 * @brief Plays each verb's notes, in step with its face animation.
 *
 * A verb's notes (the active preset's `verbSounds`, drawn in the face editor's
 * piano roll) sit on the same timeline as its keyframes. Every loop this
 * module is told where that timeline is and starts or stops whichever notes
 * the playhead crossed since the last loop, so sound and face cannot drift:
 * a note is never earlier than its place on the timeline, and at most one
 * loop late. Envelopes run from that moment at audio rate, inside the synth.
 *
 * A verb whose sound does not loop plays it once, each time the verb starts
 * (setting a verb that is already current restarts it, and its sound). When
 * the verb changes, sounding notes are released, not cut.
 *
 * This module also owns the speaker's volume and mute: it applies the
 * stored settings at boot and takes changes from the bridge
 * (`config_change` with `sound_volume` / `sound_muted`).
 */
namespace VerbSound {

/// Apply the stored volume and mute and listen for changes. Call once in
/// setup(), after Settings::begin() and Sound::begin().
void begin();

/// Follow the verb the face is showing. Call once per loop, after
/// SceneContextFill::fill().
void tick(const Face::SceneContext& ctx);

/**
 * The step tick() takes, exposed for tests: follow @p sound (nullptr for
 * none) with its timeline at @p timeMs since the verb started.
 */
void follow(const FaceConfig::VerbSound* sound, uint32_t timeMs);

/// Set and remember the volume (0..100), or mute.
void setVolume(uint8_t pct);
void setMuted(bool muted);

}  // namespace VerbSound
