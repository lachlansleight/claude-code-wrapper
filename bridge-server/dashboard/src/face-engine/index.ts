/**
 * `face-engine` is React-free: rendering, tweening, and emotion blend math
 * mirror `sultana-bot-v3` (`FaceRenderer`, `FrameController`, `EmotionBlend`).
 *
 * Dependency direction: `presets` → `emotionBlend` → `frameController`; triangulation is
 * computed at load from `kEmotionPoints` (Delaunay). Firmware mesh: written by Save (`face-config-codegen`).
 */

export {
    createFrameController,
    type FrameController,
    type LedRingState,
    type StaticOverrideState,
} from "./frameController";
export { LED_RING_COUNT, ledLinearRgb, ledRingLights } from "./ledRing";
export { createFaceRenderer, type FaceRendererApi } from "./faceRenderer";
export { createEmotionBlend, type EmotionBlendApi } from "./emotionBlend";
export { createRobotSettings, type RobotSettings } from "./robotSettings";
export {
    buildEmotionTriangulationFromPoints,
    retriangulateEmotionAnchors,
} from "./emotionTriangulationLive";
export { tft, TFTSprite } from "./tftSprite";
export type { FaceParams, ParamField } from "./faceParams";
export {
    PARAM_FIELD_LABEL,
    PARAM_FIELDS_UI_ORDER,
    PARAM_UI_SECTIONS,
    paramFieldLabel,
} from "./faceParams";
export {
    PARAM_FIELDS,
    expressionsList,
    paramFieldsList,
    baseTargetForExpression,
    isEmotionExpression,
} from "./presets";
