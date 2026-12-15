// preset-test: checks that the firmware goes by the active preset and by
// triggers, not by what the built-in preset happens to contain. Run by
// `make test`.
//
// The replay fixtures only ever run the built-in, where each trigger plays a
// verb of its own. Here the built-in is first checked for being well formed,
// then a variant of it is made active: triggers moved to other verbs, some
// playing nothing, other colours and another resting emotion.
//
// Then the LED ring across a verb change (src/face/LedSpotlight.cpp): each
// verb's ring keeps playing while the fade blends their lights.
//
// Then a verb whose first keyframe is not at 0 ms (src/face/VerbTimeline.cpp).
//
// Then the blob loader (src/face/PresetBlob.cpp): that a preset written as a
// blob loads back as itself, and that every damaged blob is refused. This
// test is built with the sanitizers on, so a loader that read or wrote out
// of bounds on the way to refusing would fail it too.

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <chrono>
#include <filesystem>
#include <fstream>
#include <string>
#include <vector>

#include "app/PresetCheck.h"
#include "app/SceneContextFill.h"
#include "behaviour/EmotionSystem.h"
#include "behaviour/VerbSystem.h"
#include "blob_writer.h"
#include "face/FacePreset.h"
#include "face/FrameController.h"
#include "face/LedSpotlight.h"
#include "face/PresetBlob.h"
#include "face/SceneTypes.h"
#include "face/VerbTimeline.h"
#include "PresetStore_host.h"
#include "app/StoredPreset.h"
#include "hal/PresetStore.h"
#include "host_internal.h"
#include "sultana_core.h"

