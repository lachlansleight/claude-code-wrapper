#pragma once

/**
 * @file FacePreset.h
 * @brief What a face preset is made of, and the one the robot is using.
 *
 * A preset is a complete face: its emotions, its verbs with their timelines
 * and notes, which verb each trigger plays, its colours and its tuning. The
 * firmware draws whatever preset is active and names nothing in it:
 * emotions, verbs and expressions are indices, and how many there are is
 * known at run time.
 *
 * The built-in preset is compiled in (`BuiltinPreset.generated.h`, written
 * from `bridge-server/presets/builtin.json` by `npm run builtin` there) and
 * is what active() returns until setActive() is given another. Everything reads the tables through active(), so that a preset
 * from elsewhere can take the built-in's place.
 *
 * What a preset cannot change is how a face is drawn: a row's fields are
 * `Face::FieldIndex`, fixed in the firmware. The situations the firmware
 * plays a verb for are fixed too (`VerbSystem::Trigger`); the preset says
 * which verb each one plays.
 */

#include "FacePrimitives.h"

namespace Face {

/// A row of the active preset's expression tables. There is one row for each
/// emotion and one for each verb.
enum class Expression : uint8_t {};

/// Not an expression: past the end of any preset's tables.
inline constexpr Expression kNoExpression = (Expression)0xFF;

}  // namespace Face

namespace EmotionSystem {

/// One of the active preset's emotions, by index.
enum class NamedEmotion : uint8_t {};

/// A corner of the emotion triangulation: an emotion's point.
struct Anchor {
  float v;
  float a;
  NamedEmotion emotion;
};

/// Three anchors, by index.
struct Triangle {
  uint16_t i0;
  uint16_t i1;
  uint16_t i2;
};

}  // namespace EmotionSystem

namespace VerbSystem {

/// One of the active preset's verbs, by index. 0 is "no verb".
enum class Verb : uint8_t { None = 0 };

/**
 * The situations the firmware plays a verb for. The list is the firmware's;
 * which verb each one plays is the preset's (`Preset::triggerVerbs`), and a
 * trigger may play none.
 */
enum class Trigger : uint8_t {
  None = 0,
  Thinking,     ///< A turn started, or a tool finished a moment ago.
  Reading,      ///< A tool that reads is running.
  Writing,      ///< A tool that writes is running.
  Executing,    ///< A shell command is running.
  Straining,    ///< A shell command has been running for a while.
  Asleep,       ///< On start-up, and after a session ends.
  Waking,       ///< A session started, or a turn started while asleep.
  Attention,    ///< The agent says it needs the person.
  Celebrating,  ///< A turn completed.
  Count
};

}  // namespace VerbSystem

