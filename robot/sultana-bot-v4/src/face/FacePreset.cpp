#include "FacePreset.h"

#include "BuiltinPreset.generated.h"

namespace FaceConfig {

namespace {

template <typename T, size_t N>
constexpr size_t countOf(const T (&)[N]) {
  return N;
}

// The built-in tables must describe one preset: every per-expression table
// the same length, every per-emotion table the same length, and all of it
// within what the firmware has room for.
static_assert(countOf(Builtin::kExpressionNames) <= kMaxExpressions, "too many expressions");
static_assert(countOf(Builtin::kExpressionFlags) == countOf(Builtin::kExpressionNames),
              "kExpressionFlags needs a row per expression");
static_assert(countOf(Builtin::kBaseTargets) == countOf(Builtin::kExpressionNames),
              "kBaseTargets needs a row per expression");
static_assert(countOf(Builtin::kIdleAnim) == countOf(Builtin::kExpressionNames),
              "kIdleAnim needs a row per expression");

static_assert(countOf(Builtin::kEmotionNames) <= kMaxEmotions, "too many emotions");
static_assert(countOf(Builtin::kEmotionPoints) == countOf(Builtin::kEmotionNames),
              "kEmotionPoints needs an entry per emotion");
static_assert(countOf(Builtin::kPickOrder) == countOf(Builtin::kEmotionNames),
              "kPickOrder needs an entry per emotion");
static_assert(countOf(Builtin::kEmotionExpressions) == countOf(Builtin::kEmotionNames),
              "kEmotionExpressions needs an entry per emotion");
static_assert((size_t)Builtin::kRestingEmotion < countOf(Builtin::kEmotionNames),
              "kRestingEmotion is not one of the emotions");

static_assert(countOf(Builtin::kVerbSlugs) <= (size_t)kMaxVerbs + 1, "too many verbs");
static_assert(countOf(Builtin::kVerbExpressions) == countOf(Builtin::kVerbSlugs),
              "kVerbExpressions needs an entry per verb");
static_assert(countOf(Builtin::kVerbTimelines) <= kMaxVerbs, "too many verb timelines");
static_assert(countOf(Builtin::kVerbSounds) <= kMaxVerbs, "too many verb sounds");
static_assert(countOf(Builtin::kTriggerVerbs) == (size_t)VerbSystem::Trigger::Count,
              "kTriggerVerbs needs an entry per trigger");

constexpr Preset kBuiltin = {
    (uint8_t)countOf(Builtin::kExpressionNames),
    Builtin::kExpressionNames,
    Builtin::kExpressionFlags,
    Builtin::kBaseTargets,
    Builtin::kIdleAnim,

    (uint8_t)countOf(Builtin::kEmotionNames),
    Builtin::kEmotionNames,
    Builtin::kEmotionPoints,
    Builtin::kPickOrder,
    Builtin::kEmotionExpressions,
    Builtin::kRestingEmotion,
    (uint16_t)countOf(Builtin::kAnchors),
    Builtin::kAnchors,
    (uint16_t)countOf(Builtin::kTriangles),
    Builtin::kTriangles,

    (uint8_t)countOf(Builtin::kVerbSlugs),
    Builtin::kVerbSlugs,
    Builtin::kVerbExpressions,
    (uint8_t)countOf(Builtin::kVerbTimelines),
    Builtin::kVerbTimelines,
    (uint8_t)countOf(Builtin::kVerbSounds),
    Builtin::kVerbSounds,
    Builtin::kTriggerVerbs,

    Builtin::kEmotionSim,
    Builtin::kFrameAnim,
    Builtin::kVerbSim,
    Builtin::kBackground,
    Builtin::kForeground,
};

const Preset* sActive = &kBuiltin;

}  // namespace

const Preset& builtin() { return kBuiltin; }

const Preset& active() { return *sActive; }

void setActive(const Preset* preset) { sActive = preset ? preset : &kBuiltin; }

}  // namespace FaceConfig
