// preset-test: checks that the firmware goes by the active preset and by
// triggers, not by what the built-in preset happens to contain. Run by
// `make test`.
//
// The replay fixtures only ever run the built-in, where each trigger plays a
// verb of its own. Here the built-in is first checked for being well formed,
// then a variant of it is made active: triggers moved to other verbs, some
// playing nothing, other colours and another resting emotion.
//
// Then the blob loader (src/face/PresetBlob.cpp): that a preset written as a
// blob loads back as itself, and that every damaged blob is refused. This
// test is built with the sanitizers on, so a loader that read or wrote out
// of bounds on the way to refusing would fail it too.

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <vector>

#include "app/SceneContextFill.h"
#include "behaviour/EmotionSystem.h"
#include "behaviour/VerbSystem.h"
#include "blob_writer.h"
#include "face/FacePreset.h"
#include "face/FrameController.h"
#include "face/PresetBlob.h"
#include "face/SceneTypes.h"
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

}  // namespace

int main() {
  testWellFormed(FaceConfig::builtin());
  testVariant();
  testBreathing();
  testBlobRoundTrip();
  testBlobVariant();
  testBlobDamage();
  testFieldExtremes();
  testBlobFuzz();
  if (gFailures) {
    printf("preset test: %d FAILED\n", gFailures);
    return 1;
  }
  printf("preset test: ok\n");
  return 0;
}
