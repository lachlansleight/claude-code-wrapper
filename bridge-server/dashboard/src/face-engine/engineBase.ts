/**
 * What the engine's files share that is not part of any one preset: the
 * types, the "no expression" marker, and the capacities the firmware has.
 *
 * This stands where the face editor's generated `FACE_CONFIG_DATA.ts` stood.
 * That file also carried the built-in preset's tables, and the engine fell
 * back on them when it was given none. Here there is nothing to fall back
 * on: an engine is always built from a preset's document
 * (`face-config-codegen/snapshot.ts`), the built-in's included.
 */

export * from "./faceConfigTypes";
export * from "./faceConfigHelpers";

/**
 * An expression is a row of the preset's tables, by index. `Count` is the
 * marker for "none": the firmware's `kNoExpression`, which no preset has
 * rows enough to reach.
 */
export type Expression = number;
export const Expression = { Count: 255 } as const;

/** As `FaceConfig::kMaxKeyframeOverrides` and `kMaxKeyframes` in the firmware. */
export const kVerbKeyframeOverridesMax = 32;
export const kVerbKeyframesMax = 16;

/** The verb cross-fade, a constant of the firmware (`Face::kVerbTransitionDurMs`). */
export const kVerbTransitionDurMs = 500;
