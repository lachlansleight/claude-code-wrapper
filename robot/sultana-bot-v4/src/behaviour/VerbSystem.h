#pragma once

#include <Arduino.h>

/**
 * @file VerbSystem.h
 * @brief Discrete state machine: "what is the robot doing right now?"
 *
 * VerbSystem owns the *what*. It is one of the two behaviour systems
 * the firmware composes (the other being EmotionSystem, which owns the
 * *how it feels*). Each verb maps to a face animation and an arm
 * motion behaviour via Face::Expression.
 *
 * ## Triggers and verbs
 * The firmware knows a fixed list of situations, the `Trigger`s
 * (`face/FacePreset.h`). Which verb each one plays is the active
 * preset's choice, and a trigger may play none. So what is playing is a
 * pair: the trigger that is active, and the verb it plays.
 *
 * EventRouter sets triggers. A verb can also be started by name (the
 * bridge's `startVerb` and `setOverlay`): it then counts as the first
 * trigger that plays it, if one does, so that starting the preset's
 * sleeping verb by name puts the robot to sleep as the trigger would.
 *
 * Code that depends on the situation asks for the trigger (asleep?
 * reading?). Code that draws asks for the verb.
 *
 * ## Layered semantics
 *
 *  - **Current** — the steady-state activity. Set by EventRouter from
 *    agent_event activity flow (a tool that reads started → Reading, a
 *    file write → Writing, a shell command → Executing).
 *  - **Linger** — when an activity finishes, the caller can armLinger()
 *    a window during which the verb stays put before it auto-decays
 *    to Thinking. Prevents flicker between rapid same-type tools and
 *    "Thinking" gaps.
 *  - **Strain promotion** — Executing held continuously for the preset's
 *    strain delay (5 s) is automatically promoted to Straining (the
 *    "this is taking a while" pose).
 *  - **Transient overlay** — a trigger or verb (via `fireOverlay()`)
 *    plays for a fixed duration with timeline cross-fade in/out. A
 *    second `fireOverlay()` replaces the in-flight one (previous post
 *    discarded). An overlay whose trigger plays no verb has nothing to
 *    show: it goes straight to what was to follow it.
 *
 * ## Asleep
 * `Trigger::Asleep` is the boot/idle state. Re-entered when a session
 * ends; `Waking` is often played as a transient overlay when activity
 * resumes. The one exception is a boot where no bridge was found:
 * nothing would ever wake the robot, so EventRouter::startIdle() clears
 * the verb.
 *
 * ## Effective verb
 * Renderers should always read effective() and effectiveTrigger(), not
 * current(): during a transient overlay they return the overlay until
 * the blend-out window, then what follows it.
 */
#include "../face/FacePreset.h"

namespace VerbSystem {

struct DebugState {
  Verb current;
  Verb effective;
  Verb overlayVerb;
  Verb preOverlayVerb;
  Verb queuedOverlayVerb;
  bool overlayActive;
  bool overlayQueued;
  uint32_t enteredAtMs;
  uint32_t lingerUntilMs;
  uint32_t overlayUntilMs;
  uint32_t queuedOverlayDurationMs;
};

void begin();

void tick();

/// Make @p t the current trigger, playing whatever verb the preset gives it.
void setTrigger(Trigger t);

/// Play @p v, by name. It counts as the first trigger that plays it, if any.
void setVerb(Verb v);

void clearVerb();

void armLinger(uint32_t ms);

/// Play @p overlay for @p durationMs, then go back to what was current.
void fireOverlay(Trigger overlay, uint32_t durationMs);

/// Play @p overlay for @p durationMs, then make @p after current.
void fireOverlay(Trigger overlay, uint32_t durationMs, Trigger after);

void fireOverlay(Verb overlayVerb, uint32_t durationMs);

void fireOverlay(Verb overlayVerb, uint32_t durationMs, Verb postOverlayVerb);

Verb current();

/// The trigger that is current; None for a verb no trigger plays, or no verb.
Trigger currentTrigger();

Verb effective();

/// The trigger behind effective().
Trigger effectiveTrigger();

bool overlayActive();

uint32_t enteredAtMs();

uint32_t timeInCurrentMs();

/// How long effective() has been the one shown: the verb timeline's
/// playhead. What follows an overlay counts from when the overlay's
/// cross-fade out began, and carries on from there once it is current.
uint32_t timeInEffectiveMs();

uint32_t effectiveEnteredAtMs();

DebugState debugState();

const char* verbName(Verb v);

bool parseVerb(const char* text, Verb* outVerb);

}  // namespace VerbSystem