namespace {

using BlobWriter::Bytes;
using FaceConfig::Preset;
using VerbSystem::Trigger;
using VerbSystem::Verb;

int gFailures = 0;

void check(bool ok, const char* what) {
  if (ok) return;
  ++gFailures;
  printf("FAILED  %s\n", what);
}

// How many checks testWellFormed() makes fail: the fuzzer counts with it.
int failuresSince(int before) { return gFailures - before; }

uint32_t gNow = 0;

void start() {
  gNow = 1000;
  // The firmware's own log lines are not this test's output.
  sultana_core_set_log_callback([](const char*, void*) {}, nullptr);
  sultana_core_init(gNow, 1);
}

void run(uint32_t ms) {
  for (uint32_t i = 0; i < ms; ++i) sultana_core_tick(++gNow);
}

void inject(const char* json) { sultana_core_inject(json, strlen(json), gNow); }

void event(const char* eventJson) {
  char frame[512];
  snprintf(frame, sizeof(frame),
           "{\"type\":\"agent_event\",\"agent\":\"claude\",\"session_id\":\"s1\",\"event\":%s}",
           eventJson);
  inject(frame);
}

// Every index a preset holds must point inside the table it indexes.
void testWellFormed(const Preset& p) {
  check(p.expressionCount > 0 && p.expressionCount <= FaceConfig::kMaxExpressions,
        "the expression count is within capacity");
  check(p.emotionCount >= 3 && p.emotionCount <= FaceConfig::kMaxEmotions,
        "the emotion count is within capacity");
  check(p.verbCount >= 1 && p.verbCount <= FaceConfig::kMaxVerbs + 1,
        "the verb count is within capacity");
  check((uint8_t)p.restingEmotion < p.emotionCount, "the resting emotion is one of the emotions");

  bool seen[FaceConfig::kMaxEmotions] = {};
  for (uint8_t i = 0; i < p.emotionCount; ++i) {
    const uint8_t row = (uint8_t)p.emotionExpressions[i];
    check(row < p.expressionCount, "an emotion's row exists");
    if (row < p.expressionCount) {
      check((p.expressionFlags[row] & FaceConfig::kExpressionIsEmotion) != 0,
            "an emotion's row is marked as an emotion's");
    }
    const uint8_t picked = (uint8_t)p.pickOrder[i];
    check(picked < p.emotionCount && !seen[picked], "the pick order names each emotion once");
    if (picked < p.emotionCount) seen[picked] = true;
  }
  for (uint8_t i = 1; i < p.verbCount; ++i) {
    const uint8_t row = (uint8_t)p.verbExpressions[i];
    check(row < p.expressionCount, "a verb's row exists");
    if (row < p.expressionCount) {
      check((p.expressionFlags[row] & FaceConfig::kExpressionIsEmotion) == 0,
            "a verb's row is not marked as an emotion's");
    }
  }
  for (uint8_t i = 0; i < (uint8_t)Trigger::Count; ++i) {
    check((uint8_t)p.triggerVerbs[i] < p.verbCount, "a trigger's verb exists");
  }
  check(p.triggerVerbs[0] == Verb::None, "no trigger plays no verb");

  for (uint8_t i = 0; i < p.verbTimelineCount; ++i) {
    const FaceConfig::VerbTimeline& t = p.verbTimelines[i];
    check((uint8_t)t.verb < p.expressionCount, "a timeline's verb row exists");
    check(t.keyframe_count <= FaceConfig::kVerbKeyframesMax, "a timeline's keyframes fit");
    for (uint8_t k = 0; k < t.keyframe_count && k < FaceConfig::kVerbKeyframesMax; ++k) {
      const FaceConfig::VerbKeyframe& kf = t.keyframes[k];
      check(kf.override_count <= FaceConfig::kVerbKeyframeOverridesMax,
            "a keyframe's overrides fit");
      for (uint8_t o = 0; o < kf.override_count && o < FaceConfig::kVerbKeyframeOverridesMax; ++o) {
        check(kf.overrides[o].field < (uint8_t)Face::FieldIndex::Count,
              "an override names a field that exists");
      }
    }
  }
  for (uint8_t i = 0; i < p.verbSoundCount; ++i) {
    check((uint8_t)p.verbSounds[i].verb < p.expressionCount, "a sound's verb row exists");
    check(p.verbSounds[i].note_count <= FaceConfig::kVerbSoundNotesMax, "a verb's notes fit");
  }
  for (uint16_t i = 0; i < p.anchorCount; ++i) {
    check((uint8_t)p.anchors[i].emotion < p.emotionCount, "an anchor's emotion exists");
  }
  for (uint16_t i = 0; i < p.triangleCount; ++i) {
    const EmotionSystem::Triangle& t = p.triangles[i];
    check(t.i0 < p.anchorCount && t.i1 < p.anchorCount && t.i2 < p.anchorCount,
          "a triangle's corners exist");
  }
}

void testVariant() {
  const Preset& builtin = FaceConfig::builtin();
  if (builtin.verbCount < 4 || builtin.emotionCount < 2) {
    printf("FAILED  the built-in has too few verbs or emotions to make a variant of\n");
    ++gFailures;
    return;
  }

  // Three verbs of the built-in: two that triggers will play, one that none will.
  const Verb a = (Verb)1;
  const Verb b = (Verb)(builtin.verbCount - 1);
  const Verb unplayed = (Verb)2;

  Verb triggers[(size_t)Trigger::Count] = {};
  triggers[(size_t)Trigger::Thinking] = a;
  triggers[(size_t)Trigger::Reading] = b;
  triggers[(size_t)Trigger::Writing] = b;
  triggers[(size_t)Trigger::Executing] = a;
  triggers[(size_t)Trigger::Straining] = b;
  triggers[(size_t)Trigger::Attention] = b;
  // Asleep, Waking and Celebrating play nothing.

  Preset variant = builtin;
  variant.triggerVerbs = triggers;
  variant.restingEmotion = (EmotionSystem::NamedEmotion)(builtin.emotionCount - 1);
  variant.background = {16, 32, 48};
  variant.foreground = {200, 210, 220};
  variant.verbSim.strain_delay_ms = 2000;

  testWellFormed(variant);
  FaceConfig::setActive(&variant);
  start();

  // Asleep is a state even with nothing to show for it.
  check(VerbSystem::currentTrigger() == Trigger::Asleep, "it starts asleep");
  check(VerbSystem::current() == Verb::None, "asleep plays no verb when the preset gives it none");
  check(EmotionSystem::snapped().named == variant.restingEmotion,
        "the mood starts at the preset's resting emotion");

  run(40);
  Face::SceneContext ctx;
  SceneContextFill::fill(ctx);
  check(ctx.effective_trigger == Trigger::Asleep, "the scene is told it is asleep");
  check(ctx.effective_expression == FaceConfig::restingExpression(),
        "with no verb, the face is the resting emotion's");
  check(ctx.bg_r == 16 && ctx.bg_g == 32 && ctx.bg_b == 48, "the background is the preset's");
  check(ctx.fg_r == 200 && ctx.fg_g == 210 && ctx.fg_b == 220, "the foreground is the preset's");
  const uint16_t* frame = SultanaHost::pushedFrame();
  check(frame && frame[0] == Face::rgb888To565(16, 32, 48),
        "the frame is drawn on the preset's background");

  // A turn starting while asleep wakes first. Waking plays nothing here, so
  // the turn goes straight to Thinking instead of staying asleep.
  event("{\"kind\":\"turn.started\"}");
  check(VerbSystem::currentTrigger() == Trigger::Thinking,
        "a turn that starts while asleep gets to Thinking when Waking plays nothing");
  check(VerbSystem::current() == a && !VerbSystem::overlayActive(),
        "Thinking plays the verb the preset gives it, with no overlay");

  // Reading plays the verb the preset says, and still counts as reading.
  event("{\"kind\":\"activity.started\",\"activity\":{\"id\":\"t1\",\"kind\":\"file.read\","
        "\"tool\":\"Read\",\"summary\":\"a.txt\"}}");
  check(VerbSystem::currentTrigger() == Trigger::Reading && VerbSystem::current() == b,
        "a reading tool sets the Reading trigger and plays its verb");
  run(40);
  SceneContextFill::fill(ctx);
  check(ctx.effective_trigger == Trigger::Reading, "the scene is told it is reading");
  check(ctx.effective_expression == FaceConfig::expressionForVerb(b),
        "the face is the row of the verb Reading plays");

  // After the tool, the verb lingers and then gives way to Thinking.
  event("{\"kind\":\"activity.finished\",\"activity\":{\"id\":\"t1\",\"kind\":\"file.read\","
        "\"tool\":\"Read\",\"summary\":\"a.txt\"}}");
  run(500);
  check(VerbSystem::currentTrigger() == Trigger::Reading, "the verb lingers after its tool");
  run(600);
  check(VerbSystem::currentTrigger() == Trigger::Thinking && VerbSystem::current() == a,
        "after the linger it is Thinking");

  // Executing becomes Straining after the preset's delay, whatever they play.
  event("{\"kind\":\"activity.started\",\"activity\":{\"id\":\"t2\",\"kind\":\"shell.exec\","
        "\"tool\":\"Bash\",\"summary\":\"make\"}}");
  check(VerbSystem::currentTrigger() == Trigger::Executing && VerbSystem::current() == a,
        "a shell command sets the Executing trigger");
  run(1900);
  check(VerbSystem::currentTrigger() == Trigger::Executing, "Executing holds until the delay");
  run(200);
  check(VerbSystem::currentTrigger() == Trigger::Straining && VerbSystem::current() == b,
        "Executing becomes Straining after the preset's strain delay");

  // An overlay with a verb plays, then gives back what was there.
  VerbSystem::fireOverlay(Trigger::Attention, 1500);
  check(VerbSystem::overlayActive() && VerbSystem::effectiveTrigger() == Trigger::Attention &&
            VerbSystem::effective() == b,
        "an overlay's trigger and verb are the effective ones while it plays");
  run(999);
  check(VerbSystem::effectiveTrigger() == Trigger::Attention &&
            VerbSystem::timeInEffectiveMs() == 999,
        "an overlay's time counts from when it fired");
  // What follows shows for the overlay's last 500 ms, and its time starts
  // there. It must not start again when the overlay ends: that would jump
  // its timeline back half a second after it appeared.
  run(1);
  check(VerbSystem::overlayActive() && VerbSystem::effectiveTrigger() == Trigger::Straining &&
            VerbSystem::timeInEffectiveMs() == 0,
        "what follows an overlay starts its time when the cross-fade to it begins");
  bool steady = true;
  for (uint32_t ms = 1; ms <= 700; ++ms) {
    run(1);
    if (VerbSystem::timeInEffectiveMs() != ms) steady = false;
  }
  check(steady, "and its time carries on through the end of the overlay");
  check(!VerbSystem::overlayActive() && VerbSystem::currentTrigger() == Trigger::Straining,
        "after the overlay, what was current is current again");
  SceneContextFill::fill(ctx);
  check(ctx.verb_time_in_current_ms == 700, "the scene is given the same time");

  // The strain delay counts from the same moment: 2 s of Executing shown.
  VerbSystem::setTrigger(Trigger::Executing);
  VerbSystem::fireOverlay(Trigger::Attention, 1500);
  run(1600);
  check(!VerbSystem::overlayActive() && VerbSystem::currentTrigger() == Trigger::Executing,
        "an overlay gives back Executing");
  run(1300);
  check(VerbSystem::currentTrigger() == Trigger::Executing,
        "Executing after an overlay holds until it has shown for the strain delay");
  run(200);
  check(VerbSystem::currentTrigger() == Trigger::Straining,
        "then it becomes Straining, the delay counted from when it began to show");

  // An overlay with nothing to show: only what was to follow it happens.
  VerbSystem::fireOverlay(Trigger::Celebrating, 3000);
  check(!VerbSystem::overlayActive() && VerbSystem::currentTrigger() == Trigger::Straining,
        "an overlay that plays nothing, with nothing to follow, changes nothing");
  event("{\"kind\":\"turn.ended\",\"cause\":\"completed\"}");
  check(!VerbSystem::overlayActive() && VerbSystem::currentTrigger() == Trigger::None &&
            VerbSystem::current() == Verb::None,
        "a completed turn ends in no verb when Celebrating plays nothing");

  // A verb started by name counts as the first trigger that plays it.
  VerbSystem::setVerb(b);
  check(VerbSystem::currentTrigger() == Trigger::Reading,
        "a verb started by name counts as the first trigger that plays it");
  VerbSystem::setVerb(unplayed);
  check(VerbSystem::current() == unplayed && VerbSystem::currentTrigger() == Trigger::None,
        "a verb no trigger plays is played with no trigger");
  VerbSystem::armLinger(100);
  run(150);
  check(VerbSystem::currentTrigger() == Trigger::Thinking,
        "a verb with no trigger still gives way to Thinking after a linger");

  // Asleep with no verb stays asleep through a linger, and a session wakes it.
  VerbSystem::setTrigger(Trigger::Asleep);
  VerbSystem::armLinger(100);
  run(150);
  check(VerbSystem::currentTrigger() == Trigger::Asleep, "asleep stays asleep through a linger");
  event("{\"kind\":\"session.started\"}");
  check(VerbSystem::currentTrigger() == Trigger::None && VerbSystem::current() == Verb::None,
        "a session starting ends in no verb when Waking plays nothing");

  FaceConfig::setActive(nullptr);
  start();
  check(&FaceConfig::active() == &FaceConfig::builtin(), "setActive(nullptr) restores the built-in");
  check(VerbSystem::currentTrigger() == Trigger::Asleep, "and it starts asleep again");
}

// The ring across a verb change: no field is blended, so a spotlight that
// has turned part of the way round is never carried back. Each verb keeps
// playing on its own clock and their lights are mixed.
void testLedDissolve() {
  using Face::FieldIndex;
  using Face::LedLight;
  constexpr uint8_t kLeds = 8;
  const Preset& builtin = FaceConfig::builtin();
  if (builtin.verbCount < 3) {
    printf("FAILED  the built-in has too few verbs to test the ring with\n");
    ++gFailures;
    return;
  }
  const Face::Expression spin = builtin.verbExpressions[1];
  const Face::Expression still = builtin.verbExpressions[2];

  auto set = [](FaceConfig::VerbKeyframe& kf, FieldIndex field, int16_t value) {
    FaceConfig::KeyframeOverride& o = kf.overrides[kf.override_count++];
    o.field = (uint8_t)field;
    o.targetValue = value;
    o.strength = 100;
  };

  // "spin" takes a one-LED spotlight three times round each second, which is
  // one LED every 125 / 3 ms. "still" holds one a quarter turn round, on LED 2.
  static FaceConfig::VerbTimeline timelines[2];
  memset(timelines, 0, sizeof(timelines));
  timelines[0].verb = spin;
  timelines[0].loop_duration_ms = 1000;
  timelines[0].keyframe_count = 2;
  set(timelines[0].keyframes[0], FieldIndex::LedSpotBrightness, 1000);
  set(timelines[0].keyframes[0], FieldIndex::LedSpotSize, 125);
  set(timelines[0].keyframes[0], FieldIndex::LedSpotPos, 0);
  timelines[0].keyframes[1].time_ms = 1000;
  set(timelines[0].keyframes[1], FieldIndex::LedSpotPos, 3000);
  timelines[1].verb = still;
  timelines[1].keyframe_count = 1;
  set(timelines[1].keyframes[0], FieldIndex::LedSpotBrightness, 1000);
  set(timelines[1].keyframes[0], FieldIndex::LedSpotSize, 125);
  set(timelines[1].keyframes[0], FieldIndex::LedSpotPos, 250);

  Preset variant = builtin;
  variant.verbTimelines = timelines;
  variant.verbTimelineCount = 2;
  FaceConfig::setActive(&variant);

  // The emotion under the verbs: every LED at 0.3, no spotlight.
  Face::FaceParams emotion{};
  emotion.led_brightness = {300, 50};
  emotion.led_spot_brightness = {0, 50};
  emotion.led_spot_size = {200, 50};
  emotion.led_spot_pos = {0, 50};

  LedLight lights[kLeds];
  auto read = [&]() { Face::ledRingBlendedLights(0.0f, true, lights, kLeds); };
  // True if the spotlight adds `add[i]` to LED i, and every LED is at 0.3.
  auto spotIs = [&](const float* add) {
    for (uint8_t i = 0; i < kLeds; ++i) {
      if (fabsf(lights[i].add - add[i]) > 0.002f) return false;
      if (fabsf(lights[i].scale - 0.3f) > 0.002f) return false;
    }
    return true;
  };

  // spin alone. 250 ms in, the spotlight is three quarters of a turn round.
  uint32_t now = 5000;
  Face::ledRingBlendReset();
  Face::ledRingBlendTick(spin, now, 0, emotion);
  now += 250;
  Face::ledRingBlendTick(spin, now, 250, emotion);
  read();
  {
    const float want[kLeds] = {0, 0, 0, 0, 0, 0, 1, 0};
    check(spotIs(want) && Face::ledRingBlendLayerCount() == 1,
          "one verb lights the ring as its timeline says");
  }

  // The verb ends. It was at 0.75 turns, and the emotion's position is 0:
  // blending the field would sweep the spotlight back across LEDs 7 and 0.
  // Instead it goes on at its own speed, dimming, and every step of the way
  // is the verb's ring and the emotion's ring mixed.
  bool mixed = true;
  bool counted = true;
  for (uint32_t dt = 1; dt < Face::kVerbTransitionDurMs; ++dt) {
    Face::ledRingBlendTick(Face::kNoExpression, now + dt, 0, emotion);
    read();
    Face::FaceParams row = emotion;
    bool has[(size_t)FieldIndex::Count];
    Face::ParamI16 vals[(size_t)FieldIndex::Count];
    Face::sampleVerbTimeline(spin, 250 + dt, has, vals);
    for (uint8_t f = 0; f < (uint8_t)FieldIndex::Count; ++f) {
      if (has[f]) Face::fieldMutRef(row, (FieldIndex)f) = vals[f];
    }
    LedLight verbLights[kLeds];
    Face::ledRingLights(row, 0.0f, true, verbLights, kLeds);
    const float left = 1.0f - (float)dt / (float)Face::kVerbTransitionDurMs;
    for (uint8_t i = 0; i < kLeds; ++i) {
      if (fabsf(lights[i].add - left * verbLights[i].add) > 0.002f) mixed = false;
      if (fabsf(lights[i].scale - 0.3f) > 0.002f) mixed = false;
    }
    if (Face::ledRingBlendLayerCount() != 2) counted = false;
  }
  check(mixed, "a verb that ends keeps turning its spotlight while it dims");
  check(counted, "the verb that ended is shown until the fade is over");

  // Half way through that fade the verb is 500 ms in: 1.5 turns, LED 4.
  Face::ledRingBlendReset();
  Face::ledRingBlendTick(spin, now, 250, emotion);
  Face::ledRingBlendTick(Face::kNoExpression, now, 0, emotion);
  Face::ledRingBlendTick(Face::kNoExpression, now + 250, 0, emotion);
  read();
  {
    const float want[kLeds] = {0, 0, 0, 0, 0.5f, 0, 0, 0};
    check(spotIs(want), "half way out, the spotlight is where the verb has taken it, at half");
  }
  Face::ledRingBlendTick(Face::kNoExpression, now + 500, 0, emotion);
  read();
  {
    const float want[kLeds] = {0, 0, 0, 0, 0, 0, 0, 0};
    check(spotIs(want) && Face::ledRingBlendLayerCount() == 1,
          "after the fade only the emotion is left");
  }

  // Verb to verb: both spotlights show, one dimming as the other brightens.
  now = 9000;
  Face::ledRingBlendReset();
  Face::ledRingBlendTick(spin, now, 250, emotion);
  Face::ledRingBlendTick(still, now, 0, emotion);
  Face::ledRingBlendTick(still, now + 250, 250, emotion);
  read();
  {
    const float want[kLeds] = {0, 0, 0.5f, 0, 0.5f, 0, 0, 0};
    check(spotIs(want), "between two verbs both spotlights show, each where its verb has it");
  }

  // A third arrives half way through. The two already there keep the half
  // each had and fade out together, the first still turning: 750 ms in it
  // is at 2.25 turns, LED 2, where the other one is.
  Face::ledRingBlendTick(Face::kNoExpression, now + 250, 0, emotion);
  check(Face::ledRingBlendLayerCount() == 3, "a verb arriving during a fade joins it");
  Face::ledRingBlendTick(Face::kNoExpression, now + 375, 0, emotion);
  read();
  {
    // 625 ms in the spinning one is at 1.875 turns, LED 7.
    const float want[kLeds] = {0, 0, 0.375f, 0, 0, 0, 0, 0.375f};
    check(spotIs(want), "the verbs it interrupted keep their shares and keep playing");
  }
  Face::ledRingBlendTick(Face::kNoExpression, now + 750, 0, emotion);
  check(Face::ledRingBlendLayerCount() == 1, "and are gone when its fade is over");

  // More verbs than there are layers, all inside one fade: the faintest is
  // dropped and the rest still add up to the whole ring.
  Face::ledRingBlendReset();
  bool whole = true;
  for (uint32_t i = 0; i < 12; ++i) {
    const Face::Expression e = i % 3 == 0 ? spin : (i % 3 == 1 ? still : Face::kNoExpression);
    Face::ledRingBlendTick(e, now + i * 40, i * 40, emotion);
    read();
    for (uint8_t led = 0; led < kLeds; ++led) {
      if (fabsf(lights[led].scale - 0.3f) > 0.002f) whole = false;
    }
  }
  check(whole && Face::ledRingBlendLayerCount() <= 4,
        "verbs changing faster than they fade never dim or brighten the ring");

  FaceConfig::setActive(nullptr);
  Face::ledRingBlendReset();
}

// A verb whose first keyframe is not at 0 ms. The time before it is the end
// of the stretch that runs from the last keyframe round the end of the loop,
// not part of the first segment. Every built-in verb has a keyframe at 0, so
// the fixtures never play this.
void testBeforeFirstKeyframe() {
  using Face::FieldIndex;
  const Preset& builtin = FaceConfig::builtin();
  if (builtin.verbCount < 1) {
    printf("FAILED  the built-in has no verb to test a late first keyframe with\n");
    ++gFailures;
    return;
  }
  const Face::Expression verb = builtin.verbExpressions[0];
  const uint8_t field = (uint8_t)FieldIndex::LedSpotPos;

  static FaceConfig::VerbTimeline timeline;
  auto make = [&](uint32_t loop, uint32_t firstMs, uint32_t lastMs) {
    memset(&timeline, 0, sizeof(timeline));
    timeline.verb = verb;
    timeline.loop_duration_ms = loop;
    timeline.keyframe_count = 2;
    timeline.keyframes[0].time_ms = firstMs;
    timeline.keyframes[0].override_count = 1;
    timeline.keyframes[0].overrides[0] = {field, 0, 100};
    timeline.keyframes[1].time_ms = lastMs;
    timeline.keyframes[1].override_count = 1;
    timeline.keyframes[1].overrides[0] = {field, 400, 100};
  };
  Preset variant = builtin;
  variant.verbTimelines = &timeline;
  variant.verbTimelineCount = 1;
  FaceConfig::setActive(&variant);

  auto at = [&](uint32_t ms) -> int {
    bool has[(size_t)FieldIndex::Count];
    Face::ParamI16 vals[(size_t)FieldIndex::Count];
    Face::sampleVerbTimeline(verb, ms, has, vals);
    return has[field] ? vals[field].value : -1;
  };

  // 0 at 200 ms, 400 at 600 ms, in a loop of 1000: the way back from 400 to
  // 0 takes the 600 ms from 600 round to 200.
  make(1000, 200, 600);
  check(at(200) == 0 && at(400) == 200 && at(600) == 400, "between its keyframes a verb is as before");
  check(at(800) == 267 && at(999) == 134, "after the last keyframe it heads for the first");
  check(at(0) == 133 && at(100) == 67 && at(199) == 1,
        "before the first keyframe it is still on its way there from the last");
  check(at(1000) == at(0) && at(1100) == at(100), "and the same on every loop");
  bool smooth = true;
  for (uint32_t ms = 0; ms < 2000; ++ms) {
    const int a = at(ms);
    const int b = at(ms + 1);
    if (a < 0 || a > 400 || abs(b - a) > 2) smooth = false;
  }
  check(smooth, "a verb with a late first keyframe never jumps or leaves its keyframes' range");

  // Nothing promises that a keyframe is inside the loop. Such a verb cannot
  // play as drawn, but it must stay within what its keyframes say.
  bool sane = true;
  const uint32_t outside[][3] = {{1000, 200, 1100}, {1000, 200, 1500}, {1000, 1200, 1500}, {1000, 200, 200}};
  for (const auto& t : outside) {
    make(t[0], t[1], t[2]);
    for (uint32_t ms = 0; ms < 2000; ++ms) {
      const int v = at(ms);
      if (v < 0 || v > 400) sane = false;
    }
  }
  check(sane, "a keyframe past the end of the loop gives no value from outside the keyframes");

  FaceConfig::setActive(nullptr);
}

// The fixtures never show a face that holds still, or one asleep with no
// verb, so the breathing rule is checked here.
void testBreathing() {
  const Preset& builtin = FaceConfig::builtin();
  const Face::Expression resting = builtin.emotionExpressions[(uint8_t)builtin.restingEmotion];

  uint8_t still[FaceConfig::kMaxExpressions] = {};
  uint8_t breathing[FaceConfig::kMaxExpressions] = {};
  for (uint8_t i = 0; i < builtin.expressionCount; ++i) {
    still[i] = builtin.expressionFlags[i] & (uint8_t)~FaceConfig::kExpressionBreathes;
    breathing[i] = builtin.expressionFlags[i] | FaceConfig::kExpressionBreathes;
  }

  Preset breathes = builtin;
  breathes.expressionFlags = breathing;
  FaceConfig::setActive(&breathes);
  check(Face::faceBreathes(resting, Trigger::None), "an emotion that breathes, breathes");
  check(!Face::faceBreathes(resting, Trigger::Asleep), "nothing breathes while asleep");
  if (builtin.verbTimelineCount > 0) {
    check(!Face::faceBreathes(builtin.verbTimelines[0].verb, Trigger::Thinking),
          "a verb with a timeline is driven by it, not by the breath");
  }

  Preset holdsStill = builtin;
  holdsStill.expressionFlags = still;
  FaceConfig::setActive(&holdsStill);
  check(!Face::faceBreathes(resting, Trigger::None), "an emotion marked as holding still does not");

  FaceConfig::setActive(nullptr);
}

// ─── Blobs ───────────────────────────────────────────────────────────────

bool accepts(const Bytes& blob, const char** why = nullptr) {
  const char* error = nullptr;
  const bool ok = FaceConfig::checkPresetBlob(blob.data(), blob.size(), &error);
  if (why) *why = error;
  return ok;
}

void checkRefused(const Bytes& blob, const char* what) {
  const char* why = nullptr;
  const bool ok = accepts(blob, &why);
  check(!ok && why && *why, what);
}

// A blob with one section's contents replaced (and its header made to agree).
Bytes withSection(const Bytes& blob, const char* tag, const Bytes& body) {
  Bytes out(blob.begin(), blob.begin() + BlobWriter::kHeaderBytes);
  size_t pos = BlobWriter::kHeaderBytes;
  while (pos + 8 <= blob.size()) {
    const uint32_t n = (uint32_t)blob[pos + 4] | ((uint32_t)blob[pos + 5] << 8) |
                       ((uint32_t)blob[pos + 6] << 16) | ((uint32_t)blob[pos + 7] << 24);
    const size_t padded = ((size_t)n + 3u) & ~(size_t)3u;
    if (memcmp(&blob[pos], tag, 4) == 0) {
      BlobWriter::Out o;
      o.b = body;
      BlobWriter::section(out, tag, o);
    } else {
      out.insert(out.end(), blob.begin() + pos, blob.begin() + pos + 8 + padded);
    }
    pos += 8 + padded;
  }
  BlobWriter::fixLength(out);
  BlobWriter::fixCrc(out);
  return out;
}

Bytes sectionBytes(const Bytes& blob, const char* tag) {
  const BlobWriter::Found f = BlobWriter::find(blob, tag);
  return Bytes(blob.begin() + f.offset, blob.begin() + f.offset + f.size);
}

// A blob with bytes of one section overwritten, checksum made to agree.
Bytes patched(const Bytes& blob, const char* tag, size_t at, std::initializer_list<uint8_t> bytes) {
  Bytes out = blob;
  const BlobWriter::Found f = BlobWriter::find(out, tag);
  size_t i = f.offset + at;
  for (uint8_t b : bytes) out[i++] = b;
  BlobWriter::fixCrc(out);
  return out;
}

void testBlobRoundTrip() {
  const Preset& builtin = FaceConfig::builtin();
  const Bytes blob = BlobWriter::write(builtin, "fp_round_trip", 7);

  const char* why = nullptr;
  check(accepts(blob, &why), "the built-in, written as a blob, passes the check");
  if (why) printf("        %s\n", why);
  check(&FaceConfig::active() == &builtin, "checking a blob does not load it");

  FaceConfig::PresetInfo info = {};
  check(FaceConfig::readBlobHeader(blob.data(), blob.size(), &info, nullptr) &&
            !strcmp(info.id, "fp_round_trip") && info.version == 7 && !info.builtin,
        "a blob's header gives its preset and version");

  check(FaceConfig::loadPresetBlob(blob.data(), blob.size(), nullptr), "it loads");
  const Preset& loaded = FaceConfig::active();
  check(&loaded != &builtin, "a loaded preset is the active one");
  testWellFormed(loaded);
  check(BlobWriter::write(loaded, "fp_round_trip", 7) == blob,
        "what was loaded writes back as the same bytes");
  const FaceConfig::PresetInfo& active = FaceConfig::activeInfo();
  check(!strcmp(active.id, "fp_round_trip") && active.version == 7 && !active.builtin,
        "the active preset is known by the blob's ID and version");

  // A blob that is refused leaves the loaded preset alone.
  Bytes half(blob.begin(), blob.begin() + blob.size() / 2);
  check(!FaceConfig::loadPresetBlob(half.data(), half.size(), nullptr), "half a blob does not load");
  check(&FaceConfig::active() == &loaded, "and what was loaded stays active");

  FaceConfig::unloadPreset();
  check(&FaceConfig::active() == &builtin && FaceConfig::activeInfo().builtin,
        "unloading goes back to the built-in");
}

// A preset that differs from the built-in, loaded from its blob, runs.
void testBlobVariant() {
  const Preset& builtin = FaceConfig::builtin();
  Verb triggers[(size_t)Trigger::Count] = {};
  for (uint8_t i = 0; i < (uint8_t)Trigger::Count; ++i) triggers[i] = builtin.triggerVerbs[i];
  triggers[(size_t)Trigger::Asleep] = Verb::None;
  Preset variant = builtin;
  variant.triggerVerbs = triggers;
  variant.background = {16, 32, 48};
  variant.verbSim.strain_delay_ms = 1234;
  const Bytes blob = BlobWriter::write(variant, "fp_variant", 3);

  check(sultana_core_load_preset(blob.data(), blob.size()), "the core loads a blob");
  start();
  check(VerbSystem::currentTrigger() == Trigger::Asleep && VerbSystem::current() == Verb::None,
        "the loaded preset's triggers are obeyed");
  check(FaceConfig::active().verbSim.strain_delay_ms == 1234, "and its tuning is in use");
  run(40);
  const uint16_t* frame = SultanaHost::pushedFrame();
  check(frame && frame[0] == Face::rgb888To565(16, 32, 48), "and its background is drawn");
  char state[1024];
  sultana_core_state_json(state, sizeof(state));
  check(strstr(state, "\"preset\":\"fp_variant\"") && strstr(state, "\"preset_version\":3"),
        "the core's state names the preset");

  Bytes bad = blob;
  bad.pop_back();
  check(!sultana_core_load_preset(bad.data(), bad.size()) && *sultana_core_preset_error(),
        "the core refuses a damaged blob and says why");
  check(!strcmp(FaceConfig::activeInfo().id, "fp_variant"), "and keeps the preset it had");

  check(sultana_core_load_preset(nullptr, 0), "loading nothing goes back to the built-in");
  start();
  check(FaceConfig::activeInfo().builtin && VerbSystem::current() != Verb::None,
        "where asleep plays its verb again");

  // Triggers the blob does not know, and ones this firmware does not.
  const Bytes good = BlobWriter::write(builtin, "fp_triggers", 1);
  Bytes fewer = sectionBytes(good, "TRIG");
  fewer.resize(4 + 5);
  fewer[0] = 5;
  check(FaceConfig::loadPresetBlob(withSection(good, "TRIG", fewer).data(),
                                   withSection(good, "TRIG", fewer).size(), nullptr),
        "a blob written for fewer triggers loads");
  check(FaceConfig::verbForTrigger(Trigger::Celebrating) == Verb::None &&
            FaceConfig::verbForTrigger(Trigger::Thinking) == builtin.triggerVerbs[1],
        "the triggers it lacks play nothing");
  Bytes more = sectionBytes(good, "TRIG");
  more[0] = (uint8_t)(more[0] + 2);
  more.push_back(1);
  more.push_back(1);
  check(accepts(withSection(good, "TRIG", more)), "a blob written for more triggers loads");
  FaceConfig::unloadPreset();
  start();
}

void testBlobDamage() {
  const Preset& builtin = FaceConfig::builtin();
  const Bytes good = BlobWriter::write(builtin, "fp_damage", 1);
  check(accepts(good), "the undamaged blob is accepted");

  // Cut short, at every length.
  int accepted = 0;
  for (size_t n = 0; n < good.size(); ++n) {
    const char* why = nullptr;
    if (FaceConfig::checkPresetBlob(good.data(), n, &why)) ++accepted;
  }
  check(accepted == 0, "a blob cut short anywhere is refused");
  accepted = 0;
  for (size_t n = BlobWriter::kHeaderBytes; n < good.size(); ++n) {
    Bytes cut(good.begin(), good.begin() + n);
    BlobWriter::fixLength(cut);
    BlobWriter::fixCrc(cut);
    if (accepts(cut)) ++accepted;
  }
  check(accepted == 0, "and still refused when its length and checksum are made to agree");

  // One bit wrong, anywhere.
  accepted = 0;
  for (size_t i = 0; i < good.size(); ++i) {
    Bytes flipped = good;
    flipped[i] ^= 0x10;
    if (accepts(flipped)) ++accepted;
  }
  check(accepted == 0, "a blob with any one bit changed fails its checksum");

  // The header.
  checkRefused(BlobWriter::write(builtin, "fp_damage", 1, 2), "a format this firmware does not read");
  checkRefused(BlobWriter::write(builtin, "", 1), "an empty ID");
  checkRefused(BlobWriter::write(builtin, "Not A Name", 1), "an ID that is not a name");
  {
    Bytes b = good;
    b[6] = 52;  // header size
    BlobWriter::fixCrc(b);
    checkRefused(b, "a header of another size");
    b = good;
    b.insert(b.end(), 4, 0);
    BlobWriter::fixLength(b);
    BlobWriter::fixCrc(b);
    checkRefused(b, "bytes after the last section");
    b = good;
    b[8] = 0xFF, b[9] = 0xFF, b[10] = 0xFF, b[11] = 0x7F;  // length
    BlobWriter::fixCrc(b);
    checkRefused(b, "a length far past the limit");
  }

  // The sections.
  {
    Bytes b = good;
    const BlobWriter::Found names = BlobWriter::find(b, "EXNM");
    memcpy(&b[names.offset - 8], "ZZZZ", 4);
    BlobWriter::fixCrc(b);
    checkRefused(b, "a section missing");
    b = good;
    memcpy(&b[names.offset - 8], "EXPR", 4);
    BlobWriter::fixCrc(b);
    checkRefused(b, "a section given twice");
    b = good;
    b[names.offset - 4] = 0xFF, b[names.offset - 3] = 0xFF, b[names.offset - 2] = 0xFF;
    BlobWriter::fixCrc(b);
    checkRefused(b, "a section longer than the blob");
  }

  // Counts past what the firmware has room for.
  checkRefused(patched(good, "EXPR", 0, {0}), "no expressions");
  checkRefused(patched(good, "EXPR", 0, {(uint8_t)(FaceConfig::kMaxExpressions + 1)}), "too many expressions");
  checkRefused(patched(good, "EMOT", 0, {0}), "no emotions");
  checkRefused(patched(good, "EMOT", 0, {(uint8_t)(FaceConfig::kMaxEmotions + 1)}), "too many emotions");
  checkRefused(patched(good, "VERB", 0, {(uint8_t)(FaceConfig::kMaxVerbs + 2)}), "too many verbs");
  checkRefused(patched(good, "TIML", 0, {(uint8_t)(FaceConfig::kMaxVerbs + 1)}), "too many timelines");
  checkRefused(patched(good, "TIML", 5, {(uint8_t)(FaceConfig::kVerbKeyframesMax + 1)}), "too many keyframes");
  checkRefused(patched(good, "TIML", 16, {(uint8_t)(FaceConfig::kVerbKeyframeOverridesMax + 1)}),
               "too many overrides in a keyframe");
  checkRefused(patched(good, "SNDS", 0, {(uint8_t)(FaceConfig::kMaxVerbs + 1)}), "too many sounds");
  checkRefused(patched(good, "SNDS", 6, {(uint8_t)(FaceConfig::kVerbSoundNotesMax + 1)}), "too many notes");
  checkRefused(patched(good, "TRIS", 0, {(uint8_t)(FaceConfig::kMaxAnchors + 1), 0}), "too many anchors");
  checkRefused(patched(good, "TRIS", 2, {(uint8_t)(FaceConfig::kMaxTriangles + 1), 0}), "too many triangles");
  checkRefused(patched(good, "BASE", 0, {(uint8_t)((uint8_t)Face::FieldIndex::Count - 1)}),
               "rows of another number of fields");

  // Indices that point outside their tables, and values the firmware
  // cannot use. Each is one change to a copy of the built-in.
  const float nan = nanf("");
  {
    Preset p = builtin;
    p.restingEmotion = (EmotionSystem::NamedEmotion)builtin.emotionCount;
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a resting emotion that is not an emotion");
  }
  {
    std::vector<EmotionSystem::NamedEmotion> pick(builtin.pickOrder, builtin.pickOrder + builtin.emotionCount);
    pick[0] = pick[1];
    Preset p = builtin;
    p.pickOrder = pick.data();
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a pick order that names an emotion twice");
  }
  {
    std::vector<Face::Expression> rows(builtin.emotionExpressions, builtin.emotionExpressions + builtin.emotionCount);
    Preset p = builtin;
    p.emotionExpressions = rows.data();
    rows[0] = (Face::Expression)builtin.expressionCount;
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "an emotion whose row does not exist");
    rows[0] = builtin.verbExpressions[1];
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "an emotion whose row is a verb's");
  }
  {
    std::vector<FaceConfig::EmotionPoint> points(builtin.emotionPoints, builtin.emotionPoints + builtin.emotionCount);
    Preset p = builtin;
    p.emotionPoints = points.data();
    points[0].v = nan;
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "an emotion at a point that is not a number");
    points[0].v = 3.0f;
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "an emotion outside the mood's range");
  }
  {
    std::vector<EmotionSystem::Anchor> anchors(builtin.anchors, builtin.anchors + builtin.anchorCount);
    Preset p = builtin;
    p.anchors = anchors.data();
    anchors[0].emotion = (EmotionSystem::NamedEmotion)builtin.emotionCount;
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "an anchor for an emotion that does not exist");
    anchors[0] = builtin.anchors[0];
    anchors[0].a = nan;
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "an anchor that is not a number");
  }
  if (builtin.triangleCount > 0) {
    std::vector<EmotionSystem::Triangle> triangles(builtin.triangles, builtin.triangles + builtin.triangleCount);
    triangles[0].i2 = builtin.anchorCount;
    Preset p = builtin;
    p.triangles = triangles.data();
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a triangle with a corner that is not an anchor");
  }
  {
    std::vector<Face::Expression> rows(builtin.verbExpressions, builtin.verbExpressions + builtin.verbCount);
    rows[1] = builtin.emotionExpressions[0];
    Preset p = builtin;
    p.verbExpressions = rows.data();
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a verb whose row is an emotion's");
  }
  {
    Verb triggers[(size_t)Trigger::Count] = {};
    for (uint8_t i = 0; i < (uint8_t)Trigger::Count; ++i) triggers[i] = builtin.triggerVerbs[i];
    triggers[(size_t)Trigger::Reading] = (Verb)builtin.verbCount;
    Preset p = builtin;
    p.triggerVerbs = triggers;
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a trigger that plays a verb that does not exist");
  }
  if (builtin.verbTimelineCount > 0) {
    std::vector<FaceConfig::VerbTimeline> timelines(builtin.verbTimelines,
                                                    builtin.verbTimelines + builtin.verbTimelineCount);
    Preset p = builtin;
    p.verbTimelines = timelines.data();
    FaceConfig::VerbTimeline& t = timelines[0];
    t.verb = builtin.emotionExpressions[0];
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a timeline for an emotion");
    t = builtin.verbTimelines[0];
    t.keyframe_count = 2;
    t.keyframes[0].time_ms = 500;
    t.keyframes[1].time_ms = 100;
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "keyframes out of order");
    t = builtin.verbTimelines[0];
    t.keyframe_count = 1;
    t.keyframes[0].override_count = 1;
    t.keyframes[0].overrides[0] = {(uint8_t)Face::FieldIndex::Count, 0, 50};
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a keyframe that sets a field that does not exist");
    t.keyframes[0].overrides[0] = {0, 0, 101};
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a keyframe with a strength over 100");
    t.keyframes[0].overrides[0] = {(uint8_t)Face::FieldIndex::RingG, 256, 100};
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a keyframe that sets a field outside its range");
  }
  if (builtin.verbSoundCount > 0) {
    std::vector<FaceConfig::VerbSound> sounds(builtin.verbSounds, builtin.verbSounds + builtin.verbSoundCount);
    Preset p = builtin;
    p.verbSounds = sounds.data();
    FaceConfig::VerbSound& s = sounds[0];
    s.note_count = 1;
    s.notes[0] = {0, 100, 60, FaceConfig::SoundWave::Sine, 50, 0, 0, 0, 100, 0};
    check(accepts(BlobWriter::write(p, "fp_damage", 1)), "a verb with a note is accepted");
    s.notes[0].wave = (FaceConfig::SoundWave)9;
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a note with a waveform that does not exist");
    s.notes[0].wave = FaceConfig::SoundWave::Sine;
    s.notes[0].amplitude = 101;
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a note louder than 100");
    s.notes[0].amplitude = 50;
    s.notes[0].midi = 3;
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a note below the range");
  }
  {
    std::vector<Face::FaceParams> rows(builtin.baseTargets, builtin.baseTargets + builtin.expressionCount);
    rows[0].eye_dy.strength = 101;
    Preset p = builtin;
    p.baseTargets = rows.data();
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a field with a strength over 100");
    rows[0] = builtin.baseTargets[0];
    rows[0].ring_r.value = -200;
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a ring colour below zero");
    rows[0] = builtin.baseTargets[0];
    rows[0].eye_rx.value = 30000;
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "an eye wider than the screen");
  }
  {
    std::vector<FaceConfig::IdleAnimRow> idle(builtin.idleAnim, builtin.idleAnim + builtin.expressionCount);
    idle[0].gaze_style = (FaceConfig::GazeStyle)9;
    Preset p = builtin;
    p.idleAnim = idle.data();
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a gaze style that does not exist");
  }
  {
    std::vector<uint8_t> flags(builtin.expressionFlags, builtin.expressionFlags + builtin.expressionCount);
    flags[0] |= 0x80;
    Preset p = builtin;
    p.expressionFlags = flags.data();
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "an expression flag this firmware does not know");
  }
  {
    std::vector<const char*> names(builtin.verbSlugs, builtin.verbSlugs + builtin.verbCount);
    Preset p = builtin;
    p.verbSlugs = names.data();
    names[1] = "";
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "an empty name");
    names[1] = "Has Spaces";
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a name with characters that are not allowed");
    names[1] = "a_name_that_goes_on_for_longer_than_any_name_may";
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a name that is too long");
  }

  // What the firmware divides by.
  {
    Preset p = builtin;
    p.emotionSim.tau_ms_valence = 0.0f;
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "an emotion time constant of zero");
    p = builtin;
    p.emotionSim.tau_ms_raw_follow = nan;
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a time constant that is not a number");
    p = builtin;
    p.emotionSim.baseline_activation = 1.5f;
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a baseline outside the mood's range");
    p = builtin;
    p.frameAnim.emotion_geometry_smooth_tau_ms = 0.0f;
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "an animation time constant of zero");
    p = builtin;
    p.frameAnim.tick_interval_ms = 0;
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a frame interval of zero");
    p = builtin;
    p.frameAnim.progress_fade_ms = 0;
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a fade of zero");
    p = builtin;
    p.frameAnim.default_gaze_move_ms = 0;
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a default gaze move of zero");
    p = builtin;
    p.frameAnim.breath_eye_amp_px = INFINITY;
    checkRefused(BlobWriter::write(p, "fp_damage", 1), "a breath that is not finite");
  }
}

