# Event rules

The exact rules the firmware uses to turn bridge messages into verbs and
emotion. This is the reference; the other docs link here rather than repeat
it. The code is in `src/app/EventRouter.cpp`, `src/behaviour/VerbSystem.cpp`,
`src/behaviour/EmotionSystem.cpp` and `src/agents/AgentEvents.cpp`, which are
identical in `sultana-bot-v3` and `sultana-bot-v4`. If this page and the code
disagree, the code wins; `cd robot/sultana-bot-v3/host && make test` replays
recorded sessions through it and diffs the result.

The rules are written in **triggers**. The firmware names situations
(Thinking, Reading, Asleep, …) and the active preset says which verb each
one plays, if any; see
[`VERB_SYSTEM.md`](VERB_SYSTEM.md#triggers-and-verbs). In the built-in
preset every trigger plays the verb of the same name (Asleep plays
`sleeping`, Attention plays `attracting_attention`), which is what the
traces show.

## Message path

1. `BridgeClient` parses each text frame into a `JsonDocument`, in
   `Bridge::tick()` on the main loop, and passes it to `CloudLink`, which
   keeps the frames about pairing and which bus to follow for itself and
   hands on the rest.
2. `EventRouter::onBridgeMessage` hands it, in this order, to
   `dispatchRawCommand` (see
   [`BRIDGE_AND_EVENTS.md`](BRIDGE_AND_EVENTS.md#raw-commands)),
   `AgentEvents::dispatch`, then `BridgeControl::dispatch`.
3. For `type == "agent_event"`, `AgentEvents` runs the session latch (below),
   updates `AgentState`, then calls the router's event handler.

The socket runs on its own task and queues what it receives.
`Bridge::tick()` applies up to 6 queued frames per loop, in arrival order,
before that loop's `EventRouter::tick()`. One hook can fan out into several
events (Claude's Stop gives `message.assistant` then `turn.ended`); they
usually land in the same loop, but a burst of more than 6, or a second event
that arrives after the queue was drained, is applied on a later loop, so a
tick can run between two events of one hook. If the main loop falls far
behind, frames are dropped (the queue holds 24). The host build feeds frames in directly, so `make test`
doesn't exercise the queue.

## Session latch

The robot shows one session at a time and keeps no per-session state.
`AgentEvents::latchFilter` decides which events get through:

- An event with no `session_id` passes only while nothing is latched.
- If nothing is latched, the first session seen is latched.
- Events from another session are dropped, except `turn.started` and
  `session.started`, which take the latch. In effect the most recent turn
  start wins.
- A `session.ended` from the latched session unlatches it, and is still
  processed.
- An `active_sessions` frame latches its first id if nothing is latched, and
  unlatches the current session if it isn't in the list.
- While connected with nothing latched, the router sends
  `{"type":"request_sessions"}` every 5 s.
- A disconnect clears the latch.

## Events

These apply only to events that pass the latch.

| `event.kind` | Trigger | Emotion |
|---|---|---|
| `session.started` | `fireOverlay(Waking, 1500, None)` | `setValence(+0.6)`, `setArousal(+0.6)`: absolute values, not an impulse |
| `session.ended` | `setTrigger(Asleep)` | — |
| `turn.started` | If the current trigger is Asleep: `fireOverlay(Waking, 1500, Thinking)`. Otherwise `setTrigger(Thinking)`. | — |
| `activity.started` | `shell.exec` → Executing. `file.write`, `file.delete`, `notebook.edit` → Writing. Everything else → Reading, including `shell.background`. | — |
| `activity.finished`, `activity.failed` | `armLinger(1000)` | — |
| `turn.ended`, `cause` `completed` or absent | `fireOverlay(Celebrating, 3000, None)` | `impulse(+0.7, +0.9)` |
| `turn.ended`, `cause` `error` | `clearVerb()` | `impulse(−0.3, 0)` |
| `turn.ended`, `cause` `aborted` | `clearVerb()` | — |
| `notification` whose text starts with `Claude needs` (case-sensitive) | `fireOverlay(Attention, 1500)`: afterwards it returns to what was current when it fired | — |
| anything else (`message.*`, `thinking`, `permission.*`, `todo.updated`, `subagent.*`, …) | — | — |

Every event that passes the latch also updates `AgentState`, which the
text and debug screens and the polled drivers read. The parts that matter
for behaviour:

- `turn.started` resets the per-turn read/write counters and clears any
  pending permission.
- `activity.finished` and `activity.failed` add one to the read or write
  counter, using `AgentEvents::classifyActivity`. A `shell.exec` whose
  command looks like it writes (`>`, `tee`, `rm`, `mkdir`, package
  installs, …) counts as a write here, though its trigger is always Executing.
- `permission.requested` sets `pending_permission` to the request id;
  `permission.resolved` with the same id clears it. `turn.ended` and
  `session.ended` clear it too.

## Polled drivers

`EventRouter::tick` checks two conditions every loop and holds or releases
an emotion driver to match:

| Driver (id) | Held while | Valence target |
|---|---|---|
| PendingPermission (1) | `AgentState.pending_permission` is non-empty | −0.6 |
| Straining (2) | the current trigger is Straining and has been for ≥ 30 s | −0.4 |

Valence moves toward the strongest held target with τ = 90 s, so a
10 s permission wait moves it only about a tenth of the way.

## Verb rules

`VerbSystem::begin()` starts in the **Asleep** trigger.

What is playing is a trigger and the verb the preset gives it. A trigger
with no verb is still a state: asleep with nothing to show is still asleep.

- **`setTrigger(t)`** cancels any overlay at once, makes `t` current with
  its verb, restarts its time and clears the linger. Setting the trigger it
  already has still restarts its time, which restarts the timeline phase
  and the strain timer. `setTrigger(None)` is `clearVerb()`. Every trigger
  goes through the same path: `setTrigger(Waking)` makes Waking current,
  not an overlay.
- **`setVerb(v)`** does the same for a verb started by name (the bridge's
  `startVerb`). Its trigger is the first one that plays `v` in the active
  preset, or None if no trigger does. `setVerb(None)` is `clearVerb()`.
- **`fireOverlay(t, ms[, after])`** plays `t`'s verb for `ms`, at least
  501 ms (the 500 ms cross-fade plus one). What follows it is `after`, or,
  in the two-argument form, whatever was current when it fired. A new
  overlay replaces one in flight. Firing an overlay doesn't clear the
  linger. If the preset gives `t` no verb there is nothing to play: with an
  `after`, that becomes current at once, as `setTrigger(after)` would make
  it; without one, nothing changes. Two more forms take verbs, for the
  bridge's `setOverlay`.
- **`effective()`** is the overlay verb until 500 ms before the overlay
  ends, then the verb that follows, so the cross-fade happens inside the
  overlay's duration. **`effectiveTrigger()`** is the trigger behind it.
- **`timeInEffectiveMs()`**, the verb timeline's playhead, counts from when
  `effective()` began to show: the overlay's start for the overlay, and the
  start of the overlay's last 500 ms for what follows it. That time carries
  on when the overlay ends, so the verb's timeline doesn't jump.
- **`tick()`**, in order:
  1. If the overlay has run out, make what follows it current, with its
     time counted from 500 ms before (when it began to show), clear the
     linger, and return for this loop.
  2. If the linger has run out, and something is playing that isn't the
     Asleep trigger, the Thinking trigger becomes current and its time
     restarts, even if it was already Thinking and even while an overlay
     is playing.
  3. If the current trigger has been Executing for ≥ 5 s (the preset's
     `verbSim.strain_delay_ms`), it becomes Straining. A linger doesn't
     stop this. After an overlay that gave back Executing, the 5 s count
     from when Executing began to show again.

Nothing is protected or queued: a `turn.started` during Celebrating cuts it
off at once, and the face still fades over 500 ms through the timeline
cross-fade. There is no idle timeout into Asleep; only boot and
`session.ended` lead there. After a completed turn the face plays
Celebrating, then shows no verb indefinitely. If no bridge is found at
boot, `EventRouter::startIdle()` clears the boot Asleep trigger so the
robot sits awake in idle.

## Emotion rules

- **Goal.** `impulse`, `setValence`, `setArousal` and the `modify*` calls
  write the goal point, clamped to valence ∈ [−1, 1] and activation
  ∈ [0, 1]. `begin()` puts the goal and the raw point at (0, 0).
- **Raw** follows the goal with τ = 50 ms. It is what the face blends at.
- **Activation** decays toward 0 with τ = 6 s, but only from above and only
  down to 0.5. Below 0.5 it stays where it is, so it sits at 0 after boot
  until a session starts or a turn completes.
- **Valence** relaxes toward the strongest held driver's target (largest
  |target|), or toward 0 with none, with τ = 90 s. Completed turns
  (+0.7 each) therefore build up toward +1.
- **Snap.** The nearest-anchor snap has hysteresis (0.05, held 100 ms), but
  `dist_sq_tie_eps` is −7, so `emotionForPoint` always returns the preset's
  resting emotion (Neutral in the built-in). With no verb, the effective
  expression is therefore always the resting emotion's; the face's look
  comes from the continuous blend at the raw point (see
  [`EMOTION_SYSTEM.md`](EMOTION_SYSTEM.md)).

## Disconnect

When the WebSocket drops, `EventRouter::onBridgeConnection(false)`:

- calls `AgentEvents::notifyConnection(false)`, which clears the latch,
  `pending_permission`, the current tool and the text-mode strings (the
  per-turn counters are kept);
- clears the verb and any overlay, unless the current trigger is Asleep.

The emotion point is left alone. Both held drivers release on the next
tick, because their conditions no longer hold. The client retries the
connection every 2 s.

The same reset happens, without a disconnect, when a hosted bridge's
dashboard moves the robot to another bus: what the old bus's agent was doing
no longer applies.

## Constants

| Constant | Value | Where |
|---|---|---|
| `kVerbLingerMs` | 1000 | `EventRouter.cpp` |
| `kOverlayMs` (Waking, Attention, `setOverlay` default) | 1500 | `EventRouter.cpp` |
| Celebrating duration | 3000 | inline in `EventRouter.cpp` |
| `kStrainStressDelayMs` | 30000 | `EventRouter.cpp` |
| `kBlockedV` / `kStrainV` | −0.6 / −0.4 | `EventRouter.cpp` |
| `kErrorTurnValenceImpulse` | −0.3 | `EventRouter.cpp` |
| `kSessionPollMs` | 5000 | `EventRouter.cpp` |
| Session start / completed turn | +0.6 / +0.6 (set), +0.7 / +0.9 (impulse) | inline in `EventRouter.cpp` |
| `kVerbTransitionDurMs` | 500 | `face/VerbTimeline.h` |
| `verbSim.strain_delay_ms` | 5000 | the preset (`default_overlay_duration_ms` is unused) |
| `emotionSim` | `tau_ms_activation` 6000, `tau_ms_valence` 90000, `tau_ms_raw_follow` 50, `snap_hysteresis_dist` 0.05, `snap_hysteresis_hold_ms` 100, `dist_sq_tie_eps` −7, `baseline_activation` 0.5 | the preset |
| Text-mode tool linger | 1000 | `AgentEvents.cpp` |
| WebSocket heartbeat / reconnect | 15 s ping, 3 s timeout, 2 misses; 2 s retry | `bridge/BridgeClient.cpp` |

The two preset rows give the built-in preset's values, from
`face/BuiltinPreset.generated.h`. That file is written from
`bridge-server/presets/builtin.json`, so a hand edit to `kEmotionSim` or
`kVerbSim` there is lost the next time it is; see
[`FACE_PRESETS.md`](../FACE_PRESETS.md#changing-the-built-in).
