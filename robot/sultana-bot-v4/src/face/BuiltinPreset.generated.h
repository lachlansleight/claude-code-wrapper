#pragma once

/**
 * @file BuiltinPreset.generated.h
 * @brief The built-in face preset's data. GENERATED from
 *        bridge-server/presets/builtin.json (`npm run builtin` in
 *        bridge-server): do not edit by hand.
 *
 * Data only: the types, the capacities and the `Preset` these tables are
 * gathered into are in `FacePreset.h`. Included by `FacePreset.cpp` and
 * nowhere else; everything else reads the tables through
 * `FaceConfig::active()`.
 */

#include "FacePreset.h"

namespace FaceConfig {
namespace Builtin {

#define PRESET_EXPR(I) ((Face::Expression)(I))
#define PRESET_EMOTION(I) ((EmotionSystem::NamedEmotion)(I))
#define PRESET_VERB(I) ((VerbSystem::Verb)(I))

// ─── Expressions: one row per emotion and per verb ───────────────────────

static constexpr const char* kExpressionNames[] = {
    "neutral", "happy", "excited", "joyful", "sad", "verb_thinking",
    "verb_reading", "verb_writing", "verb_executing", "verb_straining", "verb_sleeping", "verb_waking",
    "verb_attracting_attention", "sleepy", "distressed", "blissed", "depressed", "shocked",
    "disappointed", "gleeful", "frustrated", "verb_celebrating",
};

static constexpr uint8_t kExpressionFlags[] = {
    kExpressionIsEmotion | kExpressionBreathes,  // Neutral
    kExpressionIsEmotion | kExpressionBreathes,  // Happy
    kExpressionIsEmotion | kExpressionBreathes,  // Excited
    kExpressionIsEmotion,  // Joyful
    kExpressionIsEmotion | kExpressionBreathes,  // Sad
    kExpressionBreathes,  // VerbThinking
    kExpressionBreathes,  // VerbReading
    kExpressionBreathes,  // VerbWriting
    kExpressionBreathes,  // VerbExecuting
    kExpressionBreathes,  // VerbStraining
    kExpressionBreathes,  // VerbSleeping
    kExpressionBreathes,  // VerbWaking
    kExpressionBreathes,  // VerbAttractingAttention
    kExpressionIsEmotion | kExpressionBreathes,  // Sleepy
    kExpressionIsEmotion | kExpressionBreathes,  // Distressed
    kExpressionIsEmotion | kExpressionBreathes,  // Blissed
    kExpressionIsEmotion | kExpressionBreathes,  // Depressed
    kExpressionIsEmotion | kExpressionBreathes,  // Shocked
    kExpressionIsEmotion | kExpressionBreathes,  // Disappointed
    kExpressionIsEmotion,  // Gleeful
    kExpressionIsEmotion | kExpressionBreathes,  // Frustrated
    kExpressionBreathes,  // VerbCelebrating
};

#define FACE_P(V, S) ::Face::ParamI16{ (int16_t)(V), (uint8_t)(S) }
#define FACE_PZ ::Face::ParamI16{ 0, 0 }
#define FACE_ROW_EMPTY \
  { \
    FACE_PZ, FACE_PZ, FACE_PZ, FACE_PZ, FACE_PZ, FACE_PZ, FACE_PZ, FACE_PZ, FACE_PZ, FACE_PZ, \
    FACE_PZ, FACE_PZ, FACE_PZ, FACE_PZ, FACE_PZ, FACE_PZ, FACE_PZ, FACE_PZ, FACE_PZ, FACE_PZ, \
    FACE_PZ, FACE_PZ, FACE_PZ, FACE_PZ, FACE_PZ, FACE_PZ, FACE_PZ, FACE_PZ, FACE_PZ, FACE_PZ, \
    FACE_PZ, FACE_PZ \
  }
static constexpr Face::FaceParams kBaseTargets[] = {
    /* Neutral */          { FACE_P(3, 100), FACE_P(30, 100), FACE_P(26, 100), FACE_P(0, 100), FACE_P(3, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(3, 100), FACE_P(15, 100),
                              FACE_P(2, 100), FACE_P(15, 100), FACE_P(1, 100), FACE_P(0, 100), FACE_P(3, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100),
                              FACE_P(0, 100), FACE_P(3, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(-15, 100), FACE_P(-13, 100), FACE_P(1650, 100), FACE_P(8700, 100),
                              FACE_P(300, 50), FACE_P(0, 50), FACE_P(200, 50), FACE_P(0, 50) },
    /* Happy */            { FACE_P(7, 100), FACE_P(30, 100), FACE_P(23, 100), FACE_P(0, 100), FACE_P(3, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(5, 100), FACE_P(16, 100),
                              FACE_P(2, 100), FACE_P(24, 100), FACE_P(2, 100), FACE_P(+20, 100), FACE_P(3, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100),
                              FACE_P(0, 100), FACE_P(7, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(-23, 100), FACE_P(-7, 100), FACE_P(1500, 100), FACE_P(500, 100),
                              FACE_P(300, 50), FACE_P(0, 50), FACE_P(200, 50), FACE_P(0, 50) },
    /* Excited */          { FACE_P(-1, 100), FACE_P(29, 100), FACE_P(28, 100), FACE_P(0, 100), FACE_P(3, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(17, 100),
                              FACE_P(3, 100), FACE_P(27, 100), FACE_P(2, 100), FACE_P(+48, 100), FACE_P(3, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100),
                              FACE_P(0, 100), FACE_P(3, 100), FACE_P(40, 100), FACE_P(252, 100), FACE_P(79, 100), FACE_P(-15, 100), FACE_P(-5, 100), FACE_P(1000, 100), FACE_P(0, 100),
                              FACE_P(300, 50), FACE_P(0, 50), FACE_P(200, 50), FACE_P(0, 50) },
    /* Joyful */           { FACE_P(-11, 100), FACE_P(20, 100), FACE_P(2, 100), FACE_P(-64, 100), FACE_P(4, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(14, 100),
                              FACE_P(2, 100), FACE_P(37, 100), FACE_P(14, 100), FACE_P(+69, 100), FACE_P(4, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100),
                              FACE_P(0, 100), FACE_P(-13, 100), FACE_P(255, 100), FACE_P(228, 100), FACE_P(38, 100), FACE_P(10, 100), FACE_P(25, 100), FACE_P(900, 100), FACE_P(200, 100),
                              FACE_P(300, 50), FACE_P(0, 50), FACE_P(200, 50), FACE_P(0, 50) },
    /* Sad */              { FACE_P(7, 100), FACE_P(28, 100), FACE_P(15, 100), FACE_P(0, 100), FACE_P(3, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(3, 100), FACE_P(11, 100),
                              FACE_P(-6, 100), FACE_P(20, 100), FACE_P(1, 100), FACE_P(-14, 100), FACE_P(3, 100), FACE_P(0, 100), FACE_P(1, 100), FACE_P(3, 100),
                              FACE_P(0, 100), FACE_P(6, 100), FACE_P(4, 100), FACE_P(1, 100), FACE_P(3, 100), FACE_P(-25, 100), FACE_P(-15, 100), FACE_P(2000, 100), FACE_P(1000, 100),
                              FACE_P(300, 50), FACE_P(0, 50), FACE_P(200, 50), FACE_P(0, 50) },
    /* VerbThinking */ FACE_ROW_EMPTY,
    /* VerbReading */ FACE_ROW_EMPTY,
    /* VerbWriting */ FACE_ROW_EMPTY,
    /* VerbExecuting */ FACE_ROW_EMPTY,
    /* VerbStraining */ FACE_ROW_EMPTY,
    /* VerbSleeping */ FACE_ROW_EMPTY,
    /* VerbWaking */ FACE_ROW_EMPTY,
    /* VerbAttractingAttention */ FACE_ROW_EMPTY,
    /* Sleepy */           { FACE_P(15, 100), FACE_P(28, 100), FACE_P(17, 100), FACE_P(+24, 100), FACE_P(3, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(-13, 100), FACE_P(15, 100),
                              FACE_P(2, 100), FACE_P(13, 100), FACE_P(2, 100), FACE_P(+8, 100), FACE_P(3, 100), FACE_P(0, 100), FACE_P(17, 100), FACE_P(90, 100),
                              FACE_P(0, 100), FACE_P(13, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(-25, 100), FACE_P(-20, 100), FACE_P(3000, 100), FACE_P(6000, 100),
                              FACE_P(300, 50), FACE_P(0, 50), FACE_P(200, 50), FACE_P(0, 50) },
    /* Distressed */       { FACE_P(5, 100), FACE_P(30, 100), FACE_P(30, 100), FACE_P(0, 100), FACE_P(3, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(7, 100), FACE_P(10, 100),
                              FACE_P(-5, 100), FACE_P(24, 100), FACE_P(5, 100), FACE_P(-46, 100), FACE_P(3, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100),
                              FACE_P(0, 100), FACE_P(-17, 100), FACE_P(255, 100), FACE_P(48, 100), FACE_P(24, 100), FACE_P(-15, 100), FACE_P(-5, 100), FACE_P(1000, 100), FACE_P(0, 100),
                              FACE_P(300, 50), FACE_P(0, 50), FACE_P(200, 50), FACE_P(0, 50) },
    /* Blissed */          { FACE_P(4, 100), FACE_P(20, 100), FACE_P(0, 100), FACE_P(+24, 100), FACE_P(3, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(15, 100),
                              FACE_P(8, 100), FACE_P(26, 100), FACE_P(6, 100), FACE_P(+29, 100), FACE_P(3, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100),
                              FACE_P(0, 100), FACE_P(7, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(-25, 100), FACE_P(-20, 100), FACE_P(3000, 100), FACE_P(6000, 100),
                              FACE_P(300, 50), FACE_P(0, 50), FACE_P(200, 50), FACE_P(0, 50) },
    /* Depressed */        { FACE_P(23, 100), FACE_P(30, 100), FACE_P(8, 100), FACE_P(+74, 100), FACE_P(3, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(-2, 100), FACE_P(6, 100),
                              FACE_P(4, 100), FACE_P(13, 100), FACE_P(0, 100), FACE_P(-11, 100), FACE_P(3, 100), FACE_P(0, 100), FACE_P(17, 100), FACE_P(90, 100),
                              FACE_P(0, 100), FACE_P(9, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(-25, 100), FACE_P(-20, 100), FACE_P(3000, 100), FACE_P(6000, 100),
                              FACE_P(300, 50), FACE_P(0, 50), FACE_P(200, 50), FACE_P(0, 50) },
    /* Shocked */          { FACE_P(2, 100), FACE_P(30, 100), FACE_P(37, 100), FACE_P(0, 100), FACE_P(3, 100), FACE_P(1, 100), FACE_P(85, 100), FACE_P(720, 100), FACE_P(0, 100), FACE_P(3, 100), FACE_P(9, 100),
                              FACE_P(15, 100), FACE_P(17, 100), FACE_P(13, 100), FACE_P(0, 100), FACE_P(1, 100), FACE_P(2, 100), FACE_P(49, 100), FACE_P(720, 100),
                              FACE_P(0, 100), FACE_P(0, 100), FACE_P(255, 100), FACE_P(255, 100), FACE_P(255, 100), FACE_P(21, 100), FACE_P(30, 100), FACE_P(600, 100), FACE_P(0, 100),
                              FACE_P(300, 50), FACE_P(0, 50), FACE_P(200, 50), FACE_P(0, 50) },
    /* Disappointed */     { FACE_P(5, 100), FACE_P(21, 100), FACE_P(0, 100), FACE_P(+27, 100), FACE_P(3, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(3, 100), FACE_P(8, 100),
                              FACE_P(-15, 100), FACE_P(25, 100), FACE_P(2, 100), FACE_P(-21, 100), FACE_P(3, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(2, 100),
                              FACE_P(0, 100), FACE_P(0, 100), FACE_P(225, 100), FACE_P(53, 100), FACE_P(93, 100), FACE_P(-23, 100), FACE_P(-7, 100), FACE_P(1500, 100), FACE_P(500, 100),
                              FACE_P(300, 50), FACE_P(0, 50), FACE_P(200, 50), FACE_P(0, 50) },
    /* Gleeful */          { FACE_P(-10, 100), FACE_P(27, 100), FACE_P(13, 100), FACE_P(-137, 100), FACE_P(3, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(1, 100), FACE_P(0, 100), FACE_P(1, 100), FACE_P(14, 100),
                              FACE_P(-17, 100), FACE_P(27, 100), FACE_P(7, 100), FACE_P(+61, 100), FACE_P(3, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(1, 100),
                              FACE_P(0, 100), FACE_P(2, 100), FACE_P(39, 100), FACE_P(248, 100), FACE_P(78, 100), FACE_P(10, 100), FACE_P(25, 100), FACE_P(900, 100), FACE_P(200, 100),
                              FACE_P(300, 50), FACE_P(0, 50), FACE_P(200, 50), FACE_P(0, 50) },
    /* Frustrated */       { FACE_P(1, 100), FACE_P(30, 100), FACE_P(22, 100), FACE_P(0, 100), FACE_P(3, 100), FACE_P(0, 100), FACE_P(1, 100), FACE_P(5, 100), FACE_P(0, 100), FACE_P(-3, 100), FACE_P(10, 100),
                              FACE_P(0, 100), FACE_P(18, 100), FACE_P(0, 100), FACE_P(0, 100), FACE_P(3, 100), FACE_P(4, 100), FACE_P(96, 100), FACE_P(348, 100),
                              FACE_P(0, 100), FACE_P(1, 100), FACE_P(212, 100), FACE_P(75, 100), FACE_P(212, 100), FACE_P(-19, 100), FACE_P(-12, 100), FACE_P(1100, 100), FACE_P(1750, 100),
                              FACE_P(300, 50), FACE_P(0, 50), FACE_P(200, 50), FACE_P(0, 50) },
    /* VerbCelebrating */ FACE_ROW_EMPTY,
};
#undef FACE_ROW_EMPTY
#undef FACE_PZ
#undef FACE_P

static constexpr IdleAnimRow kIdleAnim[] = {
    /* Neutral */ {4000, 6499, 80, 130, kBobAmpFollowEmotionArm, GazeStyle::IdleRandom, 200, 15, 10, 1000, 10000, 0, 0, 0},
    /* Happy */ {3000, 4499, 80, 130, kBobAmpFollowEmotionArm, GazeStyle::ScanX, 0, 0, 0, 0, 0, 5500, 2, 0},
    /* Excited */ {2500, 3999, 80, 130, kBobAmpFollowEmotionArm, GazeStyle::Orbit, 0, 0, 0, 0, 0, 3500, 3, 2},
    /* Joyful */ {0, 0, 80, 130, kBobAmpFollowEmotionArm, GazeStyle::Off, 0, 0, 0, 0, 0, 0, 0, 0},
    /* Sad */ {0, 0, 80, 130, kBobAmpFollowEmotionArm, GazeStyle::Off, 0, 0, 0, 0, 0, 0, 0, 0},
    /* VerbThinking */ {2000, 3499, 80, 130, 0, GazeStyle::Orbit, 0, 0, 0, 0, 0, 900, 2, 2},
    /* VerbReading */ {4000, 5999, 80, 130, 0, GazeStyle::ScanX, 0, 0, 0, 0, 0, 1300, 6, 0},
    /* VerbWriting */ {3500, 5499, 80, 130, 0, GazeStyle::ScanX, 0, 0, 0, 0, 0, 2200, 2, 0},
    /* VerbExecuting */ {4500, 6999, 80, 130, 5, GazeStyle::ScanX, 0, 0, 0, 0, 0, 2500, 1, 0},
    /* VerbStraining */ {4500, 6999, 80, 130, 5, GazeStyle::ScanX, 0, 0, 0, 0, 0, 2500, 1, 0},
    /* VerbSleeping */ {0, 0, 80, 130, 10, GazeStyle::Off, 0, 0, 0, 0, 0, 0, 0, 0},
    /* VerbWaking */ {0, 0, 80, 130, 0, GazeStyle::Off, 0, 0, 0, 0, 0, 0, 0, 0},
    /* VerbAttractingAttention */ {0, 0, 80, 130, 0, GazeStyle::Off, 0, 0, 0, 0, 0, 0, 0, 0},
    /* Sleepy */ {5000, 7999, 80, 130, kBobAmpFollowEmotionArm, GazeStyle::Off, 0, 0, 0, 0, 0, 0, 0, 0},
    /* Distressed */ {2000, 3999, 80, 130, kBobAmpFollowEmotionArm, GazeStyle::Off, 0, 0, 0, 0, 0, 0, 0, 0},
    /* Blissed */ {3500, 5499, 80, 130, kBobAmpFollowEmotionArm, GazeStyle::Off, 0, 0, 0, 0, 0, 0, 0, 0},
    /* Depressed */ {2000, 3999, 80, 130, kBobAmpFollowEmotionArm, GazeStyle::Off, 0, 0, 0, 0, 0, 0, 0, 0},
    /* Shocked */ {2000, 3999, 80, 130, kBobAmpFollowEmotionArm, GazeStyle::Off, 0, 0, 0, 0, 0, 0, 0, 0},
    /* Disappointed */ {2000, 3999, 80, 130, kBobAmpFollowEmotionArm, GazeStyle::Off, 0, 0, 0, 0, 0, 0, 0, 0},
    /* Gleeful */ {2200, 3799, 80, 130, kBobAmpFollowEmotionArm, GazeStyle::Off, 0, 0, 0, 0, 0, 0, 0, 0},
    /* Frustrated */ {1800, 3199, 80, 130, kBobAmpFollowEmotionArm, GazeStyle::Off, 0, 0, 0, 0, 0, 0, 0, 0},
    /* VerbCelebrating */ {2000, 3499, 80, 130, 0, GazeStyle::Orbit, 0, 0, 0, 0, 0, 900, 2, 2},
};

// ─── Emotions ────────────────────────────────────────────────────────────

static constexpr const char* kEmotionNames[] = {
    "neutral", "happy", "excited", "joyful", "sad", "sleepy",
    "distressed", "blissed", "depressed", "shocked", "disappointed", "gleeful",
    "frustrated",
};

static constexpr EmotionPoint kEmotionPoints[] = {
    {+0.0f, +0.499097f},  // neutral
    {+0.5f, +0.5f},  // happy
    {+1.0f, +0.6f},  // excited
    {+1.0f, +1.0f},  // joyful
    {-0.534682f, +0.496207f},  // sad
    {-0.2f, +0.0f},  // sleepy
    {-1.0f, +1.0f},  // distressed
    {+1.0f, +0.0f},  // blissed
    {-1.0f, +0.0f},  // depressed
    {-0.3f, +1.0f},  // shocked
    {-1.0f, +0.312681f},  // disappointed
    {+0.6f, +1.0f},  // gleeful
    {-0.693642f, +0.766438f},  // frustrated
};

/// When two emotions are as near as each other, the earlier one here wins.
static constexpr EmotionSystem::NamedEmotion kPickOrder[] = {
    PRESET_EMOTION(11) /* gleeful */,
    PRESET_EMOTION(5) /* sleepy */,
    PRESET_EMOTION(6) /* distressed */,
    PRESET_EMOTION(12) /* frustrated */,
    PRESET_EMOTION(9) /* shocked */,
    PRESET_EMOTION(7) /* blissed */,
    PRESET_EMOTION(8) /* depressed */,
    PRESET_EMOTION(10) /* disappointed */,
    PRESET_EMOTION(0) /* neutral */,
    PRESET_EMOTION(1) /* happy */,
    PRESET_EMOTION(2) /* excited */,
    PRESET_EMOTION(3) /* joyful */,
    PRESET_EMOTION(4) /* sad */,
};

/// Each emotion's row in the expression tables.
static constexpr Face::Expression kEmotionExpressions[] = {
    PRESET_EXPR(0),  // neutral
    PRESET_EXPR(1),  // happy
    PRESET_EXPR(2),  // excited
    PRESET_EXPR(3),  // joyful
    PRESET_EXPR(4),  // sad
    PRESET_EXPR(13),  // sleepy
    PRESET_EXPR(14),  // distressed
    PRESET_EXPR(15),  // blissed
    PRESET_EXPR(16),  // depressed
    PRESET_EXPR(17),  // shocked
    PRESET_EXPR(18),  // disappointed
    PRESET_EXPR(19),  // gleeful
    PRESET_EXPR(20),  // frustrated
};

/// The emotion the mood rests at.
static constexpr EmotionSystem::NamedEmotion kRestingEmotion = PRESET_EMOTION(0) /* neutral */;

// Delaunay triangulation of the emotion points, for blending between them.
static constexpr EmotionSystem::Anchor kAnchors[] = {
    {+0.0f, +0.499097f, PRESET_EMOTION(0) /* neutral */},
    {+0.5f, +0.5f, PRESET_EMOTION(1) /* happy */},
    {+1.0f, +0.6f, PRESET_EMOTION(2) /* excited */},
    {+1.0f, +1.0f, PRESET_EMOTION(3) /* joyful */},
    {-0.534682f, +0.496207f, PRESET_EMOTION(4) /* sad */},
    {-0.2f, +0.0f, PRESET_EMOTION(5) /* sleepy */},
    {-1.0f, +1.0f, PRESET_EMOTION(6) /* distressed */},
    {+1.0f, +0.0f, PRESET_EMOTION(7) /* blissed */},
    {-1.0f, +0.0f, PRESET_EMOTION(8) /* depressed */},
    {-0.3f, +1.0f, PRESET_EMOTION(9) /* shocked */},
    {-1.0f, +0.312681f, PRESET_EMOTION(10) /* disappointed */},
    {+0.6f, +1.0f, PRESET_EMOTION(11) /* gleeful */},
    {-0.693642f, +0.766438f, PRESET_EMOTION(12) /* frustrated */},
};

static constexpr EmotionSystem::Triangle kTriangles[] = {
    {0, 11, 1},
    {0, 9, 11},
    {11, 2, 1},
    {3, 2, 11},
    {5, 4, 0},
    {0, 4, 9},
    {1, 5, 0},
    {7, 5, 1},
    {4, 12, 9},
    {2, 7, 1},
    {12, 6, 9},
    {10, 6, 12},
    {10, 12, 4},
    {8, 10, 4},
    {5, 8, 4},
};

// ─── Verbs (index 0 is "none") ───────────────────────────────────────────

static constexpr const char* kVerbSlugs[] = {
    "none", "thinking", "reading", "writing", "executing",
    "straining", "sleeping", "waking", "attracting_attention", "celebrating",
};

static constexpr Face::Expression kVerbExpressions[] = {
    PRESET_EXPR(0),  // none: the resting emotion's row, never drawn as a verb
    PRESET_EXPR(5),  // thinking
    PRESET_EXPR(6),  // reading
    PRESET_EXPR(7),  // writing
    PRESET_EXPR(8),  // executing
    PRESET_EXPR(9),  // straining
    PRESET_EXPR(10),  // sleeping
    PRESET_EXPR(11),  // waking
    PRESET_EXPR(12),  // attracting_attention
    PRESET_EXPR(21),  // celebrating
};

#define KO(F, V, S) KeyframeOverride{(uint8_t)(F), (int16_t)(V), (uint8_t)(S)}
static constexpr VerbTimeline kVerbTimelines[] = {
    {PRESET_EXPR(5) /* VerbThinking */,
     7000u,
     5u,
     {
         {
             0u,
             20u,
             {
             KO(Face::FieldIndex::EyeRx, 28, 75),
             KO(Face::FieldIndex::EyeOpenAmt, 26, 75),
             KO(Face::FieldIndex::EyeArcAmt, 0, 75),
             KO(Face::FieldIndex::PupilDy, -8, 100),
             KO(Face::FieldIndex::PupilR, 15, 75),
             KO(Face::FieldIndex::MouthRx, 12, 75),
             KO(Face::FieldIndex::MouthOpenAmt, 1, 75),
             KO(Face::FieldIndex::MouthArcAmt, 15, 75),
             KO(Face::FieldIndex::RingR, 36, 100),
             KO(Face::FieldIndex::RingG, 56, 100),
             KO(Face::FieldIndex::RingB, 120, 100),
             KO(Face::FieldIndex::ArmMaxDeg, -11, 100),
             KO(Face::FieldIndex::ArmMinDeg, -22, 100),
             KO(Face::FieldIndex::ArmIntervalMs, 0, 100),
             KO(Face::FieldIndex::LedBrightness, 300, 100),
             KO(Face::FieldIndex::LedSpotBrightness, 0, 100),
             KO(Face::FieldIndex::LedSpotSize, 200, 100),
             KO(Face::FieldIndex::LedSpotPos, 0, 100),
             KO(Face::FieldIndex::PupilDx, 9, 100),
             KO(Face::FieldIndex::FaceRot, -12, 100),
             },
         },
         {
             3000u,
             2u,
             {
             KO(Face::FieldIndex::FaceRot, -12, 100),
             KO(Face::FieldIndex::PupilDx, 9, 100),
             },
         },
         {
             3500u,
             2u,
             {
             KO(Face::FieldIndex::FaceRot, 12, 100),
             KO(Face::FieldIndex::PupilDx, -9, 100),
             },
         },
         {
             6500u,
             2u,
             {
             KO(Face::FieldIndex::FaceRot, 12, 100),
             KO(Face::FieldIndex::PupilDx, -9, 100),
             },
         },
         {
             7000u,
             2u,
             {
             KO(Face::FieldIndex::FaceRot, -12, 100),
             KO(Face::FieldIndex::PupilDx, 9, 100),
             },
         },
     }},
    {PRESET_EXPR(6) /* VerbReading */,
     1620u,
     5u,
     {
         {
             0u,
             21u,
             {
             KO(Face::FieldIndex::EyeRx, 27, 75),
             KO(Face::FieldIndex::EyeOpenAmt, 24, 74),
             KO(Face::FieldIndex::EyeArcAmt, 0, 74),
             KO(Face::FieldIndex::PupilDx, 0, 100),
             KO(Face::FieldIndex::PupilDy, 13, 100),
             KO(Face::FieldIndex::PupilR, 15, 76),
             KO(Face::FieldIndex::MouthRx, 13, 75),
             KO(Face::FieldIndex::MouthOpenAmt, 1, 75),
             KO(Face::FieldIndex::MouthArcAmt, 19, 75),
             KO(Face::FieldIndex::FaceY, 18, 89),
             KO(Face::FieldIndex::RingR, 78, 100),
             KO(Face::FieldIndex::RingG, 146, 100),
             KO(Face::FieldIndex::RingB, 210, 100),
             KO(Face::FieldIndex::ArmMinDeg, -20, 100),
             KO(Face::FieldIndex::ArmPeriodMs, 1800, 100),
             KO(Face::FieldIndex::ArmIntervalMs, 0, 100),
             KO(Face::FieldIndex::ArmMaxDeg, -20, 100),
             KO(Face::FieldIndex::LedBrightness, 300, 100),
             KO(Face::FieldIndex::LedSpotBrightness, 0, 100),
             KO(Face::FieldIndex::LedSpotSize, 200, 100),
             KO(Face::FieldIndex::LedSpotPos, 0, 100),
             },
         },
         {
             800u,
             1u,
             {
             KO(Face::FieldIndex::PupilDx, -12, 100),
             },
         },
         {
             1200u,
             1u,
             {
             KO(Face::FieldIndex::PupilDx, 12, 100),
             },
         },
         {
             1300u,
             1u,
             {
             KO(Face::FieldIndex::PupilDx, 10, 100),
             },
         },
         {
             1620u,
             1u,
             {
             KO(Face::FieldIndex::PupilDx, 0, 100),
             },
         },
     }},
    {PRESET_EXPR(7) /* VerbWriting */,
     1000u,
     1u,
     {
         {
             0u,
             32u,
             {
             KO(Face::FieldIndex::EyeDy, 0, 100),
             KO(Face::FieldIndex::EyeRx, 28, 100),
             KO(Face::FieldIndex::EyeOpenAmt, 25, 100),
             KO(Face::FieldIndex::EyeArcAmt, 24, 100),
             KO(Face::FieldIndex::EyeThick, 3, 100),
             KO(Face::FieldIndex::EyeWaveAmp, 0, 100),
             KO(Face::FieldIndex::EyeWaveFreq, 0, 100),
             KO(Face::FieldIndex::EyeWaveSpeed, 0, 100),
             KO(Face::FieldIndex::PupilDx, 0, 100),
             KO(Face::FieldIndex::PupilDy, -9, 100),
             KO(Face::FieldIndex::PupilR, 15, 100),
             KO(Face::FieldIndex::MouthDy, 0, 100),
             KO(Face::FieldIndex::MouthRx, 19, 100),
             KO(Face::FieldIndex::MouthOpenAmt, 7, 100),
             KO(Face::FieldIndex::MouthArcAmt, 31, 100),
             KO(Face::FieldIndex::MouthThick, 3, 100),
             KO(Face::FieldIndex::MouthWaveAmp, 0, 100),
             KO(Face::FieldIndex::MouthWaveFreq, 0, 100),
             KO(Face::FieldIndex::MouthWaveSpeed, 0, 100),
             KO(Face::FieldIndex::FaceRot, 0, 100),
             KO(Face::FieldIndex::FaceY, -13, 100),
             KO(Face::FieldIndex::RingR, 104, 100),
             KO(Face::FieldIndex::RingG, 118, 100),
             KO(Face::FieldIndex::RingB, 228, 100),
             KO(Face::FieldIndex::ArmMinDeg, 10, 100),
             KO(Face::FieldIndex::ArmMaxDeg, 2, 100),
             KO(Face::FieldIndex::ArmPeriodMs, 500, 100),
             KO(Face::FieldIndex::ArmIntervalMs, 0, 100),
             KO(Face::FieldIndex::LedBrightness, 300, 100),
             KO(Face::FieldIndex::LedSpotBrightness, 0, 100),
             KO(Face::FieldIndex::LedSpotSize, 200, 100),
             KO(Face::FieldIndex::LedSpotPos, 0, 100),
             },
         },
     }},
    {PRESET_EXPR(8) /* VerbExecuting */,
     3000u,
     1u,
     {
         {
             0u,
             32u,
             {
             KO(Face::FieldIndex::EyeDy, 0, 100),
             KO(Face::FieldIndex::EyeRx, 30, 100),
             KO(Face::FieldIndex::EyeOpenAmt, 13, 100),
             KO(Face::FieldIndex::EyeArcAmt, 0, 100),
             KO(Face::FieldIndex::EyeThick, 3, 100),
             KO(Face::FieldIndex::EyeWaveAmp, 0, 100),
             KO(Face::FieldIndex::EyeWaveFreq, 0, 100),
             KO(Face::FieldIndex::EyeWaveSpeed, 0, 100),
             KO(Face::FieldIndex::PupilDx, 0, 100),
             KO(Face::FieldIndex::PupilDy, -3, 100),
             KO(Face::FieldIndex::PupilR, 11, 100),
             KO(Face::FieldIndex::MouthDy, 0, 100),
             KO(Face::FieldIndex::MouthRx, 11, 100),
             KO(Face::FieldIndex::MouthOpenAmt, 1, 100),
             KO(Face::FieldIndex::MouthArcAmt, 13, 100),
             KO(Face::FieldIndex::MouthThick, 3, 100),
             KO(Face::FieldIndex::MouthWaveAmp, 0, 100),
             KO(Face::FieldIndex::MouthWaveFreq, 55, 100),
             KO(Face::FieldIndex::MouthWaveSpeed, 0, 100),
             KO(Face::FieldIndex::FaceRot, 0, 100),
             KO(Face::FieldIndex::FaceY, 1, 100),
             KO(Face::FieldIndex::RingR, 156, 100),
             KO(Face::FieldIndex::RingG, 64, 100),
             KO(Face::FieldIndex::RingB, 216, 100),
             KO(Face::FieldIndex::ArmMinDeg, -6, 100),
             KO(Face::FieldIndex::ArmMaxDeg, -13, 100),
             KO(Face::FieldIndex::ArmPeriodMs, 1150, 100),
             KO(Face::FieldIndex::ArmIntervalMs, 0, 100),
             KO(Face::FieldIndex::LedBrightness, 300, 100),
             KO(Face::FieldIndex::LedSpotBrightness, 0, 100),
             KO(Face::FieldIndex::LedSpotSize, 200, 100),
             KO(Face::FieldIndex::LedSpotPos, 0, 100),
             },
         },
     }},
    {PRESET_EXPR(9) /* VerbStraining */,
     1020u,
     1u,
     {
         {
             0u,
             32u,
             {
             KO(Face::FieldIndex::EyeDy, 1, 100),
             KO(Face::FieldIndex::EyeRx, 30, 100),
             KO(Face::FieldIndex::EyeOpenAmt, 22, 100),
             KO(Face::FieldIndex::EyeArcAmt, 0, 100),
             KO(Face::FieldIndex::EyeThick, 3, 100),
             KO(Face::FieldIndex::EyeWaveAmp, 0, 100),
             KO(Face::FieldIndex::EyeWaveFreq, 3, 100),
             KO(Face::FieldIndex::EyeWaveSpeed, 25, 100),
             KO(Face::FieldIndex::PupilDx, 0, 100),
             KO(Face::FieldIndex::PupilDy, -3, 100),
             KO(Face::FieldIndex::PupilR, 10, 100),
             KO(Face::FieldIndex::MouthDy, 1, 100),
             KO(Face::FieldIndex::MouthRx, 18, 100),
             KO(Face::FieldIndex::MouthOpenAmt, 1, 100),
             KO(Face::FieldIndex::MouthArcAmt, 0, 100),
             KO(Face::FieldIndex::MouthThick, 3, 100),
             KO(Face::FieldIndex::MouthWaveAmp, 4, 100),
             KO(Face::FieldIndex::MouthWaveFreq, 96, 100),
             KO(Face::FieldIndex::MouthWaveSpeed, 364, 100),
             KO(Face::FieldIndex::FaceRot, 0, 100),
             KO(Face::FieldIndex::FaceY, 0, 100),
             KO(Face::FieldIndex::RingR, 210, 100),
             KO(Face::FieldIndex::RingG, 75, 100),
             KO(Face::FieldIndex::RingB, 220, 100),
             KO(Face::FieldIndex::ArmMinDeg, 10, 100),
             KO(Face::FieldIndex::ArmMaxDeg, -10, 100),
             KO(Face::FieldIndex::ArmPeriodMs, 850, 100),
             KO(Face::FieldIndex::ArmIntervalMs, 0, 100),
             KO(Face::FieldIndex::LedBrightness, 300, 100),
             KO(Face::FieldIndex::LedSpotBrightness, 0, 100),
             KO(Face::FieldIndex::LedSpotSize, 200, 100),
             KO(Face::FieldIndex::LedSpotPos, 0, 100),
             },
         },
     }},
    {PRESET_EXPR(10) /* VerbSleeping */,
     1000u,
     1u,
     {
         {
             0u,
             30u,
             {
             KO(Face::FieldIndex::EyeDy, 2, 100),
             KO(Face::FieldIndex::EyeRx, 30, 100),
             KO(Face::FieldIndex::EyeOpenAmt, 0, 100),
             KO(Face::FieldIndex::EyeArcAmt, 15, 100),
             KO(Face::FieldIndex::EyeThick, 3, 100),
             KO(Face::FieldIndex::EyeWaveAmp, 0, 100),
             KO(Face::FieldIndex::EyeWaveFreq, 0, 100),
             KO(Face::FieldIndex::EyeWaveSpeed, 1, 100),
             KO(Face::FieldIndex::PupilDx, 0, 100),
             KO(Face::FieldIndex::PupilDy, 3, 100),
             KO(Face::FieldIndex::PupilR, 15, 100),
             KO(Face::FieldIndex::MouthDy, 1, 100),
             KO(Face::FieldIndex::MouthRx, 15, 100),
             KO(Face::FieldIndex::MouthOpenAmt, 0, 100),
             KO(Face::FieldIndex::MouthArcAmt, 0, 100),
             KO(Face::FieldIndex::MouthThick, 3, 100),
             KO(Face::FieldIndex::MouthWaveAmp, 0, 100),
             KO(Face::FieldIndex::MouthWaveFreq, 0, 100),
             KO(Face::FieldIndex::MouthWaveSpeed, 1, 100),
             KO(Face::FieldIndex::FaceRot, 0, 100),
             KO(Face::FieldIndex::FaceY, 17, 100),
             KO(Face::FieldIndex::RingR, 0, 100),
             KO(Face::FieldIndex::RingG, 0, 100),
             KO(Face::FieldIndex::RingB, 0, 100),
             KO(Face::FieldIndex::ArmMinDeg, -27, 100),
             KO(Face::FieldIndex::ArmMaxDeg, -27, 100),
             KO(Face::FieldIndex::LedBrightness, 300, 100),
             KO(Face::FieldIndex::LedSpotBrightness, 0, 100),
             KO(Face::FieldIndex::LedSpotSize, 200, 100),
             KO(Face::FieldIndex::LedSpotPos, 0, 100),
             },
         },
     }},
    {PRESET_EXPR(11) /* VerbWaking */,
     1000u,
     1u,
     {
         {
             0u,
             30u,
             {
             KO(Face::FieldIndex::EyeDy, 2, 100),
             KO(Face::FieldIndex::EyeRx, 31, 100),
             KO(Face::FieldIndex::EyeOpenAmt, 34, 100),
             KO(Face::FieldIndex::EyeArcAmt, 0, 100),
             KO(Face::FieldIndex::EyeThick, 3, 100),
             KO(Face::FieldIndex::EyeWaveAmp, 0, 100),
             KO(Face::FieldIndex::EyeWaveFreq, 0, 100),
             KO(Face::FieldIndex::EyeWaveSpeed, 1, 100),
             KO(Face::FieldIndex::PupilDx, 0, 100),
             KO(Face::FieldIndex::PupilDy, 3, 100),
             KO(Face::FieldIndex::PupilR, 13, 100),
             KO(Face::FieldIndex::MouthDy, 1, 100),
             KO(Face::FieldIndex::MouthRx, 9, 100),
             KO(Face::FieldIndex::MouthOpenAmt, 12, 100),
             KO(Face::FieldIndex::MouthArcAmt, 0, 100),
             KO(Face::FieldIndex::MouthThick, 3, 100),
             KO(Face::FieldIndex::MouthWaveAmp, 0, 100),
             KO(Face::FieldIndex::MouthWaveFreq, 0, 100),
             KO(Face::FieldIndex::MouthWaveSpeed, 0, 100),
             KO(Face::FieldIndex::FaceRot, -2, 100),
             KO(Face::FieldIndex::FaceY, 0, 100),
             KO(Face::FieldIndex::RingR, 170, 100),
             KO(Face::FieldIndex::RingG, 210, 100),
             KO(Face::FieldIndex::RingB, 240, 100),
             KO(Face::FieldIndex::ArmMaxDeg, 23, 100),
             KO(Face::FieldIndex::ArmMinDeg, 23, 100),
             KO(Face::FieldIndex::LedBrightness, 300, 100),
             KO(Face::FieldIndex::LedSpotBrightness, 0, 100),
             KO(Face::FieldIndex::LedSpotSize, 200, 100),
             KO(Face::FieldIndex::LedSpotPos, 0, 100),
             },
         },
     }},
    {PRESET_EXPR(12) /* VerbAttractingAttention */,
     1000u,
     1u,
     {
         {
             0u,
             20u,
             {
             KO(Face::FieldIndex::EyeRx, 30, 100),
             KO(Face::FieldIndex::EyeOpenAmt, 31, 100),
             KO(Face::FieldIndex::EyeArcAmt, 0, 100),
             KO(Face::FieldIndex::PupilDx, 0, 100),
             KO(Face::FieldIndex::PupilDy, 3, 100),
             KO(Face::FieldIndex::PupilR, 12, 100),
             KO(Face::FieldIndex::MouthRx, 17, 100),
             KO(Face::FieldIndex::MouthOpenAmt, 13, 100),
             KO(Face::FieldIndex::MouthArcAmt, 26, 100),
             KO(Face::FieldIndex::RingR, 255, 100),
             KO(Face::FieldIndex::RingG, 20, 100),
             KO(Face::FieldIndex::RingB, 40, 100),
             KO(Face::FieldIndex::ArmMinDeg, 26, 100),
             KO(Face::FieldIndex::ArmMaxDeg, -5, 100),
             KO(Face::FieldIndex::ArmPeriodMs, 800, 100),
             KO(Face::FieldIndex::ArmIntervalMs, 0, 100),
             KO(Face::FieldIndex::LedBrightness, 300, 100),
             KO(Face::FieldIndex::LedSpotBrightness, 0, 100),
             KO(Face::FieldIndex::LedSpotSize, 200, 100),
             KO(Face::FieldIndex::LedSpotPos, 0, 100),
             },
         },
     }},
    {PRESET_EXPR(21) /* VerbCelebrating */,
     1500u,
     9u,
     {
         {
             0u,
             20u,
             {
             KO(Face::FieldIndex::EyeRx, 20, 75),
             KO(Face::FieldIndex::EyeOpenAmt, 0, 77),
             KO(Face::FieldIndex::EyeArcAmt, -63, 77),
             KO(Face::FieldIndex::PupilR, 14, 75),
             KO(Face::FieldIndex::MouthRx, 39, 76),
             KO(Face::FieldIndex::MouthOpenAmt, 0, 79),
             KO(Face::FieldIndex::MouthArcAmt, 100, 80),
             KO(Face::FieldIndex::FaceY, 0, 100),
             KO(Face::FieldIndex::RingR, 255, 100),
             KO(Face::FieldIndex::RingG, 228, 100),
             KO(Face::FieldIndex::RingB, 38, 100),
             KO(Face::FieldIndex::FaceRot, 0, 75),
             KO(Face::FieldIndex::ArmMinDeg, -19, 100),
             KO(Face::FieldIndex::ArmMaxDeg, 30, 100),
             KO(Face::FieldIndex::ArmPeriodMs, 400, 100),
             KO(Face::FieldIndex::ArmIntervalMs, 0, 100),
             KO(Face::FieldIndex::LedBrightness, 300, 100),
             KO(Face::FieldIndex::LedSpotBrightness, 0, 100),
             KO(Face::FieldIndex::LedSpotSize, 200, 100),
             KO(Face::FieldIndex::LedSpotPos, 0, 100),
             },
         },
         {
             300u,
             3u,
             {
             KO(Face::FieldIndex::MouthOpenAmt, 14, 76),
             KO(Face::FieldIndex::EyeOpenAmt, 13, 75),
             KO(Face::FieldIndex::FaceY, -24, 100),
             },
         },
         {
             480u,
             1u,
             {
             KO(Face::FieldIndex::FaceY, -15, 100),
             },
         },
         {
             660u,
             2u,
             {
             KO(Face::FieldIndex::FaceY, -24, 100),
             KO(Face::FieldIndex::EyeOpenAmt, 13, 75),
             },
         },
         {
             720u,
             2u,
             {
             KO(Face::FieldIndex::EyeOpenAmt, 17, 75),
             KO(Face::FieldIndex::FaceY, -24, 100),
             },
         },
         {
             900u,
             2u,
             {
             KO(Face::FieldIndex::FaceY, -14, 100),
             KO(Face::FieldIndex::MouthOpenAmt, 14, 76),
             },
         },
         {
             1020u,
             2u,
             {
             KO(Face::FieldIndex::MouthOpenAmt, 18, 76),
             KO(Face::FieldIndex::FaceY, -14, 100),
             },
         },
         {
             1200u,
             8u,
             {
             KO(Face::FieldIndex::FaceY, -24, 100),
             KO(Face::FieldIndex::EyeRx, 20, 75),
             KO(Face::FieldIndex::EyeOpenAmt, 17, 75),
             KO(Face::FieldIndex::EyeArcAmt, -63, 77),
             KO(Face::FieldIndex::PupilR, 14, 75),
             KO(Face::FieldIndex::MouthOpenAmt, 18, 76),
             KO(Face::FieldIndex::ArmMinDeg, -19, 100),
             KO(Face::FieldIndex::ArmPeriodMs, 400, 100),
             },
         },
         {
             1500u,
             8u,
             {
             KO(Face::FieldIndex::EyeRx, 20, 76),
             KO(Face::FieldIndex::EyeOpenAmt, 0, 75),
             KO(Face::FieldIndex::EyeArcAmt, -63, 76),
             KO(Face::FieldIndex::PupilR, 14, 76),
             KO(Face::FieldIndex::MouthOpenAmt, 0, 75),
             KO(Face::FieldIndex::FaceY, 0, 100),
             KO(Face::FieldIndex::ArmMinDeg, 10, 100),
             KO(Face::FieldIndex::ArmPeriodMs, 500, 100),
             },
         },
     }},
};
#undef KO

// A verb's notes for the speaker; a robot without one ignores them.
#define SN(START, DUR, MIDI, WAVE, AMP, NOISE, A, D, S, R) \
  SoundNote{(uint16_t)(START), (uint16_t)(DUR), (uint8_t)(MIDI), (WAVE), (uint8_t)(AMP), (uint8_t)(NOISE), \
            (uint16_t)(A), (uint16_t)(D), (uint8_t)(S), (uint16_t)(R)}
static constexpr VerbSound kVerbSounds[] = {
    {PRESET_EXPR(5) /* VerbThinking */,
     7000u,
     false,
     0u,
     {}},
    {PRESET_EXPR(6) /* VerbReading */,
     1620u,
     false,
     0u,
     {}},
    {PRESET_EXPR(7) /* VerbWriting */,
     1000u,
     false,
     0u,
     {}},
    {PRESET_EXPR(8) /* VerbExecuting */,
     3000u,
     false,
     0u,
     {}},
    {PRESET_EXPR(9) /* VerbStraining */,
     1020u,
     false,
     0u,
     {}},
    {PRESET_EXPR(10) /* VerbSleeping */,
     1000u,
     false,
     0u,
     {}},
    {PRESET_EXPR(11) /* VerbWaking */,
     1000u,
     false,
     0u,
     {}},
    {PRESET_EXPR(12) /* VerbAttractingAttention */,
     1000u,
     false,
     0u,
     {}},
    {PRESET_EXPR(21) /* VerbCelebrating */,
     1500u,
     false,
     10u,
     {
         SN(0, 60, 48, SoundWave::Square, 50, 0, 0, 0, 100, 100),
         SN(60, 60, 49, SoundWave::Square, 50, 0, 0, 0, 100, 100),
         SN(120, 60, 50, SoundWave::Square, 50, 0, 0, 0, 100, 100),
         SN(180, 60, 51, SoundWave::Square, 50, 0, 0, 0, 100, 0),
         SN(0, 60, 81, SoundWave::Saw, 50, 0, 0, 0, 100, 420),
         SN(480, 60, 79, SoundWave::Saw, 50, 0, 0, 0, 100, 1420),
         SN(240, 60, 50, SoundWave::Triangle, 50, 0, 0, 0, 100, 100),
         SN(360, 60, 52, SoundWave::Square, 50, 0, 0, 0, 100, 100),
         SN(420, 60, 51, SoundWave::Square, 50, 0, 0, 0, 100, 100),
         SN(240, 60, 50, SoundWave::Square, 50, 0, 0, 0, 100, 100),
     }},
};
#undef SN

/// The verb each `VerbSystem::Trigger` plays, in that enum's order.
static constexpr VerbSystem::Verb kTriggerVerbs[] = {
    PRESET_VERB(0),  // (no trigger)
    PRESET_VERB(1),  // thinking: thinking
    PRESET_VERB(2),  // reading: reading
    PRESET_VERB(3),  // writing: writing
    PRESET_VERB(4),  // executing: executing
    PRESET_VERB(5),  // straining: straining
    PRESET_VERB(6),  // asleep: sleeping
    PRESET_VERB(7),  // waking: waking
    PRESET_VERB(8),  // attention: attracting_attention
    PRESET_VERB(9),  // celebrating: celebrating
};

// ─── General ─────────────────────────────────────────────────────────────

static constexpr EmotionSimConfig kEmotionSim = {
    6000.0f,  // tau_ms_activation
    90000.0f, // tau_ms_valence
    50.0f,    // tau_ms_raw_follow
    0.05f,    // snap_hysteresis_dist
    100,      // snap_hysteresis_hold_ms
    -7.0f,    // dist_sq_tie_eps
    0.5f,     // baseline_activation
};

static constexpr FrameAnimConfig kFrameAnim = {
    200.0f, // mood_ring_tau_ms
    250.0f, // emotion_geometry_smooth_tau_ms
    33,     // tick_interval_ms
    16,     // tick_interval_stream_ms
    600,    // thinking_flip_dur_ms
    3000,    // thinking_flip_min_ms
    6000,    // thinking_flip_max_ms
    280,    // progress_fade_ms
    100,    // effects_fade_ms
    4000,   // breath_period_ms
    1.5f,   // breath_eye_amp_px
    0.5f,   // breath_mouth_scale
    3,      // emotion_bob_amp_follow_arm
    80,     // default_blink_close_ms
    130,     // default_blink_open_ms
    200,     // default_gaze_move_ms
    1000,   // invalid_gaze_reroll_fallback_ms
};

static constexpr VerbSimConfig kVerbSim = {
    5000, // strain_delay_ms
    1500, // default_overlay_duration_ms
};

static constexpr Rgb kBackground = {0, 0, 0};
static constexpr Rgb kForeground = {255, 255, 255};

#undef PRESET_VERB
#undef PRESET_EMOTION
#undef PRESET_EXPR

// What this data was written for. A firmware with other limits must not
// build with it.
static_assert((size_t)Face::FieldIndex::Count == 32, "a row has 32 fields");
static_assert(kVerbKeyframeOverridesMax == 32, "overrides per keyframe");
static_assert(kVerbKeyframesMax == 16, "keyframes per verb");
static_assert(kVerbSoundNotesMax == 48, "notes per verb");
static_assert(kSoundMidiMin == 36 && kSoundMidiMax == 84, "note range");
static_assert(kMaxEmotions == 32 && kMaxVerbs == 24, "preset capacity");

}  // namespace Builtin
}  // namespace FaceConfig