// Every field at the least it may be, and at the most, in every emotion and
// in a verb's keyframes: the loader accepts these, so the face must draw
// them, and the arm and LEDs take them, without reading or writing out of
// bounds or computing something undefined.
void testFieldExtremes() {
  const Preset& builtin = FaceConfig::builtin();
  for (int pass = 0; pass < 2; ++pass) {
    std::vector<Face::FaceParams> rows(builtin.baseTargets, builtin.baseTargets + builtin.expressionCount);
    std::vector<FaceConfig::VerbTimeline> timelines(builtin.verbTimelines,
                                                    builtin.verbTimelines + builtin.verbTimelineCount);
    for (uint8_t f = 0; f < (uint8_t)Face::FieldIndex::Count; ++f) {
      const int16_t v = pass == 0 ? Face::kFieldRanges[f].min : Face::kFieldRanges[f].max;
      for (uint8_t i = 0; i < builtin.expressionCount; ++i) {
        if (!(builtin.expressionFlags[i] & FaceConfig::kExpressionIsEmotion)) continue;
        Face::fieldMutRef(rows[i], (Face::FieldIndex)f) = {v, 100};
      }
    }
    for (FaceConfig::VerbTimeline& t : timelines) {
      // Two keyframes, swinging every field from one end of its range to the other.
      t.loop_duration_ms = 120;
      t.keyframe_count = 2;
      for (uint8_t k = 0; k < 2; ++k) {
        t.keyframes[k].time_ms = k * 60u;
        t.keyframes[k].override_count = (uint8_t)Face::FieldIndex::Count;
        for (uint8_t f = 0; f < (uint8_t)Face::FieldIndex::Count; ++f) {
          const bool low = (pass == 0) == (k == 0);
          const int16_t v = low ? Face::kFieldRanges[f].min : Face::kFieldRanges[f].max;
          t.keyframes[k].overrides[f] = {f, v, 100};
        }
      }
    }
    Preset p = builtin;
    p.baseTargets = rows.data();
    p.verbTimelines = timelines.data();
    const Bytes blob = BlobWriter::write(p, "fp_extremes", 1);
    const char* why = nullptr;
    const bool ok = accepts(blob, &why);
    check(ok, pass == 0 ? "every field at its least is accepted" : "every field at its most is accepted");
    if (!ok) {
      if (why) printf("        %s\n", why);
      continue;
    }
    sultana_core_load_preset(blob.data(), blob.size());
    start();
    // Mood at each corner, then every verb the preset has.
    const char* corners[] = {"{\"type\":\"setValence\",\"v\":1}", "{\"type\":\"setArousal\",\"a\":1}",
                             "{\"type\":\"setValence\",\"v\":-1}", "{\"type\":\"setArousal\",\"a\":0}"};
    VerbSystem::clearVerb();
    for (const char* c : corners) {
      inject(c);
      run(140);
    }
    for (uint8_t v = 1; v < FaceConfig::active().verbCount; ++v) {
      VerbSystem::setVerb((Verb)v);
      run(140);
    }
  }
  sultana_core_load_preset(nullptr, 0);
  start();
  check(true, "extremes drawn");
}