namespace FaceConfig {

// ─── Capacity ────────────────────────────────────────────────────────────

/// Most emotions a preset may have.
inline constexpr uint8_t kMaxEmotions = 32;
/// Most verbs a preset may have, not counting "none".
inline constexpr uint8_t kMaxVerbs = 24;
/// Most rows in the expression tables: one per emotion and per verb.
inline constexpr uint8_t kMaxExpressions = kMaxEmotions + kMaxVerbs;

/// Most anchors in the emotion triangulation (there is one per emotion), and
/// most triangles over them.
inline constexpr uint8_t kMaxAnchors = kMaxEmotions;
inline constexpr uint8_t kMaxTriangles = 2 * kMaxEmotions;

/// Longest name of an emotion, verb or expression, in characters.
inline constexpr uint8_t kPresetNameMax = 31;

inline constexpr uint8_t kVerbKeyframeOverridesMax = 32;
inline constexpr uint8_t kVerbKeyframesMax = 16;

inline constexpr uint8_t kSoundMidiMin = 36;
inline constexpr uint8_t kSoundMidiMax = 84;
inline constexpr uint8_t kVerbSoundNotesMax = 48;

// ─── Expressions ─────────────────────────────────────────────────────────

/// `Preset::expressionFlags`: the row belongs to an emotion, not a verb.
inline constexpr uint8_t kExpressionIsEmotion = 0x01;
/// `Preset::expressionFlags`: the face breathes while this row is showing and
/// no verb timeline is driving it.
inline constexpr uint8_t kExpressionBreathes = 0x02;

/// `IdleAnimRow::bob_amplitude_px`: use `FrameAnimConfig::emotion_bob_amp_follow_arm`.
inline constexpr int16_t kBobAmpFollowEmotionArm = (int16_t)(0x8000);

enum class GazeStyle : uint8_t {
  Off = 0,
  IdleRandom,
  Orbit,
  ScanX,
};

/// Blink, gaze and bob for one expression.
struct IdleAnimRow {
  uint16_t blink_period_min_ms;
  uint16_t blink_period_max_ms;
  uint16_t blink_close_ms;
  uint16_t blink_open_ms;
  int16_t bob_amplitude_px;
  GazeStyle gaze_style;
  uint16_t gaze_move_ms;
  int16_t gaze_rand_span_x;
  int16_t gaze_rand_span_y;
  uint32_t gaze_reroll_min_ms;
  uint32_t gaze_reroll_max_ms;
  uint32_t gaze_scan_period_ms;
  int16_t gaze_amp_x;
  int16_t gaze_amp_y;
};

// ─── Emotions ────────────────────────────────────────────────────────────

/// Where an emotion sits: valence in [-1, +1], activation in [0, 1].
struct EmotionPoint {
  float v;
  float a;
};

// ─── Verbs ───────────────────────────────────────────────────────────────

struct KeyframeOverride {
  uint8_t field;
  int16_t targetValue;
  uint8_t strength;
};

struct VerbKeyframe {
  uint32_t time_ms;
  uint8_t override_count;
  KeyframeOverride overrides[kVerbKeyframeOverridesMax];
};

struct VerbTimeline {
  Face::Expression verb;
  uint32_t loop_duration_ms;
  uint8_t keyframe_count;
  VerbKeyframe keyframes[kVerbKeyframesMax];
};

/// Oscillator shape of a note's tone.
enum class SoundWave : uint8_t {
  Sine = 0,
  Triangle,
  Square,
  Saw,
};

/// One note on a verb's timeline. Times in ms, levels in percent. The tone
/// plays at `amplitude`; `noise` above zero adds pitched noise at that
/// level on a second voice.
struct SoundNote {
  uint16_t start_ms;
  uint16_t duration_ms;
  uint8_t midi;
  SoundWave wave;
  uint8_t amplitude;
  uint8_t noise;
  uint16_t attack_ms;
  uint16_t decay_ms;
  uint8_t sustain;
  uint16_t release_ms;
};

/// A verb's notes. `loop` repeats them every `loop_duration_ms` (the
/// verb timeline's loop); otherwise they play once when the verb starts.
struct VerbSound {
  Face::Expression verb;
  uint32_t loop_duration_ms;
  bool loop;
  uint8_t note_count;
  SoundNote notes[kVerbSoundNotesMax];
};

// ─── General ─────────────────────────────────────────────────────────────

struct EmotionSimConfig {
  float tau_ms_activation;
  float tau_ms_valence;
  float tau_ms_raw_follow;
  float snap_hysteresis_dist;
  uint32_t snap_hysteresis_hold_ms;
  float dist_sq_tie_eps;
  float baseline_activation;
};

struct FrameAnimConfig {
  float mood_ring_tau_ms;
  float emotion_geometry_smooth_tau_ms;
  uint32_t tick_interval_ms;
  uint32_t tick_interval_stream_ms;
  uint32_t thinking_flip_dur_ms;
  uint32_t thinking_flip_min_ms;
  uint32_t thinking_flip_max_ms;
  uint32_t progress_fade_ms;
  uint32_t effects_fade_ms;
  uint32_t breath_period_ms;
  float breath_eye_amp_px;
  float breath_mouth_scale;
  int16_t emotion_bob_amp_follow_arm;
  uint16_t default_blink_close_ms;
  uint16_t default_blink_open_ms;
  uint16_t default_gaze_move_ms;
  uint32_t invalid_gaze_reroll_fallback_ms;
};

struct VerbSimConfig {
  uint32_t strain_delay_ms;
  uint32_t default_overlay_duration_ms;
};

struct Rgb {
  uint8_t r;
  uint8_t g;
  uint8_t b;
};

// ─── The preset ──────────────────────────────────────────────────────────

/**
 * One preset, as the firmware reads it. The tables belong to whoever made
 * the preset and outlive it; this only points at them.
 */
struct Preset {
  // Expressions. Each table has `expressionCount` rows.
  uint8_t expressionCount;
  const char* const* expressionNames;  ///< "neutral", "verb_thinking", ...
  const uint8_t* expressionFlags;      ///< `kExpression…` bits.
  const Face::FaceParams* baseTargets; ///< An emotion's face. A verb's row is empty.
  const IdleAnimRow* idleAnim;

