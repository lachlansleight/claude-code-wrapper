import {
    buildEmotionTriangulationFromPoints,
    cloneMutableEmotionTriangulation,
} from "./emotionTriangulationLive";
import type { FaceConfigState } from "./faceConfigState";
import {
    BOB_AMP_FOLLOW_EMOTION_ARM,
    kVerbKeyframeOverridesMax,
    kVerbKeyframesMax,
    type IdleAnimRow,
    type ParamI16,
    type Rgb,
} from "./faceConfigTypes";
import { FieldIndex } from "./faceConfigTypes";
import { ensureVerbTimelines } from "./faceConfigMutations";
import { FACE_CONFIG_SCHEMA_VERSION, migrateFaceConfig } from "../face-config-codegen/migrateSchema";
import {
    cloneVerbNotes,
    type MutableVerbTimeline,
} from "./mutableVerbTimelines";

const FIELD_COUNT = FieldIndex.Count;

/** Rows shorter than `FieldIndex.Count` come from an older schema; `migrateFaceConfig` pads them. */
function cloneBaseTargets(src: readonly (readonly ParamI16[])[]): ParamI16[][] {
    return src.map(row => row.slice(0, FIELD_COUNT).map(c => ({ value: c.value, strength: c.strength })));
}

function cloneIdleAnim(src: readonly IdleAnimRow[]): FaceConfigState["idleAnim"] {
    return src.map(r => ({ ...r }));
}

/** Deep clone of shipped tables into a mutable `FaceConfigState`. */
export function cloneFaceConfigState(src: FaceConfigState): FaceConfigState {
    return migrateFaceConfig({
        schemaVersion: src.schemaVersion,
        expressions: [...src.expressions],
        expressionIsEmotion: [...src.expressionIsEmotion],
        emotionNames: [...src.emotionNames],
        emotionPoints: src.emotionPoints.map(p => ({ ...p })),
        pickOrderIndices: [...src.pickOrderIndices],
        namedEmotionToExpressionIndex: [...src.namedEmotionToExpressionIndex],
        baseTargets: cloneBaseTargets(src.baseTargets),
        verbKeyframeOverridesMax: src.verbKeyframeOverridesMax,
        verbKeyframesMax: src.verbKeyframesMax,
        verbTimelines: src.verbTimelines.map(tab => ({
            verb: tab.verb,
            loop_duration_ms: tab.loop_duration_ms,
            keyframe_count: tab.keyframe_count,
            keyframes: tab.keyframes.map(kf => ({
                time_ms: kf.time_ms,
                override_count: kf.override_count,
                overrides: kf.overrides.map(o => ({ ...o })),
            })),
            sound_loop: tab.sound_loop ?? false,
            notes: cloneVerbNotes(tab.notes),
        })),
        bobAmpFollowEmotionArm: src.bobAmpFollowEmotionArm,
        idleAnim: cloneIdleAnim(src.idleAnim),
        emotionSim: { ...src.emotionSim },
        frameAnim: { ...src.frameAnim },
        verbSim: { ...src.verbSim },
        verbTransitionDurMs: src.verbTransitionDurMs,
        emotionTriangulation: cloneMutableEmotionTriangulation(src.emotionTriangulation),
        triggers: src.triggers && { ...src.triggers },
        emotionBreathes: src.emotionBreathes && [...src.emotionBreathes],
        restingEmotion: src.restingEmotion,
        colours: src.colours && {
            background: [...src.colours.background],
            foreground: [...src.colours.foreground],
        },
    } as FaceConfigState);
}
