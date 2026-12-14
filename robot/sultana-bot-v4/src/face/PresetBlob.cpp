#include "PresetBlob.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#if defined(ESP_PLATFORM)
#include <esp_heap_caps.h>
#endif

#include "SceneTypes.h"

// The layout read here is described in docs/firmware/PRESET_BLOB.md and
// written by bridge-server/src/presets/blob.ts. Change all three together,
// and kBlobFormat with them.

namespace FaceConfig {

namespace {

constexpr size_t kHeaderBytes = 48;
constexpr uint8_t kFieldCount = (uint8_t)Face::FieldIndex::Count;
constexpr uint8_t kTriggerCount = (uint8_t)VerbSystem::Trigger::Count;

// ─── Memory ──────────────────────────────────────────────────────────────

// The tables go in PSRAM where there is some: a full preset is about 100 KB.
void* presetAlloc(size_t bytes) {
  if (bytes == 0) bytes = 1;
#if defined(ESP_PLATFORM)
  void* p = heap_caps_calloc(1, bytes, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  if (p) return p;
#endif
  return calloc(1, bytes);
}

// ─── Checksum ────────────────────────────────────────────────────────────

// CRC-32 (IEEE 802.3), a nibble at a time. `crc` is carried between calls
// without the final inversion.
uint32_t crcFeed(uint32_t crc, const uint8_t* p, size_t n) {
  static const uint32_t kTable[16] = {
      0x00000000, 0x1DB71064, 0x3B6E20C8, 0x26D930AC, 0x76DC4190, 0x6B6B51F4,
      0x4DB26158, 0x5005713C, 0xEDB88320, 0xF00F9344, 0xD6D6A3E8, 0xCB61B38C,
      0x9B64C2B0, 0x86D3D2D4, 0xA00AE278, 0xBDBDF21C,
  };
  for (size_t i = 0; i < n; ++i) {
    crc ^= p[i];
    crc = (crc >> 4) ^ kTable[crc & 15];
    crc = (crc >> 4) ^ kTable[crc & 15];
  }
  return crc;
}

// The checksum covers the whole blob, with its own four bytes read as zero.
uint32_t blobCrc(const uint8_t* data, size_t len) {
  static const uint8_t kZero[4] = {0, 0, 0, 0};
  uint32_t crc = 0xFFFFFFFFu;
  crc = crcFeed(crc, data, 12);
  crc = crcFeed(crc, kZero, 4);
  crc = crcFeed(crc, data + 16, len - 16);
  return crc ^ 0xFFFFFFFFu;
}

// ─── Reading ─────────────────────────────────────────────────────────────

// A cursor that cannot run off the end: past it, every read gives zero and
// `ok` goes false for good.
struct Reader {
  const uint8_t* p;
  size_t n;
  size_t pos = 0;
  bool ok = true;

  Reader(const uint8_t* data, size_t len) : p(data), n(len) {}

  bool need(size_t k) {
    if (!ok || n - pos < k) {
      ok = false;
      return false;
    }
    return true;
  }
  uint8_t u8() {
    if (!need(1)) return 0;
    return p[pos++];
  }
  uint16_t u16() {
    if (!need(2)) return 0;
    const uint16_t v = (uint16_t)(p[pos] | ((uint16_t)p[pos + 1] << 8));
    pos += 2;
    return v;
  }
  int16_t i16() { return (int16_t)u16(); }
  uint32_t u32() {
    if (!need(4)) return 0;
    const uint32_t v = (uint32_t)p[pos] | ((uint32_t)p[pos + 1] << 8) |
                       ((uint32_t)p[pos + 2] << 16) | ((uint32_t)p[pos + 3] << 24);
    pos += 4;
    return v;
  }
  float f32() {
    const uint32_t bits = u32();
    float f;
    memcpy(&f, &bits, sizeof(f));
    return f;
  }
  void skip(size_t k) {
    if (need(k)) pos += k;
  }
  /// True if every read fitted and nothing is left over.
  bool done() const { return ok && pos == n; }
};

enum Section : uint8_t {
  kExpressions,
  kExpressionNames,
  kBaseTargets,
  kIdleAnim,
  kEmotions,
  kEmotionNames,
  kTriangulation,
  kVerbs,
  kVerbNames,
  kTimelines,
  kSounds,
  kTriggers,
  kEmotionSim,
  kFrameAnim,
  kVerbSim,
  kColours,
  kSectionCount
};

const char kTags[kSectionCount][5] = {
    "EXPR", "EXNM", "BASE", "IDLE", "EMOT", "EMNM", "TRIS", "VERB",
    "VBNM", "TIML", "SNDS", "TRIG", "ESIM", "FANM", "VSIM", "COLR",
};

struct Span {
  const uint8_t* p = nullptr;
  size_t n = 0;
  bool present = false;
};

// ─── A loaded preset and the tables it owns ──────────────────────────────

struct Loaded {
  Preset preset;
  PresetInfo info;

  char* names;  ///< Every name, each NUL-terminated, one after another.
  const char* expressionNames[kMaxExpressions];
  uint8_t expressionFlags[kMaxExpressions];
  Face::FaceParams* baseTargets;
  IdleAnimRow* idleAnim;

  const char* emotionNames[kMaxEmotions];
  EmotionPoint emotionPoints[kMaxEmotions];
  EmotionSystem::NamedEmotion pickOrder[kMaxEmotions];
  Face::Expression emotionExpressions[kMaxEmotions];
  EmotionSystem::Anchor anchors[kMaxAnchors];
  EmotionSystem::Triangle triangles[kMaxTriangles];

  const char* verbSlugs[kMaxVerbs + 1];
  Face::Expression verbExpressions[kMaxVerbs + 1];
  VerbTimeline* verbTimelines;
  VerbSound* verbSounds;
  VerbSystem::Verb triggerVerbs[kTriggerCount];
};

void destroy(Loaded* l) {
  if (!l) return;
  free(l->names);
  free(l->baseTargets);
  free(l->idleAnim);
  free(l->verbTimelines);
  free(l->verbSounds);
  free(l);
}

Loaded* sLoaded = nullptr;

const PresetInfo kBuiltinInfo = {"builtin", 0, true};

// ─── Checks ──────────────────────────────────────────────────────────────

bool isNameChar(char c) { return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_'; }

/// A time constant the firmware divides by: finite and more than zero.
bool isTimeConstant(float ms) { return isfinite(ms) && ms > 0.0f && ms <= 1.0e9f; }

bool isBounded(float f, float limit) { return isfinite(f) && f >= -limit && f <= limit; }

// ─── The header ──────────────────────────────────────────────────────────

struct Header {
  uint32_t crc;
  uint32_t version;
  char id[kPresetIdMax + 1];
  uint16_t sectionCount;
};

const char* readHeader(const uint8_t* data, size_t len, Header& h) {
  if (!data || len < kHeaderBytes) return "the blob is shorter than its header";
  if (memcmp(data, "SFPB", 4) != 0) return "not a preset blob";

  Reader r(data + 4, kHeaderBytes - 4);
  const uint16_t format = r.u16();
  const uint16_t headerSize = r.u16();
  const uint32_t total = r.u32();
  h.crc = r.u32();
  h.version = r.u32();
  const uint8_t* id = data + 20;
  r.skip(kPresetIdMax + 1);
  h.sectionCount = r.u16();
  r.skip(2);

  if (format != kBlobFormat) return "the blob is in a format this firmware does not read";
  if (headerSize != kHeaderBytes) return "the header is the wrong size";
  if (total > kBlobMaxBytes) return "the blob is too large";
  if (total != len) return "the blob's length is not the one its header gives";

  // The ID: a name, then zeros to the end of its field.
  size_t idLen = 0;
  while (idLen <= kPresetIdMax && id[idLen] != 0) ++idLen;
  if (idLen == 0 || idLen > kPresetIdMax) return "the preset's ID is missing or too long";
  for (size_t i = 0; i < kPresetIdMax + 1; ++i) {
    if (i < idLen ? !isNameChar((char)id[i]) : id[i] != 0) return "the preset's ID is not a name";
  }
  memcpy(h.id, id, kPresetIdMax + 1);
  return nullptr;
}

// ─── The sections ────────────────────────────────────────────────────────

const char* findSections(const uint8_t* data, size_t len, uint16_t count, Span spans[kSectionCount]) {
  size_t pos = kHeaderBytes;
  for (uint16_t i = 0; i < count; ++i) {
    if (len - pos < 8) return "a section's header is cut short";
    Reader r(data + pos, 8);
    r.skip(4);
    const uint32_t size = r.u32();
    const uint8_t* tag = data + pos;
    pos += 8;
    if (size > len - pos) return "a section runs past the end of the blob";
    for (uint8_t s = 0; s < kSectionCount; ++s) {
      if (memcmp(tag, kTags[s], 4) != 0) continue;
      if (spans[s].present) return "a section is given twice";
      spans[s].p = data + pos;
      spans[s].n = size;
      spans[s].present = true;
    }
    // A section is padded to a multiple of four bytes.
    const size_t padded = ((size_t)size + 3u) & ~(size_t)3u;
    if (padded > len - pos) return "a section runs past the end of the blob";
    pos += padded;
  }
  if (pos != len) return "there are bytes after the last section";
  for (uint8_t s = 0; s < kSectionCount; ++s) {
    if (!spans[s].present) return "a section is missing";
  }
  return nullptr;
}

/// @p count names, one after another, each ended by a zero byte. They are
/// copied to @p pool, which is moved on past them.
const char* readNames(const Span& span, uint8_t count, char*& pool, const char** out) {
  size_t pos = 0;
  for (uint8_t i = 0; i < count; ++i) {
    size_t len = 0;
    while (pos + len < span.n && span.p[pos + len] != 0) ++len;
    if (pos + len >= span.n) return "a name has no end";
    if (len == 0 || len > kPresetNameMax) return "a name is empty or too long";
    for (size_t k = 0; k < len; ++k) {
      if (!isNameChar((char)span.p[pos + k])) return "a name has a character that is not allowed";
    }
    memcpy(pool, span.p + pos, len + 1);
    out[i] = pool;
    pool += len + 1;
    pos += len + 1;
  }
  if (pos != span.n) return "there are more names than there should be";
  return nullptr;
}

const char* readExpressions(const Span spans[], Loaded& l, uint8_t& count) {
  Reader r(spans[kExpressions].p, spans[kExpressions].n);
  count = r.u8();
  r.skip(3);
  if (count == 0 || count > kMaxExpressions) return "the number of expressions is out of range";
  for (uint8_t i = 0; i < count; ++i) {
    l.expressionFlags[i] = r.u8();
    if (l.expressionFlags[i] & ~(kExpressionIsEmotion | kExpressionBreathes)) {
      return "an expression has a flag this firmware does not know";
    }
  }
  if (!r.done()) return "the expressions are the wrong length";

  // One row of fields per expression.
  Reader base(spans[kBaseTargets].p, spans[kBaseTargets].n);
  const uint8_t fields = base.u8();
  base.skip(3);
  if (fields != kFieldCount) return "the rows have a different number of fields from this firmware's";
  l.baseTargets = (Face::FaceParams*)presetAlloc((size_t)count * sizeof(Face::FaceParams));
  if (!l.baseTargets) return "out of memory";
  for (uint8_t i = 0; i < count; ++i) {
    for (uint8_t f = 0; f < kFieldCount; ++f) {
      Face::ParamI16& cell = Face::fieldMutRef(l.baseTargets[i], (Face::FieldIndex)f);
      cell.value = base.i16();
      cell.strength = base.u8();
      base.skip(1);
      if (cell.strength > 100) return "a field's strength is over 100";
      if (!Face::fieldValueInRange(f, cell.value)) return "a field's value is outside its range";
    }
  }
  if (!base.done()) return "the rows are the wrong length";

  Reader idle(spans[kIdleAnim].p, spans[kIdleAnim].n);
  l.idleAnim = (IdleAnimRow*)presetAlloc((size_t)count * sizeof(IdleAnimRow));
  if (!l.idleAnim) return "out of memory";
  for (uint8_t i = 0; i < count; ++i) {
    IdleAnimRow& row = l.idleAnim[i];
    row.blink_period_min_ms = idle.u16();
    row.blink_period_max_ms = idle.u16();
    row.blink_close_ms = idle.u16();
    row.blink_open_ms = idle.u16();
    row.bob_amplitude_px = idle.i16();
    const uint8_t gaze = idle.u8();
    idle.skip(1);
    row.gaze_move_ms = idle.u16();
    row.gaze_rand_span_x = idle.i16();
    row.gaze_rand_span_y = idle.i16();
    idle.skip(2);
    row.gaze_reroll_min_ms = idle.u32();
    row.gaze_reroll_max_ms = idle.u32();
    row.gaze_scan_period_ms = idle.u32();
    row.gaze_amp_x = idle.i16();
    row.gaze_amp_y = idle.i16();
    if (gaze > (uint8_t)GazeStyle::ScanX) return "an expression has a gaze style this firmware does not know";
    row.gaze_style = (GazeStyle)gaze;
  }
  if (!idle.done()) return "the idle rows are the wrong length";
  return nullptr;
}

const char* readEmotions(const Span spans[], Loaded& l, uint8_t expressionCount, uint8_t& count) {
  Reader r(spans[kEmotions].p, spans[kEmotions].n);
  count = r.u8();
  const uint8_t resting = r.u8();
  r.skip(2);
  if (count == 0 || count > kMaxEmotions) return "the number of emotions is out of range";
  if (resting >= count) return "the resting emotion is not one of the emotions";

  uint32_t picked = 0;
  for (uint8_t i = 0; i < count; ++i) {
    EmotionPoint& point = l.emotionPoints[i];
    point.v = r.f32();
    point.a = r.f32();
    const uint8_t row = r.u8();
    const uint8_t pick = r.u8();
    r.skip(2);
    if (!isBounded(point.v, 1.0f) || !isfinite(point.a) || point.a < 0.0f || point.a > 1.0f) {
      return "an emotion's point is outside the mood's range";
    }
    if (row >= expressionCount || !(l.expressionFlags[row] & kExpressionIsEmotion)) {
      return "an emotion's row is not an emotion's";
    }
    if (pick >= count || (picked & (1u << pick))) return "the pick order does not name each emotion once";
    picked |= 1u << pick;
    l.emotionExpressions[i] = (Face::Expression)row;
    l.pickOrder[i] = (EmotionSystem::NamedEmotion)pick;
  }
  if (!r.done()) return "the emotions are the wrong length";

  Reader t(spans[kTriangulation].p, spans[kTriangulation].n);
  const uint16_t anchorCount = t.u16();
  const uint16_t triangleCount = t.u16();
  if (anchorCount == 0 || anchorCount > kMaxAnchors) return "the number of anchors is out of range";
  if (triangleCount > kMaxTriangles) return "there are too many triangles";
  for (uint16_t i = 0; i < anchorCount; ++i) {
    EmotionSystem::Anchor& anchor = l.anchors[i];
    anchor.v = t.f32();
    anchor.a = t.f32();
    const uint8_t emotion = t.u8();
    t.skip(3);
    if (!isBounded(anchor.v, 1.0f) || !isfinite(anchor.a) || anchor.a < 0.0f || anchor.a > 1.0f) {
      return "an anchor is outside the mood's range";
    }
    if (emotion >= count) return "an anchor's emotion is not one of the emotions";
    anchor.emotion = (EmotionSystem::NamedEmotion)emotion;
  }
  for (uint16_t i = 0; i < triangleCount; ++i) {
    EmotionSystem::Triangle& tri = l.triangles[i];
    tri.i0 = t.u16();
    tri.i1 = t.u16();
    tri.i2 = t.u16();
    t.skip(2);
    if (tri.i0 >= anchorCount || tri.i1 >= anchorCount || tri.i2 >= anchorCount) {
      return "a triangle's corner is not one of the anchors";
    }
  }
  if (!t.done()) return "the triangulation is the wrong length";

  l.preset.restingEmotion = (EmotionSystem::NamedEmotion)resting;
  l.preset.anchorCount = anchorCount;
  l.preset.triangleCount = triangleCount;
  return nullptr;
}

/// True if @p row is a row of the expression tables that belongs to a verb.
bool isVerbRow(const Loaded& l, uint8_t expressionCount, uint8_t row) {
  return row < expressionCount && !(l.expressionFlags[row] & kExpressionIsEmotion);
}

const char* readVerbs(const Span spans[], Loaded& l, uint8_t expressionCount, uint8_t& count) {
  Reader r(spans[kVerbs].p, spans[kVerbs].n);
  count = r.u8();
  r.skip(3);
  if (count == 0 || count > kMaxVerbs + 1) return "the number of verbs is out of range";
  for (uint8_t i = 0; i < count; ++i) {
    const uint8_t row = r.u8();
    // Verb 0 is "none": its row is only a placeholder, and any row will do.
    if (i == 0 ? row >= expressionCount : !isVerbRow(l, expressionCount, row)) {
      return "a verb's row is not a verb's";
    }
    l.verbExpressions[i] = (Face::Expression)row;
  }
  if (!r.done()) return "the verbs are the wrong length";

  Reader t(spans[kTimelines].p, spans[kTimelines].n);
  const uint8_t timelineCount = t.u8();
  t.skip(3);
  if (timelineCount > kMaxVerbs) return "there are too many verb timelines";
  l.verbTimelines = (VerbTimeline*)presetAlloc((size_t)timelineCount * sizeof(VerbTimeline));
  if (!l.verbTimelines) return "out of memory";
  for (uint8_t i = 0; i < timelineCount; ++i) {
    VerbTimeline& timeline = l.verbTimelines[i];
    const uint8_t row = t.u8();
    timeline.keyframe_count = t.u8();
    t.skip(2);
    timeline.loop_duration_ms = t.u32();
    if (!isVerbRow(l, expressionCount, row)) return "a timeline's verb is not a verb";
    if (timeline.keyframe_count > kVerbKeyframesMax) return "a timeline has too many keyframes";
    timeline.verb = (Face::Expression)row;
    uint32_t previous = 0;
    for (uint8_t k = 0; k < timeline.keyframe_count; ++k) {
      VerbKeyframe& keyframe = timeline.keyframes[k];
      keyframe.time_ms = t.u32();
      keyframe.override_count = t.u8();
      t.skip(3);
      if (keyframe.time_ms < previous) return "a timeline's keyframes are out of order";
      previous = keyframe.time_ms;
      if (keyframe.override_count > kVerbKeyframeOverridesMax) return "a keyframe has too many overrides";
      for (uint8_t o = 0; o < keyframe.override_count; ++o) {
        KeyframeOverride& over = keyframe.overrides[o];
        over.field = t.u8();
        over.strength = t.u8();
        over.targetValue = t.i16();
        if (over.field >= kFieldCount) return "a keyframe sets a field that does not exist";
        if (over.strength > 100) return "a keyframe's strength is over 100";
        if (!Face::fieldValueInRange(over.field, over.targetValue)) {
          return "a keyframe sets a field outside its range";
        }
      }
    }
  }
  if (!t.done()) return "the verb timelines are the wrong length";

  Reader s(spans[kSounds].p, spans[kSounds].n);
  const uint8_t soundCount = s.u8();
  s.skip(3);
  if (soundCount > kMaxVerbs) return "there are too many verb sounds";
  l.verbSounds = (VerbSound*)presetAlloc((size_t)soundCount * sizeof(VerbSound));
  if (!l.verbSounds) return "out of memory";
  for (uint8_t i = 0; i < soundCount; ++i) {
    VerbSound& sound = l.verbSounds[i];
    const uint8_t row = s.u8();
    const uint8_t loop = s.u8();
    sound.note_count = s.u8();
    s.skip(1);
    sound.loop_duration_ms = s.u32();
    if (!isVerbRow(l, expressionCount, row)) return "a sound's verb is not a verb";
    if (loop > 1) return "a sound's loop flag is not a flag";
    if (sound.note_count > kVerbSoundNotesMax) return "a verb has too many notes";
    sound.verb = (Face::Expression)row;
    sound.loop = loop != 0;
    for (uint8_t n = 0; n < sound.note_count; ++n) {
      SoundNote& note = sound.notes[n];
      note.start_ms = s.u16();
      note.duration_ms = s.u16();
      note.midi = s.u8();
      const uint8_t wave = s.u8();
      note.amplitude = s.u8();
      note.noise = s.u8();
      note.attack_ms = s.u16();
      note.decay_ms = s.u16();
      note.sustain = s.u8();
      s.skip(1);
      note.release_ms = s.u16();
      if (wave > (uint8_t)SoundWave::Saw) return "a note has a waveform this firmware does not know";
      if (note.midi < kSoundMidiMin || note.midi > kSoundMidiMax) return "a note is out of range";
      if (note.amplitude > 100 || note.noise > 100 || note.sustain > 100) return "a note's level is over 100";
      note.wave = (SoundWave)wave;
    }
  }
  if (!s.done()) return "the verb sounds are the wrong length";

  // A blob written for fewer triggers leaves the rest playing nothing; one
  // written for more has entries this firmware has no use for.
  Reader g(spans[kTriggers].p, spans[kTriggers].n);
  const uint8_t given = g.u8();
  g.skip(3);
  for (uint8_t i = 0; i < given; ++i) {
    const uint8_t verb = g.u8();
    if (i >= kTriggerCount) continue;
    if (i == 0 ? verb != 0 : verb >= count) return "a trigger's verb is not one of the verbs";
    l.triggerVerbs[i] = (VerbSystem::Verb)verb;
  }
  if (!g.done()) return "the triggers are the wrong length";

  l.preset.verbTimelineCount = timelineCount;
  l.preset.verbSoundCount = soundCount;
  return nullptr;
}

const char* readGeneral(const Span spans[], Loaded& l) {
  Reader e(spans[kEmotionSim].p, spans[kEmotionSim].n);
  EmotionSimConfig& sim = l.preset.emotionSim;
  sim.tau_ms_activation = e.f32();
  sim.tau_ms_valence = e.f32();
  sim.tau_ms_raw_follow = e.f32();
  sim.snap_hysteresis_dist = e.f32();
  sim.snap_hysteresis_hold_ms = e.u32();
  sim.dist_sq_tie_eps = e.f32();
  sim.baseline_activation = e.f32();
  if (!e.done()) return "the emotion tuning is the wrong length";
  if (!isTimeConstant(sim.tau_ms_activation) || !isTimeConstant(sim.tau_ms_valence) ||
      !isTimeConstant(sim.tau_ms_raw_follow)) {
    return "an emotion time constant is not more than zero";
  }
  if (!isBounded(sim.snap_hysteresis_dist, 100.0f) || !isBounded(sim.dist_sq_tie_eps, 100.0f) ||
      !isfinite(sim.baseline_activation) || sim.baseline_activation < 0.0f ||
      sim.baseline_activation > 1.0f) {
    return "an emotion tuning value is out of range";
  }

  Reader f(spans[kFrameAnim].p, spans[kFrameAnim].n);
  FrameAnimConfig& anim = l.preset.frameAnim;
  anim.mood_ring_tau_ms = f.f32();
  anim.emotion_geometry_smooth_tau_ms = f.f32();
  anim.tick_interval_ms = f.u32();
  anim.tick_interval_stream_ms = f.u32();
  anim.thinking_flip_dur_ms = f.u32();
  anim.thinking_flip_min_ms = f.u32();
  anim.thinking_flip_max_ms = f.u32();
  anim.progress_fade_ms = f.u32();
  anim.effects_fade_ms = f.u32();
  anim.breath_period_ms = f.u32();
  anim.breath_eye_amp_px = f.f32();
  anim.breath_mouth_scale = f.f32();
  anim.emotion_bob_amp_follow_arm = f.i16();
  anim.default_blink_close_ms = f.u16();
  anim.default_blink_open_ms = f.u16();
  anim.default_gaze_move_ms = f.u16();
  anim.invalid_gaze_reroll_fallback_ms = f.u32();
  if (!f.done()) return "the animation tuning is the wrong length";
  if (!isTimeConstant(anim.mood_ring_tau_ms) || !isTimeConstant(anim.emotion_geometry_smooth_tau_ms)) {
    return "an animation time constant is not more than zero";
  }
  if (anim.tick_interval_ms == 0 || anim.tick_interval_ms > 1000 ||
      anim.tick_interval_stream_ms == 0 || anim.tick_interval_stream_ms > 1000) {
    return "a frame interval is not between 1 and 1000 ms";
  }
  // The firmware divides by each of these.
  if (anim.progress_fade_ms == 0 || anim.effects_fade_ms == 0 || anim.default_gaze_move_ms == 0) {
    return "a fade or the default gaze move is zero";
  }
  if (!isBounded(anim.breath_eye_amp_px, 1000.0f) || !isBounded(anim.breath_mouth_scale, 1000.0f)) {
    return "the breath is out of range";
  }

  Reader v(spans[kVerbSim].p, spans[kVerbSim].n);
  l.preset.verbSim.strain_delay_ms = v.u32();
  l.preset.verbSim.default_overlay_duration_ms = v.u32();
  if (!v.done()) return "the verb tuning is the wrong length";

  Reader c(spans[kColours].p, spans[kColours].n);
  l.preset.background.r = c.u8();
  l.preset.background.g = c.u8();
  l.preset.background.b = c.u8();
  c.skip(1);
  l.preset.foreground.r = c.u8();
  l.preset.foreground.g = c.u8();
  l.preset.foreground.b = c.u8();
  c.skip(1);
  if (!c.done()) return "the colours are the wrong length";
  return nullptr;
}

/// Unpack and check a whole blob into @p l. Returns why not, or nullptr.
const char* readBlob(const uint8_t* data, size_t len, Loaded& l) {
  Header header;
  if (const char* error = readHeader(data, len, header)) return error;
  if (blobCrc(data, len) != header.crc) return "the blob fails its checksum";

  Span spans[kSectionCount];
  if (const char* error = findSections(data, len, header.sectionCount, spans)) return error;

  uint8_t expressionCount = 0;
  uint8_t emotionCount = 0;
  uint8_t verbCount = 0;
  if (const char* error = readExpressions(spans, l, expressionCount)) return error;
  if (const char* error = readEmotions(spans, l, expressionCount, emotionCount)) return error;
  if (const char* error = readVerbs(spans, l, expressionCount, verbCount)) return error;
  if (const char* error = readGeneral(spans, l)) return error;

  l.names = (char*)presetAlloc(spans[kExpressionNames].n + spans[kEmotionNames].n + spans[kVerbNames].n);
  if (!l.names) return "out of memory";
  char* pool = l.names;
  if (const char* error = readNames(spans[kExpressionNames], expressionCount, pool, l.expressionNames)) return error;
  if (const char* error = readNames(spans[kEmotionNames], emotionCount, pool, l.emotionNames)) return error;
  if (const char* error = readNames(spans[kVerbNames], verbCount, pool, l.verbSlugs)) return error;

  Preset& p = l.preset;
  p.expressionCount = expressionCount;
  p.expressionNames = l.expressionNames;
  p.expressionFlags = l.expressionFlags;
  p.baseTargets = l.baseTargets;
  p.idleAnim = l.idleAnim;
  p.emotionCount = emotionCount;
  p.emotionNames = l.emotionNames;
  p.emotionPoints = l.emotionPoints;
  p.pickOrder = l.pickOrder;
  p.emotionExpressions = l.emotionExpressions;
  p.anchors = l.anchors;
  p.triangles = l.triangles;
  p.verbCount = verbCount;
  p.verbSlugs = l.verbSlugs;
  p.verbExpressions = l.verbExpressions;
  p.verbTimelines = l.verbTimelines;
  p.verbSounds = l.verbSounds;
  p.triggerVerbs = l.triggerVerbs;

  memcpy(l.info.id, header.id, sizeof(l.info.id));
  l.info.version = header.version;
  l.info.builtin = false;
  return nullptr;
}

/// A checked, unpacked preset, or nullptr with *error set.
Loaded* load(const uint8_t* data, size_t len, const char** error) {
  const char* ignored = nullptr;
  if (!error) error = &ignored;
  *error = nullptr;
  // Refuse a wrong size before allocating anything for it.
  Header header;
  if (const char* e = readHeader(data, len, header)) {
    *error = e;
    return nullptr;
  }
  Loaded* l = (Loaded*)presetAlloc(sizeof(Loaded));
  if (!l) {
    *error = "out of memory";
    return nullptr;
  }
  if (const char* e = readBlob(data, len, *l)) {
    *error = e;
    destroy(l);
    return nullptr;
  }
  return l;
}

}  // namespace

bool readBlobHeader(const uint8_t* data, size_t len, PresetInfo* out, const char** error) {
  Header header;
  const char* e = readHeader(data, len, header);
  if (error) *error = e;
  if (e) return false;
  if (out) {
    memcpy(out->id, header.id, sizeof(out->id));
    out->version = header.version;
    out->builtin = false;
  }
  return true;
}

bool checkPresetBlob(const uint8_t* data, size_t len, const char** error) {
  Loaded* l = load(data, len, error);
  if (!l) return false;
  destroy(l);
  return true;
}

bool loadPresetBlob(const uint8_t* data, size_t len, const char** error) {
  Loaded* l = load(data, len, error);
  if (!l) return false;
  Loaded* old = sLoaded;
  sLoaded = l;
  setActive(&l->preset);
  destroy(old);
  return true;
}

void unloadPreset() {
  setActive(nullptr);
  destroy(sLoaded);
  sLoaded = nullptr;
}

const PresetInfo& activeInfo() {
  if (sLoaded && &active() == &sLoaded->preset) return sLoaded->info;
  return kBuiltinInfo;
}

}  // namespace FaceConfig
