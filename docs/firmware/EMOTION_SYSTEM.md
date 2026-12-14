# Emotion system

The robot's emotional state is modelled as a single point in a 2D space:
**valence** on the x-axis (negative = unhappy, positive = happy) and
**activation** (or arousal) on the y-axis (low = calm, high = aroused).
Continuous fields make blending well-defined; named emotions like *Happy*
or *Frustrated* are derived from the point's position.

The emotions themselves are the active preset's: their names, their points,
their faces and which one is the resting emotion. The code names none of
them; a `NamedEmotion` is an index. This page gives the built-in preset's
13.

Two modules and the preset own this:

- `src/behaviour/EmotionSystem.{h,cpp}` — the point and its dynamics.
- `src/behaviour/EmotionBlend.{h,cpp}` — blend the emotions' rows
  (`FaceParams`, including the arm fields, and the idle-animation rows)
  at the current point.
- The active preset (`src/face/FacePreset.h`) — the emotion points, the
  pick order, the resting emotion, and the anchors and Delaunay triangles.
  The built-in preset's are generated, in
  `src/face/BuiltinPreset.generated.h`.

The exact rules for how events move the point are in
[`EVENT_RULES.md`](EVENT_RULES.md#emotion-rules).

## Three layers

The system maintains three layered values:

```
goal   ── decays toward held drivers, receives impulses
  │
  │ τ = 50 ms
  ▼
raw    ── continuous (v, a), what renderers read
  │
  │ Voronoi assignment + hysteresis
  ▼
snap   ── nearest NamedEmotion (one of the preset's; 13 in the built-in)
```

### Goal layer

Receives instantaneous impulses (e.g. `+0.7V, +0.9A` on a completed
`turn.ended`) and is also pulled by **held drivers**. Activation decays
with τ ≈ 6 s, but only from above and only down to the 0.5 baseline
(`baseline_activation`): below 0.5 it stays put (boot starts it at 0).
Valence relaxes toward the active driver's target with τ ≈ 90 s (or
toward 0 with no driver), so held drivers act slowly: a 10 s permission
wait moves valence only about a tenth of the way to −0.6. The decay
constants are the preset's `emotionSim`.

### Raw layer

A first-order filter that follows the goal with τ = 50 ms
(`tau_ms_raw_follow`). This is
what `EmotionBlend` reads. It exists so that discrete impulses (a
`turn.ended` adding +0.7 valence in one tick) animate into the geometry
instead of teleporting it.

### Snap layer

The raw point is assigned to the nearest of the preset's `NamedEmotion`
anchors using Euclidean distance in (v, a) space, with ties going to
whichever comes first in the preset's `pickOrder`. If no emotion is within
`dist_sq_tie_eps` of the nearest, the snap is the preset's resting emotion.
(In practice the snap always reports the resting emotion, Neutral in the
built-in: `dist_sq_tie_eps` is −7, so the tie test in `emotionForPoint`
never passes. Nothing visible depends on it.) To prevent flapping
near the Voronoi boundaries:

- The current snap survives until a *meaningfully* closer anchor
  appears (Δdist > 0.05).
- That challenger must remain closer for ≥100 ms before the snap flips.