// Random damage with the checksum made to agree, so that it is the checks on
// the contents that are tried. Whatever is accepted must be a preset the
// firmware can run: well formed, and safe to draw and to play verbs from.
void testBlobFuzz() {
  const Bytes good = BlobWriter::write(FaceConfig::builtin(), "fp_fuzz", 1);
  const char* env = getenv("PRESET_FUZZ");
  const int rounds = env ? atoi(env) : 400;

  uint32_t rng = 0x9E3779B9u;
  auto next = [&rng]() {
    rng ^= rng << 13;
    rng ^= rng >> 17;
    rng ^= rng << 5;
    return rng;
  };

  int accepted = 0;
  int malformed = 0;
  for (int i = 0; i < rounds; ++i) {
    Bytes b = good;
    const int changes = 1 + (int)(next() % 4);
    for (int c = 0; c < changes; ++c) {
      const size_t at = next() % b.size();
      switch (next() % 4) {
        case 0: b[at] = 0x00; break;
        case 1: b[at] = 0xFF; break;
        case 2: b[at] ^= (uint8_t)(1u << (next() % 8)); break;
        default: b[at] = (uint8_t)next(); break;
      }
    }
    BlobWriter::fixCrc(b);
    if (!sultana_core_load_preset(b.data(), b.size())) continue;
    ++accepted;

    const int before = gFailures;
    testWellFormed(FaceConfig::active());
    if (failuresSince(before)) {
      ++malformed;
      gFailures = before;
    }

    // Draw with it and play verbs from it.
    start();
    event("{\"kind\":\"turn.started\"}");
    run(60);
    event("{\"kind\":\"activity.started\",\"activity\":{\"id\":\"f\",\"kind\":\"file.read\","
          "\"tool\":\"Read\",\"summary\":\"a\"}}");
    run(60);
    event("{\"kind\":\"turn.ended\",\"cause\":\"completed\"}");
    run(60);
  }
  check(malformed == 0, "no damaged blob that the loader accepts is malformed");
  check(accepted > 0 && accepted < rounds, "the fuzzer's blobs are some accepted, some refused");
  printf("preset fuzz: %d damaged blobs, %d accepted and run\n", rounds, accepted);

  sultana_core_load_preset(nullptr, 0);
  start();
}

