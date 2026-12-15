#pragma once

#include <Arduino.h>

#include "SceneTypes.h"

namespace Face {

/** Initialise smoothed emotion state (call from `Face::begin`). */
void effectiveParamsBegin();

/** Smooth toward `ctx.base_face_params`, apply verb timeline overrides, store result. */
void tickEffectiveParams(const SceneContext& ctx, uint32_t now);

/** Last combined face + arm parameters (emotion smooth + verb overrides). */
const FaceParams& effectiveFaceParams();

/** The emotion's row under the verb, smoothed: what `effectiveFaceParams()` is with no verb. */
const FaceParams& smoothedEmotionParams();

void invalidateEffectiveParams();

}  // namespace Face
