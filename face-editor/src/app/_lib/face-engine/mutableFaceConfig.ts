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
import { ensureSystemVerbTimelines } from "./faceConfigMutations";
import { FACE_CONFIG_SCHEMA_VERSION, migrateFaceConfig } from "../face-config-codegen/migrateSchema";
import {
    cloneMutableVerbTimelines,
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

/** Build mutable session state from shipped tables (requires regenerated `FACE_CONFIG_DATA.ts`). */
export function buildFaceConfigStateFromSource(): FaceConfigState {
    // Dynamic import so a stale generated file does not break snapshot-only codegen.
    const data = require("./FACE_CONFIG_DATA") as typeof import("./FACE_CONFIG_DATA");
    const emotionNames = [...data.kEmotionNames];
    const emotionPoints = data.kEmotionPoints.map((p: { v: number; a: number }) => ({
        v: p.v,
        a: p.a,
    }));
    const emotionTriangulation = buildEmotionTriangulationFromPoints(emotionNames, emotionPoints);
    const base: FaceConfigState = {
        // FACE_CONFIG_DATA.ts is written by this editor at the current schema.
        schemaVersion: FACE_CONFIG_SCHEMA_VERSION,
        expressions: [...data.EXPRESSIONS],
        expressionIsEmotion: [...data.kExpressionIsEmotion],
        emotionNames,
        emotionPoints,
        pickOrderIndices: [...data.kPickOrderIndices],
        namedEmotionToExpressionIndex: [...data.kNamedEmotionToExpressionIndex],
        baseTargets: cloneBaseTargets(data.kBaseTargets),
        verbKeyframeOverridesMax: data.kVerbKeyframeOverridesMax,
        verbKeyframesMax: data.kVerbKeyframesMax,
        verbTimelines: cloneMutableVerbTimelines() as MutableVerbTimeline[],
        bobAmpFollowEmotionArm: BOB_AMP_FOLLOW_EMOTION_ARM,
        idleAnim: cloneIdleAnim(data.kIdleAnim),
        emotionSim: { ...data.kEmotionSim },
        frameAnim: { ...data.kFrameAnim },
        verbSim: { ...data.kVerbSim },
        verbTransitionDurMs: data.kVerbTransitionDurMs,
        emotionTriangulation,
        triggers: { ...data.kTriggers },
        emotionBreathes: [...data.kEmotionBreathes],
        restingEmotion: data.kRestingEmotion,
        colours: {
            background: [...data.kColours.background] as Rgb,
            foreground: [...data.kColours.foreground] as Rgb,
        },
    };
    return migrateFaceConfig(ensureSystemVerbTimelines(base));
}