// ─── Stored presets ──────────────────────────────────────────────────────
//
// app/StoredPreset.cpp over the host's in-memory store: a "robot" that can
// be restarted, crashed and damaged at will. What must hold is that no
// sequence leaves it starting on a preset that has not proven itself while
// one that has is thrown away.

using PresetStore::kNone;
using PresetStore::kSlotA;
using PresetStore::kSlotB;
using StoredPreset::Staged;

uint32_t gLoopMs = 0;

// Nothing in memory survives a restart; the store does.
void restart(bool afterCrash = false, const char* setAside = nullptr) {
  SultanaHost::presetStoreSetCrashed(afterCrash);
  StoredPreset::begin(true, setAside);
}

// The main loop running for a while.
void loopFor(uint32_t ms) {
  for (uint32_t t = 0; t <= ms; t += 100) StoredPreset::tick(gLoopMs + t);
  gLoopMs += ms;
}

bool running(const char* id, uint32_t version) {
  const FaceConfig::PresetInfo& info = FaceConfig::activeInfo();
  return !info.builtin && !strcmp(info.id, id) && info.version == version;
}

bool runningBuiltin() { return FaceConfig::activeInfo().builtin && &FaceConfig::active() == &FaceConfig::builtin(); }

bool refusedIs(const char* id, uint32_t version) {
  StoredPreset::Refused r;
  return StoredPreset::refused(r) && !strcmp(r.id, id) && r.version == version && r.reason[0];
}

