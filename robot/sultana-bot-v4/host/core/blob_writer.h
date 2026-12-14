#pragma once

// Writes a FaceConfig::Preset as a blob: the inverse of the firmware's
// loader (src/face/PresetBlob.cpp), for the host's tests and for
// `sultana-replay --dump-builtin`. The firmware itself never writes a blob.
//
// The bridge's compiler (bridge-server/src/presets/blob.ts) must produce the
// same bytes for the same preset: fixtures/builtin.blob is written by this
// and checked against by both. The layout is in docs/firmware/PRESET_BLOB.md.

#include <stdint.h>
#include <string.h>

#include <vector>

#include "face/FacePreset.h"
#include "face/SceneTypes.h"

namespace BlobWriter {

using Bytes = std::vector<uint8_t>;

constexpr size_t kHeaderBytes = 48;
constexpr size_t kCrcOffset = 12;

struct Out {
  Bytes b;
  void u8(uint8_t v) { b.push_back(v); }
  void u16(uint16_t v) {
    b.push_back((uint8_t)(v & 0xFF));
    b.push_back((uint8_t)(v >> 8));
  }
  void i16(int16_t v) { u16((uint16_t)v); }
  void u32(uint32_t v) {
    for (int i = 0; i < 4; ++i) b.push_back((uint8_t)((v >> (8 * i)) & 0xFF));
  }
  void f32(float f) {
    uint32_t bits;
    memcpy(&bits, &f, sizeof(bits));
    u32(bits);
  }
  void zeros(size_t n) { b.insert(b.end(), n, 0); }
  void name(const char* s) {
    b.insert(b.end(), s, s + strlen(s));
    b.push_back(0);
  }
};

inline uint32_t crc32(const uint8_t* p, size_t n, uint32_t crc = 0xFFFFFFFFu) {
  for (size_t i = 0; i < n; ++i) {
    crc ^= p[i];
    for (int k = 0; k < 8; ++k) crc = (crc >> 1) ^ (0xEDB88320u & (0u - (crc & 1u)));
  }
  return crc;
}

/// Recompute a blob's checksum in place, after it has been edited.
inline void fixCrc(Bytes& blob) {
  if (blob.size() < kHeaderBytes) return;
  for (size_t i = 0; i < 4; ++i) blob[kCrcOffset + i] = 0;
  const uint32_t crc = crc32(blob.data(), blob.size()) ^ 0xFFFFFFFFu;
  for (size_t i = 0; i < 4; ++i) blob[kCrcOffset + i] = (uint8_t)((crc >> (8 * i)) & 0xFF);
}

/// Set the length in a blob's header to the blob's size.
inline void fixLength(Bytes& blob) {
  if (blob.size() < kHeaderBytes) return;
  const uint32_t n = (uint32_t)blob.size();
  for (size_t i = 0; i < 4; ++i) blob[8 + i] = (uint8_t)((n >> (8 * i)) & 0xFF);
}

inline void section(Bytes& blob, const char* tag, const Out& body) {
  blob.insert(blob.end(), tag, tag + 4);
  const uint32_t n = (uint32_t)body.b.size();
  for (int i = 0; i < 4; ++i) blob.push_back((uint8_t)((n >> (8 * i)) & 0xFF));
  blob.insert(blob.end(), body.b.begin(), body.b.end());
  while (blob.size() % 4) blob.push_back(0);
}

/// Where a section's contents start and how long they are; size 0 and
/// offset 0 if the blob has no such section.
struct Found {
  size_t offset = 0;
  size_t size = 0;
};

inline Found find(const Bytes& blob, const char* tag) {
  size_t pos = kHeaderBytes;
  while (pos + 8 <= blob.size()) {
    const uint32_t n = (uint32_t)blob[pos + 4] | ((uint32_t)blob[pos + 5] << 8) |
                       ((uint32_t)blob[pos + 6] << 16) | ((uint32_t)blob[pos + 7] << 24);
    if (memcmp(&blob[pos], tag, 4) == 0) return {pos + 8, n};
    pos += 8 + (((size_t)n + 3u) & ~(size_t)3u);
  }
  return {};
}

inline Bytes write(const FaceConfig::Preset& p, const char* id, uint32_t version,
                   uint16_t format = 1) {
  using namespace FaceConfig;
  Bytes blob;
  uint16_t sections = 0;
  auto add = [&](const char* tag, const Out& body) {
    section(blob, tag, body);
    ++sections;
  };

  // The header, with the length, checksum and section count filled in last.
  {
    Out h;
    h.b.insert(h.b.end(), {'S', 'F', 'P', 'B'});
    h.u16(format);
    h.u16((uint16_t)kHeaderBytes);
    h.u32(0);  // length
    h.u32(0);  // checksum
    h.u32(version);
    char idField[24] = {};
    strncpy(idField, id, sizeof(idField) - 1);
    h.b.insert(h.b.end(), idField, idField + sizeof(idField));
    h.u16(0);  // section count
    h.u16(0);
    blob = h.b;
  }

  {
    Out o;
    o.u8(p.expressionCount);
    o.zeros(3);
    for (uint8_t i = 0; i < p.expressionCount; ++i) o.u8(p.expressionFlags[i]);
    add("EXPR", o);
  }
  {
    Out o;
    for (uint8_t i = 0; i < p.expressionCount; ++i) o.name(p.expressionNames[i]);
    add("EXNM", o);
  }
  {
    Out o;
    o.u8((uint8_t)Face::FieldIndex::Count);
    o.zeros(3);
    for (uint8_t i = 0; i < p.expressionCount; ++i) {
      for (uint8_t f = 0; f < (uint8_t)Face::FieldIndex::Count; ++f) {
        const Face::ParamI16& cell = Face::fieldConstRef(p.baseTargets[i], (Face::FieldIndex)f);
        o.i16(cell.value);
        o.u8(cell.strength);
        o.u8(0);
      }
    }
    add("BASE", o);
  }
  {
    Out o;
    for (uint8_t i = 0; i < p.expressionCount; ++i) {
      const IdleAnimRow& r = p.idleAnim[i];
      o.u16(r.blink_period_min_ms);
      o.u16(r.blink_period_max_ms);
      o.u16(r.blink_close_ms);
      o.u16(r.blink_open_ms);
      o.i16(r.bob_amplitude_px);
      o.u8((uint8_t)r.gaze_style);
      o.u8(0);
      o.u16(r.gaze_move_ms);
      o.i16(r.gaze_rand_span_x);
      o.i16(r.gaze_rand_span_y);
      o.u16(0);
      o.u32(r.gaze_reroll_min_ms);
      o.u32(r.gaze_reroll_max_ms);
      o.u32(r.gaze_scan_period_ms);
      o.i16(r.gaze_amp_x);
      o.i16(r.gaze_amp_y);
    }
    add("IDLE", o);
  }
  {
    Out o;
    o.u8(p.emotionCount);
    o.u8((uint8_t)p.restingEmotion);
    o.zeros(2);
    for (uint8_t i = 0; i < p.emotionCount; ++i) {
      o.f32(p.emotionPoints[i].v);
      o.f32(p.emotionPoints[i].a);
      o.u8((uint8_t)p.emotionExpressions[i]);
      o.u8((uint8_t)p.pickOrder[i]);
      o.zeros(2);
    }
    add("EMOT", o);
  }
  {
    Out o;
    for (uint8_t i = 0; i < p.emotionCount; ++i) o.name(p.emotionNames[i]);
    add("EMNM", o);
  }
  {
    Out o;
    o.u16(p.anchorCount);
    o.u16(p.triangleCount);
    for (uint16_t i = 0; i < p.anchorCount; ++i) {
      o.f32(p.anchors[i].v);
      o.f32(p.anchors[i].a);
      o.u8((uint8_t)p.anchors[i].emotion);
      o.zeros(3);
    }
    for (uint16_t i = 0; i < p.triangleCount; ++i) {
      o.u16(p.triangles[i].i0);
      o.u16(p.triangles[i].i1);
      o.u16(p.triangles[i].i2);
      o.u16(0);
    }
    add("TRIS", o);
  }
  {
    Out o;
    o.u8(p.verbCount);
    o.zeros(3);
    for (uint8_t i = 0; i < p.verbCount; ++i) o.u8((uint8_t)p.verbExpressions[i]);
    add("VERB", o);
  }
  {
    Out o;
    for (uint8_t i = 0; i < p.verbCount; ++i) o.name(p.verbSlugs[i]);
    add("VBNM", o);
  }
  {
    Out o;
    o.u8(p.verbTimelineCount);
    o.zeros(3);
    for (uint8_t i = 0; i < p.verbTimelineCount; ++i) {
      const VerbTimeline& t = p.verbTimelines[i];
      o.u8((uint8_t)t.verb);
      o.u8(t.keyframe_count);
      o.u16(0);
      o.u32(t.loop_duration_ms);
      for (uint8_t k = 0; k < t.keyframe_count; ++k) {
        const VerbKeyframe& kf = t.keyframes[k];
        o.u32(kf.time_ms);
        o.u8(kf.override_count);
        o.zeros(3);
        for (uint8_t v = 0; v < kf.override_count; ++v) {
          o.u8(kf.overrides[v].field);
          o.u8(kf.overrides[v].strength);
          o.i16(kf.overrides[v].targetValue);
        }
      }
    }
    add("TIML", o);
  }
  {
    Out o;
    o.u8(p.verbSoundCount);
    o.zeros(3);
    for (uint8_t i = 0; i < p.verbSoundCount; ++i) {
      const VerbSound& s = p.verbSounds[i];
      o.u8((uint8_t)s.verb);
      o.u8(s.loop ? 1 : 0);
      o.u8(s.note_count);
      o.u8(0);
      o.u32(s.loop_duration_ms);
      for (uint8_t n = 0; n < s.note_count; ++n) {
        const SoundNote& note = s.notes[n];
        o.u16(note.start_ms);
        o.u16(note.duration_ms);
        o.u8(note.midi);
        o.u8((uint8_t)note.wave);
        o.u8(note.amplitude);
        o.u8(note.noise);
        o.u16(note.attack_ms);
        o.u16(note.decay_ms);
        o.u8(note.sustain);
        o.u8(0);
        o.u16(note.release_ms);
      }
    }
    add("SNDS", o);
  }
  {
    Out o;
    o.u8((uint8_t)VerbSystem::Trigger::Count);
    o.zeros(3);
    for (uint8_t i = 0; i < (uint8_t)VerbSystem::Trigger::Count; ++i) o.u8((uint8_t)p.triggerVerbs[i]);
    add("TRIG", o);
  }
  {
    Out o;
    const EmotionSimConfig& s = p.emotionSim;
    o.f32(s.tau_ms_activation);
    o.f32(s.tau_ms_valence);
    o.f32(s.tau_ms_raw_follow);
    o.f32(s.snap_hysteresis_dist);
    o.u32(s.snap_hysteresis_hold_ms);
    o.f32(s.dist_sq_tie_eps);
    o.f32(s.baseline_activation);
    add("ESIM", o);
  }
  {
    Out o;
    const FrameAnimConfig& a = p.frameAnim;
    o.f32(a.mood_ring_tau_ms);
    o.f32(a.emotion_geometry_smooth_tau_ms);
    o.u32(a.tick_interval_ms);
    o.u32(a.tick_interval_stream_ms);
    o.u32(a.thinking_flip_dur_ms);
    o.u32(a.thinking_flip_min_ms);
    o.u32(a.thinking_flip_max_ms);
    o.u32(a.progress_fade_ms);
    o.u32(a.effects_fade_ms);
    o.u32(a.breath_period_ms);
    o.f32(a.breath_eye_amp_px);
    o.f32(a.breath_mouth_scale);
    o.i16(a.emotion_bob_amp_follow_arm);
    o.u16(a.default_blink_close_ms);
    o.u16(a.default_blink_open_ms);
    o.u16(a.default_gaze_move_ms);
    o.u32(a.invalid_gaze_reroll_fallback_ms);
    add("FANM", o);
  }
  {
    Out o;
    o.u32(p.verbSim.strain_delay_ms);
    o.u32(p.verbSim.default_overlay_duration_ms);
    add("VSIM", o);
  }
  {
    Out o;
    o.u8(p.background.r);
    o.u8(p.background.g);
    o.u8(p.background.b);
    o.u8(0);
    o.u8(p.foreground.r);
    o.u8(p.foreground.g);
    o.u8(p.foreground.b);
    o.u8(0);
    add("COLR", o);
  }

  blob[44] = (uint8_t)(sections & 0xFF);
  blob[45] = (uint8_t)(sections >> 8);
  fixLength(blob);
  fixCrc(blob);
  return blob;
}

}  // namespace BlobWriter