The snapped name is shown on the debug screen, and `SceneContextFill`
uses it for the effective expression when no verb is active (so that is
always the resting emotion's). **The face geometry does not use the
snap**: it comes from the continuous blend at the raw point.

## Held drivers

External systems can pull the goal valence toward a value while a
condition holds. Each driver has a numeric id and a target valence, and is
held or released. There are 8 slots; the driver with the largest `|target|`
wins (they don't add). `EventRouter` holds two today, PendingPermission
(id 1, −0.6) and Straining (id 2, −0.4); when each is held is in
[`EVENT_RULES.md`](EVENT_RULES.md#polled-drivers). With no driver held, the
goal valence relaxes back toward 0. The bridge can also hold and release
drivers directly with the `setHeldValenceTarget` and
`releaseHeldValenceTarget` raw commands.

## Public API

```cpp
namespace EmotionSystem {
  void begin();
  void tick();

  // Instantaneous deltas
  void impulse(float dValence, float dActivation);
  void setValence(float v);
  void setArousal(float a);
  void modifyValence(float dV);
  void modifyArousal(float dA);

  // Held drivers
  void setHeldTarget(uint8_t driverId, float targetV);
  void releaseHeldTarget(uint8_t driverId);

  Emotion         raw();      // (v, a) ∈ [-1,+1] × [0,1]
  SnappedEmotion  snapped();  // raw + nearest NamedEmotion
  DebugState      debugState();
}
```

## Anchor table

The built-in preset's 13 anchors (its `emotionPoints`, rounded here) are
placed in (v, a) space. They are moved by dragging them in the face
editor's Emotions tab; adding or removing an emotion is done there too.

| NamedEmotion  |     v |     a |
|---------------|------:|------:|
| Neutral       |   0.0 |   0.5 |
| Happy         |  +0.5 |   0.5 |
| Excited       |  +1.0 |   0.6 |
| Joyful        |  +1.0 |   1.0 |
| Sad           | -0.53 |  0.50 |
| Sleepy        |  -0.2 |   0.0 |
| Distressed    |  -1.0 |   1.0 |
| Blissed       |  +1.0 |   0.0 |
| Depressed     |  -1.0 |   0.0 |
| Shocked       |  -0.3 |   1.0 |
| Disappointed  |  -1.0 |  0.31 |
| Gleeful       |  +0.6 |   1.0 |
| Frustrated    | -0.69 |  0.77 |

These positions, plus the Delaunay triangulation derived from them, are
the input to the blend.

## Triangulation blend

The triangulation is part of the preset: `anchors` and `triangles`. It is
**generated** from the preset's emotion points (with `delaunator`): by the
bridge when it compiles a preset for a device, and for the built-in when
`npm run builtin` writes both firmwares' `BuiltinPreset.generated.h`; see
[`FACE_PRESETS.md`](../FACE_PRESETS.md). It contains:

- The 13 anchors, each with its emotion's index (`NamedEmotion`).
- 15 Delaunay triangles, each named by three anchor indices.

At runtime, `EmotionBlend::blendedFaceParams(v, a)`:

1. Clamps `(v, a)` to [−1, 1] × [0, 1] and finds the triangle that
   contains it, allowing a small tolerance at the edges (slightly negative
   weights are clamped to 0 and the rest renormalised). If no triangle
   contains the point, it returns the nearest anchor's row unblended.
2. Computes barycentric weights `(la, lb, lc)` for the triangle's three
   anchors.
3. For every `FaceParams` field, calls `blendParam3()`:

```cpp
ParamI16 blendParam3(a, b, c, la, lb, lc) {
    float wa = la * a.strength;
    float wb = lb * b.strength;
    float wc = lc * c.strength;
    float w  = wa + wb + wc;
    if (w <= 1e-6)   // no anchor cares: plain barycentric value, strength 0
        return ParamI16{ round(a.value*la + b.value*lb + c.value*lc), 0 };
    return ParamI16{
        round((a.value*wa + b.value*wb + c.value*wc) / w),
        min(100, round(a.strength*la + b.strength*lb + c.strength*lc))
    };
}
```

Strength acts as both a per-anchor weight and survives in the output, so
fields that are "not specified" by an emotion's row (strength 0)
contribute nothing and don't drag the result toward 0.

The same triangle/barycentrics drive two parallel blends:

- `blendedFaceParams(v, a)` → 32 `ParamI16` fields (face geometry, mood ring,
  arm: `arm_min_deg`, `arm_max_deg`, `arm_period_ms`, `arm_interval_ms`, and
  the LED ring's four `led_*` fields, which every emotion holds at the same
  defaults and verbs keyframe).
- `blendedIdleAnim(v, a)` → blink/gaze/bob amplitude policy; consumed by
  `FrameController` for idle behaviour.

Arm fields are part of `FaceParams`, so they blend like any other field;
`MotionBehaviors` reads them from `Face::effectiveFaceParams()` after
smoothing and the verb combine (see [`MOTION.md`](MOTION.md)).

Each anchor is a single point. At an anchor the blend is that emotion's
row exactly; across each triangle the fields vary linearly between its
three corners, so the face changes continuously as the point moves.

## Per-frame update (inside `EmotionSystem::tick()`)

1. Apply held-driver pull on `goal.v`: ease toward the active driver's
   target with τ ≈ 90 s.
2. Decay `goal.a` with τ ≈ 6 s, from above only, floored at 0.5.
3. Ease `raw` toward `goal` with τ = 50 ms (independent on each axis).
4. Compute distance from `raw` to every anchor.
5. Update the snap with Δdist > 0.05 / ≥100 ms hysteresis.

The output is read by `SceneContextFill`:

- `ctx.mood_v`, `ctx.mood_a` — raw point.
- `ctx.base_face_params` — `EmotionBlend::blendedFaceParams(v, a)` (32 fields).
- `ctx.snapped_emotion` — string name from `snapped()`.