bool nothingRefused() {
  StoredPreset::Refused r;
  return !StoredPreset::refused(r);
}

Staged stage(const Bytes& blob) {
  const char* why = nullptr;
  const Staged result = StoredPreset::stage(blob.data(), blob.size(), &why);
  check((result == Staged::Ok) == (why == nullptr), "staging says why exactly when it does not succeed");
  return result;
}

// A robot that has downloaded @p blob, tried it and kept it.
void keep(const Bytes& blob) {
  check(stage(blob) == Staged::Ok, "a good blob is staged");
  restart();
  loopFor(StoredPreset::kTrialMs + 1000);
}

void testStoredPresets() {
  SultanaHost::presetStoreUseDirectory(nullptr);
  const Preset& builtin = FaceConfig::builtin();
  const Bytes a1 = BlobWriter::write(builtin, "fp_a", 1);
  const Bytes a2 = BlobWriter::write(builtin, "fp_a", 2);
  const Bytes a3 = BlobWriter::write(builtin, "fp_a", 3);
  const Bytes a4 = BlobWriter::write(builtin, "fp_a", 4);
  const Bytes b1 = BlobWriter::write(builtin, "fp_b", 1);
  PresetStore::State& state = SultanaHost::presetStoreState();
  auto slot = [](uint8_t s) -> std::vector<uint8_t>& { return SultanaHost::presetStoreSlot(s); };

  // A robot with nothing stored.
  SultanaHost::presetStoreWipe();
  restart();
  check(runningBuiltin() && StoredPreset::inUse() && !StoredPreset::onTrial() && nothingRefused(),
        "a robot with nothing stored runs the built-in");
  loopFor(40000);
  check(SultanaHost::presetStoreStateWrites() == 0, "and writes nothing to its record");

  // The first download: staged, tried, kept.
  check(stage(a1) == Staged::Ok, "a downloaded preset is staged");
  check(runningBuiltin(), "staging changes nothing that is running");
  check(state.trial == kSlotA && !state.trialStarted && state.active == kNone, "it waits in a slot, marked for trial");
  restart();
  check(running("fp_a", 1) && StoredPreset::onTrial(), "the next start runs it, on trial");
  check(state.trialStarted, "and has marked the trial as started before loading it");
  loopFor(29000);
  check(StoredPreset::onTrial() && state.active == kNone, "29 s is not long enough to keep it");
  loopFor(2000);
  check(!StoredPreset::onTrial() && state.active == kSlotA && state.trial == kNone && !state.trialStarted,
        "after 30 s of the loop it is kept");
  const uint32_t writes = SultanaHost::presetStoreStateWrites();
  restart();
  loopFor(40000);
  check(running("fp_a", 1) && !StoredPreset::onTrial(), "and every start after runs it");
  check(SultanaHost::presetStoreStateWrites() == writes, "an ordinary start writes nothing to the record");

  // A newer version never overwrites the one that works.
  check(stage(a2) == Staged::Ok && state.trial == kSlotB, "a newer version goes in the other slot");
  check(slot(kSlotA) == a1, "the kept preset's slot is untouched");
  check(stage(a3) == Staged::Busy, "nothing more is staged until that one has been tried");
  restart();
  check(running("fp_a", 2) && StoredPreset::onTrial(), "the robot restarts onto the new version");
  check(stage(a3) == Staged::Busy && slot(kSlotA) == a1, "and takes no other while it is on trial");
  loopFor(10000);
  restart();  // it did not last: the power went, or it brought the robot down
  check(running("fp_a", 1) && !StoredPreset::onTrial(), "a trial cut short puts the robot back on what it ran before");
  check(refusedIs("fp_a", 2), "and the version that failed is remembered as refused");
  check(state.active == kSlotA && state.trial == kNone && !state.trialStarted, "with the record back as it was");
  restart();
  check(running("fp_a", 1) && refusedIs("fp_a", 2), "which stays so over further starts");

  // What to download.
  {
    const FaceConfig::PresetInfo now = FaceConfig::activeInfo();
    check(!StoredPreset::shouldFetch(now, "fp_a", 2, "fp_a", 2), "a refused version is not fetched again");
    check(StoredPreset::shouldFetch(now, "fp_a", 2, "fp_a", 3), "a newer version than the refused one is");
    check(!StoredPreset::shouldFetch(now, "fp_a", 2, "fp_a", 1), "the version already running is not");
    check(StoredPreset::shouldFetch(now, "fp_a", 2, "fp_b", 1), "another preset is, whatever its version");
    check(StoredPreset::shouldFetch(now, "", 0, "fp_a", 2), "with nothing refused, a newer version is");
    check(!StoredPreset::shouldFetch(now, nullptr, 0, "", 5) && !StoredPreset::shouldFetch(now, nullptr, 0, nullptr, 5),
          "a preset with no ID is not");
    const FaceConfig::PresetInfo onBuiltin = {"builtin", 0, true};
    check(StoredPreset::shouldFetch(onBuiltin, "", 0, "fp_a", 1), "a robot on the built-in fetches the preset it is given");
  }

  // The slots take turns, and a kept preset clears what was refused.
  keep(a3);
  check(running("fp_a", 3) && state.active == kSlotB && nothingRefused(), "a later version, kept, is the active slot");
  check(stage(a4) == Staged::Ok && state.trial == kSlotA && slot(kSlotB) == a3, "and the next goes where the old one was");
  restart();
  restart();
  check(running("fp_a", 3) && refusedIs("fp_a", 4) && state.active == kSlotB, "which, failing, leaves the robot on the later one");

  // With nothing to go back to, the built-in.
  SultanaHost::presetStoreWipe();
  restart();
  check(stage(b1) == Staged::Ok, "a first preset is staged");
  restart();
  restart(true);  // the trial start ended in a crash
  check(runningBuiltin() && refusedIs("fp_b", 1) && state.active == kNone && state.trial == kNone,
        "a first preset that fails its trial leaves the robot on the built-in");

  // What is not a preset is not kept.
  SultanaHost::presetStoreWipe();
  restart();
  keep(a1);
  {
    const PresetStore::State before = state;
    const Bytes half(a2.begin(), a2.begin() + a2.size() / 2);
    Bytes flipped = a2;
    flipped[flipped.size() / 2] ^= 0x10;
    const Bytes newer = BlobWriter::write(builtin, "fp_a", 2, 2);
    check(stage(half) == Staged::Refused && stage(flipped) == Staged::Refused && stage(newer) == Staged::Refused &&
              stage(Bytes()) == Staged::Refused,
          "a damaged blob, or one in a layout this firmware does not read, is refused");
    check(state.trial == kNone && state.active == before.active && slot(kSlotB).empty() && slot(kSlotA) == a1 &&
              running("fp_a", 1),
          "and nothing has changed");
  }

  // A store that will not take a write.
  SultanaHost::presetStoreFailWrites(true);
  check(stage(a2) == Staged::StoreFailed && state.trial == kNone, "a preset that cannot be written is not put on trial");
  SultanaHost::presetStoreFailWrites(false);
  check(stage(a2) == Staged::Ok, "it is staged once the store works");
  SultanaHost::presetStoreFailWrites(true);
  restart();
  check(running("fp_a", 1) && !StoredPreset::onTrial(),
        "a start that cannot mark the trial as started does not try the preset");
  SultanaHost::presetStoreFailWrites(false);
  restart();
  check(running("fp_a", 2) && StoredPreset::onTrial(), "and tries it once the mark can be written");
  loopFor(31000);
  check(running("fp_a", 2) && state.active == kSlotB, "after which it is kept as usual");

  // A kept preset whose slot has gone bad.
  slot(kSlotB)[slot(kSlotB).size() / 3] ^= 0x01;
  restart();
  check(runningBuiltin() && state.active == kNone && nothingRefused(),
        "a kept preset that no longer loads leaves the robot on the built-in, with nothing refused");
  check(StoredPreset::shouldFetch(FaceConfig::activeInfo(), "", 0, "fp_a", 2), "so it is fetched again");
  keep(a2);
  slot(state.active).clear();
  restart();
  check(runningBuiltin() && state.active == kNone, "the same when its slot is empty");

  // Crashes.
  SultanaHost::presetStoreWipe();
  restart();
  keep(a1);
  restart(true);
  check(running("fp_a", 1) && state.crashes == 1, "one start after a crash is counted, and the preset still runs");
  restart(false);
  check(running("fp_a", 1) && state.crashes == 1, "a restart that was not a crash is not counted");
  loopFor(31000);
  check(state.crashes == 0, "30 s of running clears the count");
  restart(true);
  restart(true);
  check(running("fp_a", 1) && state.crashes == 2, "two crashed starts in a row are not enough");
  restart(true);
  check(runningBuiltin() && refusedIs("fp_a", 1) && state.active == kNone && state.crashes == 0,
        "the third sends the robot back to the built-in and refuses the preset");
  restart(true);
  check(runningBuiltin() && refusedIs("fp_a", 1), "where it stays, however it restarts");

  // The built-in chosen.
  SultanaHost::presetStoreWipe();
  restart();
  check(!StoredPreset::useBuiltin() && SultanaHost::presetStoreStateWrites() == 0,
        "choosing the built-in on a robot already on it does nothing");
  keep(a1);
  StoredPreset::refuse("fp_b", 9, "for the test");
  check(refusedIs("fp_b", 9), "a preset can be refused by name");
  check(StoredPreset::useBuiltin(), "choosing the built-in while a stored preset runs asks for a restart");
  check(state.active == kNone && state.trial == kNone && slot(kSlotA).empty() && slot(kSlotB).empty() && nothingRefused(),
        "and has emptied the store, with nothing refused");
  restart();
  check(runningBuiltin(), "the restart is onto the built-in");
  StoredPreset::refuse("fp_b", 9, "for the test");
  restart();
  check(refusedIs("fp_b", 9), "a refusal survives a restart");
  check(!StoredPreset::useBuiltin() && nothingRefused(), "and is forgotten when the built-in is chosen");
  StoredPreset::refuse("fp_b", 9, "for the test");
  StoredPreset::forgetRefused();
  restart();
  check(nothingRefused(), "or when told to forget it");

  // The escape.
  keep(a1);
  check(StoredPreset::setAside("set aside in the test"), "setting a running preset aside asks for a restart");
  check(state.active == kNone && slot(kSlotA).empty() && slot(kSlotB).empty() && refusedIs("fp_a", 1),
        "the store is emptied and that preset refused");
  restart();
  check(runningBuiltin() && refusedIs("fp_a", 1), "so the robot starts on the built-in and will not fetch it back");
  StoredPreset::forgetRefused();
  keep(a1);
  restart(false, "the button");
  check(runningBuiltin() && refusedIs("fp_a", 1) && state.active == kNone && slot(kSlotA).empty(),
        "the escape at start-up sets the kept preset aside without loading it");
  StoredPreset::forgetRefused();
  keep(a1);
  check(stage(b1) == Staged::Ok, "another preset is staged");
  restart(false, "the button");
  check(runningBuiltin() && refusedIs("fp_b", 1) && state.trial == kNone && state.active == kNone,
        "with a preset waiting to be tried, the escape refuses that one");
  SultanaHost::presetStoreWipe();
  restart(false, "the button");
  check(runningBuiltin() && nothingRefused(), "the escape with nothing stored refuses nothing");

  // Long text is cut, not overrun.
  StoredPreset::refuse("fp_abcdefghijklmnopqrstuvwxyz0123456789", 1,
                       "a reason that goes on for a good deal longer than the sixty-three characters there is room for");
  {
    StoredPreset::Refused r;
    check(StoredPreset::refused(r) && strlen(r.id) == FaceConfig::kPresetIdMax && strlen(r.reason) == sizeof(r.reason) - 1,
          "an ID or a reason that is too long is cut to fit");
  }

  // A robot that is not on a hosted bridge, or cannot keep presets.
  SultanaHost::presetStoreWipe();
  restart();
  keep(a1);
  StoredPreset::begin(false);
  check(runningBuiltin() && !StoredPreset::inUse(), "a robot not on a hosted bridge runs the built-in");
  check(state.active == kSlotA && slot(kSlotA) == a1, "and leaves its store alone");
  check(stage(a2) == Staged::Unavailable && !StoredPreset::useBuiltin() && !StoredPreset::setAside("no") && nothingRefused(),
        "nothing can be staged, chosen or set aside on it");
  loopFor(40000);
  restart();
  check(running("fp_a", 1), "back on a hosted bridge, it runs what it kept");
  SultanaHost::presetStoreSetAvailable(false);
  restart();
  check(runningBuiltin() && !StoredPreset::inUse() && state.active == kSlotA,
        "a robot whose store is not there runs the built-in");

  SultanaHost::presetStoreWipe();
  StoredPreset::begin(false);
}

