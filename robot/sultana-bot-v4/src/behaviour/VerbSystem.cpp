#include "VerbSystem.h"

#include <ctype.h>
#include <string.h>

#include "../face/VerbTimeline.h"

namespace VerbSystem {

namespace {

/// What is playing: a verb, and the trigger it stands for (if any). A
/// trigger the preset gives no verb is still a state to be in: asleep
/// with nothing to show is still asleep.
struct Playing {
  Verb verb;
  Trigger trigger;
};

constexpr Playing kNothing = {Verb::None, Trigger::None};

Playing sCurrent = kNothing;
uint32_t sEnteredAtMs = 0;
uint32_t sLingerUntilMs = 0;

bool sTransientActive = false;
Playing sTransient = kNothing;
Playing sTransientPost = kNothing;
uint32_t sTransientUntilMs = 0;
uint32_t sTransientBlendOutAtMs = 0;
uint32_t sTransientStartedMs = 0;

bool ieq(const char* a, const char* b) {
  if (!a || !b) return false;
  while (*a && *b) {
    if (tolower((unsigned char)*a) != tolower((unsigned char)*b)) return false;
    ++a;
    ++b;
  }
  return *a == '\0' && *b == '\0';
}

Playing forTrigger(Trigger t) {
  if (t == Trigger::None) return kNothing;
  return {FaceConfig::verbForTrigger(t), t};
}

Playing forVerb(Verb v) {
  if (v == Verb::None) return kNothing;
  return {v, FaceConfig::triggerForVerb(v)};
}

bool isNothing(const Playing& p) { return p.verb == Verb::None && p.trigger == Trigger::None; }

void setCurrent(const Playing& p) {
  sTransientActive = false;
  sCurrent = p;
  sEnteredAtMs = millis();
  sLingerUntilMs = 0;
}

void startTransient(const Playing& overlay, uint32_t durationMs, bool explicitPost,
                    const Playing& post) {
  if (overlay.verb == Verb::None) {
    // Nothing to show. What was to follow it still happens.
    if (explicitPost && overlay.trigger != Trigger::None) setCurrent(post);
    return;
  }
  if (durationMs == 0) durationMs = 1;

  const uint32_t now = millis();
  const uint32_t blendMs = Face::kVerbTransitionDurMs;
  if (durationMs <= blendMs) durationMs = blendMs + 1;

  sTransientPost = explicitPost ? post : sCurrent;

  sTransientActive = true;
  sTransient = overlay;
  sTransientStartedMs = now;
  sTransientUntilMs = now + durationMs;
  sTransientBlendOutAtMs = now + durationMs - blendMs;
}

void endTransient() {
  sTransientActive = false;
  sTransient = kNothing;
  sCurrent = sTransientPost;
  // It has been the one shown since the cross-fade began, and its time
  // counts from there: restarting it now would jump its timeline back.
  sEnteredAtMs = sTransientBlendOutAtMs;
  sLingerUntilMs = 0;
}

const Playing& effectivePlaying() {
  if (!sTransientActive) return sCurrent;
  if (millis() >= sTransientBlendOutAtMs) return sTransientPost;
  return sTransient;
}

}  // namespace

void begin() {
  sCurrent = forTrigger(Trigger::Asleep);
  sEnteredAtMs = millis();
  sLingerUntilMs = 0;
  sTransientActive = false;
  sTransient = kNothing;
  sTransientPost = kNothing;
  sTransientUntilMs = 0;
  sTransientBlendOutAtMs = 0;
  sTransientStartedMs = 0;
}

void tick() {
  const uint32_t now = millis();

  if (sTransientActive && now >= sTransientUntilMs) {
    endTransient();
    return;
  }

  if (sLingerUntilMs != 0 && now >= sLingerUntilMs) {
    sLingerUntilMs = 0;
    if (!isNothing(sCurrent) && sCurrent.trigger != Trigger::Asleep) {
      sCurrent = forTrigger(Trigger::Thinking);
      sEnteredAtMs = now;
    }
  }

  if (sCurrent.trigger == Trigger::Executing &&
      (now - sEnteredAtMs) >= FaceConfig::active().verbSim.strain_delay_ms) {
    sCurrent = forTrigger(Trigger::Straining);
    sEnteredAtMs = now;
  }
}

void setTrigger(Trigger t) { setCurrent(forTrigger(t)); }

void setVerb(Verb v) { setCurrent(forVerb(v)); }

void clearVerb() { setCurrent(kNothing); }

void armLinger(uint32_t ms) {
  if (ms == 0) {
    sLingerUntilMs = 0;
    return;
  }
  sLingerUntilMs = millis() + ms;
}

void fireOverlay(Trigger overlay, uint32_t durationMs) {
  startTransient(forTrigger(overlay), durationMs, false, kNothing);
}

void fireOverlay(Trigger overlay, uint32_t durationMs, Trigger after) {
  startTransient(forTrigger(overlay), durationMs, true, forTrigger(after));
}

void fireOverlay(Verb overlayVerb, uint32_t durationMs) {
  startTransient(forVerb(overlayVerb), durationMs, false, kNothing);
}

void fireOverlay(Verb overlayVerb, uint32_t durationMs, Verb postOverlayVerb) {
  startTransient(forVerb(overlayVerb), durationMs, true, forVerb(postOverlayVerb));
}

Verb current() { return sCurrent.verb; }

Trigger currentTrigger() { return sCurrent.trigger; }

Verb effective() { return effectivePlaying().verb; }

Trigger effectiveTrigger() { return effectivePlaying().trigger; }

bool overlayActive() { return sTransientActive; }

uint32_t enteredAtMs() { return sEnteredAtMs; }

uint32_t timeInCurrentMs() { return millis() - sEnteredAtMs; }

uint32_t timeInEffectiveMs() { return millis() - effectiveEnteredAtMs(); }

uint32_t effectiveEnteredAtMs() {
  if (!sTransientActive) return sEnteredAtMs;
  // An overlay's last stretch already shows what follows it.
  if (millis() >= sTransientBlendOutAtMs) return sTransientBlendOutAtMs;
  return sTransientStartedMs;
}

DebugState debugState() {
  const Verb eff = effective();
  return DebugState{
      sCurrent.verb,
      eff,
      sTransientActive ? sTransient.verb : Verb::None,
      sTransientPost.verb,
      Verb::None,
      sTransientActive,
      false,
      sEnteredAtMs,
      sLingerUntilMs,
      sTransientUntilMs,
      0,
  };
}

const char* verbName(Verb v) {
  const FaceConfig::Preset& p = FaceConfig::active();
  const uint8_t i = (uint8_t)v;
  if (i >= p.verbCount) return "?";
  return p.verbSlugs[i];
}

bool parseVerb(const char* text, Verb* outVerb) {
  if (!text || !outVerb) return false;
  if (ieq(text, "attractingattention")) {
    text = "attracting_attention";
  }
  const FaceConfig::Preset& p = FaceConfig::active();
  for (uint8_t i = 0; i < p.verbCount; ++i) {
    if (ieq(text, p.verbSlugs[i])) {
      *outVerb = (Verb)i;
      return true;
    }
  }
  return false;
}

}  // namespace VerbSystem