  // Emotions. Each table has `emotionCount` entries.
  uint8_t emotionCount;
  const char* const* emotionNames;
  const EmotionPoint* emotionPoints;
  const EmotionSystem::NamedEmotion* pickOrder;  ///< Earlier wins when two are as near.
  const Face::Expression* emotionExpressions;    ///< Each emotion's row.
  EmotionSystem::NamedEmotion restingEmotion;    ///< Where the mood rests.
  uint16_t anchorCount;
  const EmotionSystem::Anchor* anchors;
  uint16_t triangleCount;
  const EmotionSystem::Triangle* triangles;

  // Verbs. `verbCount` counts "none", which is verb 0.
  uint8_t verbCount;
  const char* const* verbSlugs;
  const Face::Expression* verbExpressions;  ///< Each verb's row.
  uint8_t verbTimelineCount;
  const VerbTimeline* verbTimelines;
  uint8_t verbSoundCount;
  const VerbSound* verbSounds;
  const VerbSystem::Verb* triggerVerbs;  ///< `Trigger::Count` entries.

  // General.
  EmotionSimConfig emotionSim;
  FrameAnimConfig frameAnim;
  VerbSimConfig verbSim;
  Rgb background;
  Rgb foreground;
};

/// The preset compiled into this firmware.
const Preset& builtin();

/// The preset in use.
const Preset& active();

/**
 * Use @p preset from now on; nullptr goes back to the built-in. The preset
 * and the tables it points at must stay alive for as long as it is active.
 *
 * Nothing is restarted here. VerbSystem, EmotionSystem and the face all
 * hold indices into the preset that was active when they began, so the
 * caller starts them again (as setup() does) before the next loop.
 */
void setActive(const Preset* preset);

// ─── Looking things up in the active preset ──────────────────────────────

/// The resting emotion's row: what shows when there is nothing else to go on.
inline Face::Expression restingExpression() {
  const Preset& p = active();
  return p.emotionExpressions[(uint8_t)p.restingEmotion];
}

inline Face::Expression expressionForNamedEmotion(EmotionSystem::NamedEmotion e) {
  const Preset& p = active();
  const uint8_t idx = (uint8_t)e;
  if (idx >= p.emotionCount) return restingExpression();
  return p.emotionExpressions[idx];
}

inline Face::Expression expressionForVerb(VerbSystem::Verb v) {
  const Preset& p = active();
  const uint8_t idx = (uint8_t)v;
  if (idx >= p.verbCount) return restingExpression();
  return p.verbExpressions[idx];
}

/// The verb @p t plays in the active preset; None if it plays nothing.
inline VerbSystem::Verb verbForTrigger(VerbSystem::Trigger t) {
  const uint8_t idx = (uint8_t)t;
  if (idx >= (uint8_t)VerbSystem::Trigger::Count) return VerbSystem::Verb::None;
  return active().triggerVerbs[idx];
}

/// The first trigger that plays @p v, or None if no trigger does.
inline VerbSystem::Trigger triggerForVerb(VerbSystem::Verb v) {
  if (v == VerbSystem::Verb::None) return VerbSystem::Trigger::None;
  const Preset& p = active();
  for (uint8_t i = 1; i < (uint8_t)VerbSystem::Trigger::Count; ++i) {
    if (p.triggerVerbs[i] == v) return (VerbSystem::Trigger)i;
  }
  return VerbSystem::Trigger::None;
}

/// `kExpression…` bits of @p e; 0 for a row the preset doesn't have.
inline uint8_t expressionFlags(Face::Expression e) {
  const Preset& p = active();
  const uint8_t idx = (uint8_t)e;
  if (idx >= p.expressionCount) return 0;
  return p.expressionFlags[idx];
}

// Stable strings, for the debug display, the bridge and the logs.

inline const char* emotionName(EmotionSystem::NamedEmotion e) {
  const Preset& p = active();
  const uint8_t idx = (uint8_t)e;
  if (idx >= p.emotionCount) return "?";
  return p.emotionNames[idx];
}

inline const char* expressionName(Face::Expression e) {
  const Preset& p = active();
  const uint8_t idx = (uint8_t)e;
  if (idx >= p.expressionCount) return "?";
  return p.expressionNames[idx];
}

}  // namespace FaceConfig

namespace Face {

/// True for expressions driven by the continuous (v, a) emotion layer.
inline bool isEmotionExpression(Expression s) {
  return (FaceConfig::expressionFlags(s) & FaceConfig::kExpressionIsEmotion) != 0;
}

}  // namespace Face