// ─── Asking the bridge ───────────────────────────────────────────────────
//
// app/PresetCheck.cpp: what a device sends when it asks which preset to run,
// and what each answer means. The robots and the desktop apps share it.

uint32_t headerU32(const Bytes& blob, size_t at) {
  return (uint32_t)blob[at] | ((uint32_t)blob[at + 1] << 8) | ((uint32_t)blob[at + 2] << 16) |
         ((uint32_t)blob[at + 3] << 24);
}

// The bridge's answer for a preset whose blob is @p blob.
std::string answerFor(const char* id, uint32_t version, const Bytes& blob) {
  char json[256];
  snprintf(json, sizeof(json),
           "{\"preset\":{\"id\":\"%s\",\"name\":\"Test\",\"version\":%u,\"format\":1,\"size\":%u,\"crc32\":%u}}",
           id, (unsigned)version, (unsigned)blob.size(), (unsigned)headerU32(blob, 12));
  return json;
}

PresetCheck::Answer readAnswer(int status, const std::string& json, const FaceConfig::PresetInfo& running,
                               const StoredPreset::Refused* refused, PresetCheck::Wanted& wanted) {
  JsonDocument doc;
  if (deserializeJson(doc, json)) doc.clear();
  return PresetCheck::read(status, doc, running, refused, wanted);
}

void testPresetCheck() {
  using PresetCheck::Answer;
  const Preset& builtin = FaceConfig::builtin();
  const Bytes a1 = BlobWriter::write(builtin, "fp_a", 1);
  const Bytes a2 = BlobWriter::write(builtin, "fp_a", 2);
  const FaceConfig::PresetInfo onBuiltin = {"builtin", 0, true};
  const FaceConfig::PresetInfo onA1 = {"fp_a", 1, false};
  const StoredPreset::Refused refusedA2 = {"fp_a", 2, "it would not load"};
  PresetCheck::Wanted wanted;

  // What is sent.
  JsonDocument ask;
  PresetCheck::request(onBuiltin, nullptr, ask);
  std::string body;
  serializeJson(ask, body);
  check(body == "{\"format\":1,\"running\":{\"id\":\"builtin\",\"version\":0}}",
        "the check says which layout is read and what is running");
  PresetCheck::request(onA1, &refusedA2, ask);
  body.clear();
  serializeJson(ask, body);
  check(body == "{\"format\":1,\"running\":{\"id\":\"fp_a\",\"version\":1},"
                "\"failed\":{\"id\":\"fp_a\",\"version\":2,\"reason\":\"it would not load\"}}",
        "and what was refused, with the reason");
  const StoredPreset::Refused nothing = {"", 0, ""};
  PresetCheck::request(onA1, &nothing, ask);
  check(ask["failed"].isUnbound(), "nothing refused sends no refusal");
  char path[64];
  PresetCheck::blobPath(path, sizeof(path));
  check(!strcmp(path, "/api/device/preset/blob?format=1"), "the blob is asked for in the layout this build reads");

  // What comes back.
  for (int status : {404, 409, 401, 403}) {
    check(readAnswer(status, "{\"error\":\"x\"}", onA1, nullptr, wanted) == Answer::NotOffered,
          "a bridge with nothing to offer leaves the device as it is");
  }
  for (int status : {0, -1, 500, 502}) {
    check(readAnswer(status, "", onA1, nullptr, wanted) == Answer::NoAnswer, "no answer is no answer");
  }
  check(readAnswer(200, "not json", onA1, nullptr, wanted) == Answer::NoAnswer &&
            readAnswer(200, "{}", onA1, nullptr, wanted) == Answer::NoAnswer &&
            readAnswer(200, "{\"preset\":{\"version\":3}}", onA1, nullptr, wanted) == Answer::NoAnswer &&
            readAnswer(200, "{\"preset\":{\"id\":\"fp_abcdefghijklmnopqrstuvwxyz\",\"version\":3}}", onA1, nullptr,
                       wanted) == Answer::NoAnswer,
        "nor is an answer that makes no sense");
  check(readAnswer(200, "{\"preset\":null}", onA1, nullptr, wanted) == Answer::Builtin, "null is the built-in");
  check(readAnswer(200, answerFor("fp_a", 1, a1), onBuiltin, nullptr, wanted) == Answer::Fetch &&
            !strcmp(wanted.id, "fp_a") && wanted.version == 1 && wanted.size == a1.size() &&
            wanted.crc32 == headerU32(a1, 12),
        "a preset the device is not running is to be fetched, as described");
  check(readAnswer(200, answerFor("fp_a", 1, a1), onA1, nullptr, wanted) == Answer::UpToDate,
        "the version already running is not");
  check(readAnswer(200, answerFor("fp_a", 2, a2), onA1, nullptr, wanted) == Answer::Fetch, "a newer version is");
  check(readAnswer(200, answerFor("fp_a", 2, a2), onA1, &refusedA2, wanted) == Answer::UpToDate && wanted.version == 2,
        "unless it is the one refused");

  // The download.
  readAnswer(200, answerFor("fp_a", 2, a2), onA1, nullptr, wanted);
  check(PresetCheck::isBlob(a2.data(), a2.size(), wanted), "the blob the answer described is recognised");
  check(!PresetCheck::isBlob(a1.data(), a1.size(), wanted) && !PresetCheck::isBlob(a2.data(), a2.size() - 4, wanted) &&
            !PresetCheck::isBlob(a2.data(), 20, wanted) && !PresetCheck::isBlob(nullptr, a2.size(), wanted),
        "another version's, a short one, or none at all is not");
  check(!PresetCheck::sizeAllowed(47) && PresetCheck::sizeAllowed(48) &&
            PresetCheck::sizeAllowed((uint32_t)FaceConfig::kBlobMaxBytes) &&
            !PresetCheck::sizeAllowed((uint32_t)FaceConfig::kBlobMaxBytes + 1),
        "a blob too small or too large to be one is not downloaded");
}

