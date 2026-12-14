// preset-test: checks that the firmware goes by the active preset and by
// triggers, not by what the built-in preset happens to contain. Run by
// `make test`.
//
// The replay fixtures only ever run the built-in, where each trigger plays a
// verb of its own. Here the built-in is first checked for being well formed,
// then a variant of it is made active: triggers moved to other verbs, some
// playing nothing, other colours and another resting emotion.

#include <stdio.h>
#include <string.h>

#include "app/SceneContextFill.h"
#include "behaviour/EmotionSystem.h"
#include "behaviour/VerbSystem.h"
#include "face/FacePreset.h"
#include "face/FrameController.h"
#include "face/SceneTypes.h"
#include "host_internal.h"
#include "sultana_core.h"

namespace {

using FaceConfig::Preset;
using VerbSystem::Trigger;
using VerbSystem::Verb;

int gFailures = 0;

void check(bool ok, const char* what) {
  if (ok) return;
  ++gFailures;
  printf("FAILED  %s\n", what);
}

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
  run(1600);
  check(!VerbSystem::overlayActive() && VerbSystem::currentTrigger() == Trigger::Straining,
        "after the overlay, what was current is current again");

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

}  // namespace

int main() {
  testWellFormed(FaceConfig::builtin());
  testVariant();
  testBreathing();
  if (gFailures) {
    printf("preset test: %d FAILED\n", gFailures);
    return 1;
  }
  printf("preset test: ok\n");
  return 0;
}
