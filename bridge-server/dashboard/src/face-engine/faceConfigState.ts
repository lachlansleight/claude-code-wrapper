import type { MutableEmotionTriangulation } from "./emotionTriangulationLive";
import type {
    EmotionPoint,
    EmotionSimConfig,
    FrameAnimConfig,
    IdleAnimRow,
    ParamI16,
    PresetColours,
    TriggerVerbs,
    VerbSimConfig,
} from "./faceConfigTypes";
import type { MutableVerbTimeline } from "./mutableVerbTimelines";

/** Full editor session copy of shipped face config + live triangulation. */
export interface FaceConfigState {
    /**
     * Snapshot / codegen schema version (3 = arm fields in FaceParams, 4 = LED
     * fields, 5 = additive spotlight, 6 = verb notes, 7 = triggers, colours,
     * the breathing flag and the resting emotion, 8 = a verb's fields each
     * move between their own keys).
     */
    schemaVersion?: number;
    expressions: string[];
    expressionIsEmotion: boolean[];
    emotionNames: string[];
    emotionPoints: EmotionPoint[];
    /** One per emotion: false for a face that holds still instead of breathing. */
    emotionBreathes: boolean[];
    /** Slug of the emotion the mood rests at, and that the face shows with nothing else to go on. */
    restingEmotion: string;
    pickOrderIndices: number[];
    namedEmotionToExpressionIndex: number[];
    baseTargets: ParamI16[][];
    verbKeyframeOverridesMax: number;
    verbKeyframesMax: number;
    verbTimelines: MutableVerbTimeline[];
    /** Which verb the firmware plays for each of its triggers. */
    triggers: TriggerVerbs;
    /** Background and foreground. */
    colours: PresetColours;
    bobAmpFollowEmotionArm: number;
    idleAnim: IdleAnimRow[];
    emotionSim: EmotionSimConfig;
    frameAnim: FrameAnimConfig;
    verbSim: VerbSimConfig;
    verbTransitionDurMs: number;
    emotionTriangulation: MutableEmotionTriangulation;
}