// ─── The core's side, for the desktop apps ───────────────────────────────
//
// The same rules through sultana_core.h, with the presets kept in a real
// directory: what an app does at launch, on an answer, and on a download.

namespace fs = std::filesystem;

void runCoarse(uint32_t ms) {
  for (uint32_t t = 0; t < ms; t += 20) sultana_core_tick(gNow += 20);
}

std::string coreCheckBody() {
  char body[512];
  sultana_core_presets_check_body(body, sizeof(body));
  return body;
}

int coreAnswer(const std::string& json, int status = 200) {
  return sultana_core_presets_check_answer(status, json.data(), json.size());
}

int coreBlob(const Bytes& blob, int status = 200) {
  return sultana_core_presets_blob(status, blob.data(), blob.size());
}

bool coreRunning(const char* id, uint32_t version) {
  return !strcmp(sultana_core_preset_id(), id) && sultana_core_preset_version() == version;
}

bool coreRefused(const char* id, uint32_t version) {
  char gotId[24] = "";
  char reason[64] = "";
  uint32_t gotVersion = 0;
  return sultana_core_presets_refused(gotId, sizeof(gotId), &gotVersion, reason, sizeof(reason)) && !strcmp(gotId, id) &&
         gotVersion == version && reason[0];
}

void testCoreStoredPresets() {
  const Preset& builtin = FaceConfig::builtin();
  const Bytes a1 = BlobWriter::write(builtin, "fp_a", 1);
  const Bytes a2 = BlobWriter::write(builtin, "fp_a", 2);
  const Bytes a3 = BlobWriter::write(builtin, "fp_a", 3);
  const Bytes b1 = BlobWriter::write(builtin, "fp_b", 1);
  const fs::path dir = fs::temp_directory_path() /
                       ("sultana-preset-test-" +
                        std::to_string((unsigned long long)std::chrono::steady_clock::now().time_since_epoch().count()));
  const std::string dirText = dir.u8string();
  fs::remove_all(dir);
  // An app starting: the engine, then its presets.
  auto launch = [&](bool signedIn = true) {
    start();
    sultana_core_presets_begin(signedIn ? dirText.c_str() : nullptr);
    runCoarse(100);
  };

  launch();
  check(coreRunning("builtin", 0) && !sultana_core_presets_on_trial() && fs::is_directory(dir),
        "an app with nothing kept runs the built-in");
  check(coreCheckBody() == "{\"format\":1,\"running\":{\"id\":\"builtin\",\"version\":0}}",
        "and says so when it asks");
  check(coreAnswer("", 0) == SULTANA_PRESETS_ASK_LATER, "no answer: ask later");
  check(coreAnswer("{\"error\":\"not_available_in_local_mode\"}", 404) == SULTANA_PRESETS_NOTHING,
        "a bridge with no presets: nothing to do");
  check(coreAnswer("{\"preset\":null}") == SULTANA_PRESETS_NOTHING, "the built-in, on the built-in: nothing to do");
  check(coreBlob(a1) == SULTANA_PRESETS_NOTHING, "a blob nobody asked for is ignored");

  // Given a preset.
  check(coreAnswer(answerFor("fp_a", 1, a1)) == SULTANA_PRESETS_FETCH, "a preset it is given is to be fetched");
  check(coreBlob(a2) == SULTANA_PRESETS_ASK_LATER && coreBlob(Bytes(), 500) == SULTANA_PRESETS_ASK_LATER &&
            coreRunning("builtin", 0),
        "a download that is not the blob described changes nothing");
  check(coreBlob(a1) == SULTANA_PRESETS_RESTARTED, "the right one is taken, and the engine starts again");
  {
    char state[1024];
    sultana_core_tick(++gNow);
    sultana_core_state_json(state, sizeof(state));
    check(strstr(state, "\"connected\":false") && strstr(state, "\"preset\":\"fp_a\""),
          "the engine has started again on it, not connected until told");
  }
  check(coreRunning("fp_a", 1) && sultana_core_presets_on_trial() && fs::exists(dir / "a.blob") &&
            fs::exists(dir / "state.txt"),
        "it is running on trial, and on disk");
  check(coreAnswer(answerFor("fp_a", 2, a2)) == SULTANA_PRESETS_WAIT, "another waits until the trial is over");
  runCoarse(31000);
  check(!sultana_core_presets_on_trial(), "30 s of ticks keep it");
  launch();
  check(coreRunning("fp_a", 1) && !sultana_core_presets_on_trial(), "the next launch runs it from disk");
  launch(false);
  check(coreRunning("builtin", 0) && fs::exists(dir / "a.blob") && coreAnswer(answerFor("fp_a", 2, a2)) == SULTANA_PRESETS_NOTHING,
        "an app that is not signed in runs the built-in, asks for nothing, and leaves what is kept");
  launch();
  check(coreRunning("fp_a", 1), "signed in again, it runs what it kept");

  // A newer version whose trial the app does not survive.
  check(coreAnswer(answerFor("fp_a", 2, a2)) == SULTANA_PRESETS_FETCH && coreBlob(a2) == SULTANA_PRESETS_RESTARTED,
        "a newer version is fetched and tried");
  runCoarse(5000);
  check(coreRunning("fp_a", 2) && sultana_core_presets_on_trial() && fs::exists(dir / "b.blob"),
        "in the other slot");
  launch();  // the app died, or was quit, 5 s in
  check(coreRunning("fp_a", 1) && coreRefused("fp_a", 2), "a launch during the trial goes back and refuses it");
  check(coreCheckBody().find("\"failed\":{\"id\":\"fp_a\",\"version\":2,") != std::string::npos,
        "which the next check reports");
  check(coreAnswer(answerFor("fp_a", 2, a2)) == SULTANA_PRESETS_NOTHING, "and it is not fetched again");

  // A blob that is the one described, and is not a preset.
  {
    Bytes damaged = a3;
    damaged[damaged.size() / 2] ^= 0x04;
    check(coreAnswer(answerFor("fp_a", 3, damaged)) == SULTANA_PRESETS_FETCH &&
              coreBlob(damaged) == SULTANA_PRESETS_ASK_AGAIN && coreRefused("fp_a", 3) && coreRunning("fp_a", 1),
          "a blob the loader refuses is refused, and reported at once");
    char json[160];
    snprintf(json, sizeof(json), "{\"preset\":{\"id\":\"fp_b\",\"version\":1,\"size\":%u,\"crc32\":1}}",
             (unsigned)FaceConfig::kBlobMaxBytes + 1);
    check(coreAnswer(json) == SULTANA_PRESETS_ASK_AGAIN && coreRefused("fp_b", 1),
          "one too large to be a preset is refused without being fetched");
  }

  // The built-in chosen, and signing out.
  check(coreAnswer("{\"preset\":null}") == SULTANA_PRESETS_RESTARTED, "the built-in chosen: the engine starts again");
  runCoarse(100);
  check(coreRunning("builtin", 0) && !fs::exists(dir / "a.blob") && !fs::exists(dir / "b.blob") &&
            !sultana_core_presets_refused(nullptr, 0, nullptr, nullptr, 0),
        "on the built-in, with nothing kept and nothing refused");
  check(coreAnswer(answerFor("fp_b", 1, b1)) == SULTANA_PRESETS_FETCH && coreBlob(b1) == SULTANA_PRESETS_RESTARTED,
        "another preset is taken");
  runCoarse(31000);
  sultana_core_presets_forget();
  runCoarse(100);
  check(coreRunning("builtin", 0) && !fs::exists(dir / "a.blob") && !fs::exists(dir / "b.blob"),
        "signing out forgets it");
  launch();
  check(coreRunning("builtin", 0), "and it stays forgotten");

  // A record that is not one.
  check(coreAnswer(answerFor("fp_b", 1, b1)) == SULTANA_PRESETS_FETCH && coreBlob(b1) == SULTANA_PRESETS_RESTARTED,
        "a preset is taken again");
  runCoarse(31000);
  {
    std::ofstream out(dir / "state.txt", std::ios::binary | std::ios::trunc);
    out << "\x01\x02 not a record\n\n\nactive 9\n";
  }
  launch();
  check(coreRunning("builtin", 0), "a record that cannot be read means the built-in");
  {
    std::ofstream out(dir / "state.txt", std::ios::binary | std::ios::trunc);
    out << "sultana-presets 1\nactive 7\ntrial x\ncrashes many\nrefused_id\nunknown thing\n";
  }
  launch();
  check(coreRunning("builtin", 0) && !sultana_core_presets_refused(nullptr, 0, nullptr, nullptr, 0),
        "as do values that make no sense");

  sultana_core_presets_begin(nullptr);
  SultanaHost::presetStoreUseDirectory(nullptr);
  fs::remove_all(dir);
  start();
}

}  // namespace

int main() {
  testWellFormed(FaceConfig::builtin());
  testVariant();
  testBreathing();
  testLedDissolve();
  testBeforeFirstKeyframe();
  testBlobRoundTrip();
  testBlobVariant();
  testBlobDamage();
  testFieldExtremes();
  testBlobFuzz();
  testStoredPresets();
  testPresetCheck();
  testCoreStoredPresets();
  if (gFailures) {
    printf("preset test: %d FAILED\n", gFailures);
    return 1;
  }
  printf("preset test: ok\n");
  return 0;
}
