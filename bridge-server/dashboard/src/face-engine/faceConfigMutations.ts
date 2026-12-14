import type { FaceConfigState } from "./faceConfigState";
import {
    buildEmotionTriangulationFromPoints,
    namedEmotionAnchorLabel,
} from "./emotionTriangulationLive";
import type { ParamI16 } from "./faceConfigTypes";
import { FieldIndex, P, TRIGGER_NAMES } from "./faceConfigTypes";
import {
    emotionSlugToExpressionName,
    validateSlug,
    verbSlugToExpressionName,
} from "./faceSchema";
import type { MutableVerbTimeline } from "./mutableVerbTimelines";

const EMPTY_PARAM_ROW = (): ParamI16[] => Array.from({ length: FieldIndex.Count }, () => P(0, 0));

function cloneRow(row: ParamI16[]): ParamI16[] {
    return row.map(c => ({ value: c.value, strength: c.strength }));
}

/** A new emotion starts as a copy of the resting one. */
function defaultEmotionRow(config: FaceConfigState): ParamI16[] {
    const resting = config.emotionNames.indexOf(config.restingEmotion);
    const row = config.namedEmotionToExpressionIndex[resting >= 0 ? resting : 0] ?? 0;
    const src = config.baseTargets[row];
    return src ? cloneRow(src) : EMPTY_PARAM_ROW();
}

/** A new verb blinks, bobs and looks about as the Thinking trigger's verb does, or else as the first row. */
function defaultVerbIdleRow(config: FaceConfigState) {
    const thinking = config.triggers.thinking ? config.expressions.indexOf(config.triggers.thinking) : -1;
    const idx = thinking >= 0 ? thinking : 0;
    return { ...config.idleAnim[idx]! };
}

function defaultVerbTimeline(expressionIndex: number): MutableVerbTimeline {
    return {
        verb: expressionIndex,
        loop_duration_ms: 4000,
        keyframe_count: 1,
        keyframes: [
            {
                time_ms: 0,
                override_count: 0,
                overrides: [],
            },
        ],
        sound_loop: false,
        notes: [],
    };
}

function remapIndicesAfterRemove(indices: number[], removedAt: number): number[] {
    return indices.map(i => (i > removedAt ? i - 1 : i));
}

/** Remove one emotion; reindexes expressions and verb timeline verb indices. */
export function removeEmotion(
    config: FaceConfigState,
    emotionIndex: number
): { config: FaceConfigState } | { error: string } {
    if (emotionIndex < 0 || emotionIndex >= config.emotionNames.length) {
        return { error: "invalid emotion index" };
    }
    if (config.emotionNames.length <= 3) {
        return { error: "need at least 3 emotions for triangulation" };
    }
    const slug = config.emotionNames[emotionIndex]!;
    if (slug === config.restingEmotion) {
        return { error: "cannot remove the resting emotion" };
    }

    const exprIdx = config.namedEmotionToExpressionIndex[emotionIndex]!;

    const expressions = [...config.expressions];
    const expressionIsEmotion = [...config.expressionIsEmotion];
    const baseTargets = config.baseTargets.map(r => cloneRow(r));
    const idleAnim = config.idleAnim.map(r => ({ ...r }));

    expressions.splice(exprIdx, 1);
    expressionIsEmotion.splice(exprIdx, 1);
    baseTargets.splice(exprIdx, 1);
    idleAnim.splice(exprIdx, 1);

    const emotionNames = config.emotionNames.filter((_, i) => i !== emotionIndex);
    const emotionPoints = config.emotionPoints.filter((_, i) => i !== emotionIndex);
    const emotionBreathes = config.emotionBreathes.filter((_, i) => i !== emotionIndex);
    let pickOrderIndices = config.pickOrderIndices.filter(i => i !== emotionIndex);
    pickOrderIndices = pickOrderIndices.map(i => (i > emotionIndex ? i - 1 : i));

    const namedEmotionToExpressionIndex = config.namedEmotionToExpressionIndex
        .map((e, i) => (i === emotionIndex ? -1 : e))
        .filter((_, i) => i !== emotionIndex)
        .map(e => (e > exprIdx ? e - 1 : e));

    const verbTimelines = config.verbTimelines.map(tab => ({
        ...tab,
        verb: tab.verb > exprIdx ? tab.verb - 1 : tab.verb,
    }));

    const emotionTriangulation = buildEmotionTriangulationFromPoints(emotionNames, emotionPoints);

    return {
        config: applyConfigPatch(config, {
            expressions,
            expressionIsEmotion,
            baseTargets,
            idleAnim,
            emotionNames,
            emotionPoints,
            emotionBreathes,
            pickOrderIndices,
            namedEmotionToExpressionIndex,
            verbTimelines,
            emotionTriangulation,
        }),
    };
}

/** Add emotion at default V/A; appends a new expression row. */
export function addEmotion(
    config: FaceConfigState,
    slug: string,
    v = 0,
    a = 0.5
): { config: FaceConfigState } | { error: string } {
    const err = validateSlug(slug, "emotion");
    if (err) return { error: err };
    if (config.emotionNames.some(n => n.toLowerCase() === slug.toLowerCase())) {
        return { error: `emotion "${slug}" already exists` };
    }

    const exprName = emotionSlugToExpressionName(slug);
    if (config.expressions.includes(exprName)) {
        return { error: `expression "${exprName}" already exists` };
    }

    const exprIdx = config.expressions.length;
    const expressions = [...config.expressions, exprName];
    const expressionIsEmotion = [...config.expressionIsEmotion, true];
    const baseTargets = [...config.baseTargets.map(r => cloneRow(r)), defaultEmotionRow(config)];
    const idleAnim = [...config.idleAnim.map(r => ({ ...r })), defaultVerbIdleRow(config)];

    const emotionNames = [...config.emotionNames, slug];
    const emotionPoints = [...config.emotionPoints.map(p => ({ ...p })), { v, a }];
    const emotionBreathes = [...config.emotionBreathes, true];
    const pickOrderIndices = [...config.pickOrderIndices, emotionNames.length - 1];
    const namedEmotionToExpressionIndex = [...config.namedEmotionToExpressionIndex, exprIdx];

    const emotionTriangulation = buildEmotionTriangulationFromPoints(emotionNames, emotionPoints);

    const next = applyConfigPatch(config, {
        expressions,
        expressionIsEmotion,
        baseTargets,
        idleAnim,
        emotionNames,
        emotionPoints,
        emotionBreathes,
        pickOrderIndices,
        namedEmotionToExpressionIndex,
        verbTimelines: config.verbTimelines,
        emotionTriangulation,
    });
    return { config: next };
}

/** Rename emotion slug; updates triangulation anchor label. */
export function renameEmotion(
    config: FaceConfigState,
    emotionIndex: number,
    newSlug: string
): { config: FaceConfigState } | { error: string } {
    const err = validateSlug(newSlug, "emotion");
    if (err) return { error: err };
    if (emotionIndex < 0 || emotionIndex >= config.emotionNames.length) {
        return { error: "invalid emotion index" };
    }
    const oldSlug = config.emotionNames[emotionIndex]!;
    if (
        config.emotionNames.some(
            (n, i) => i !== emotionIndex && n.toLowerCase() === newSlug.toLowerCase()
        )
    ) {
        return { error: `emotion "${newSlug}" already exists` };
    }

    const exprIdx = config.namedEmotionToExpressionIndex[emotionIndex]!;
    const newExprName = emotionSlugToExpressionName(newSlug);
    const expressions = [...config.expressions];
    expressions[exprIdx] = newExprName;

    const emotionNames = [...config.emotionNames];
    emotionNames[emotionIndex] = newSlug;

    const emotionTriangulation = buildEmotionTriangulationFromPoints(
        emotionNames,
        config.emotionPoints
    );

    return {
        config: applyConfigPatch(config, {
            expressions,
            emotionNames,
            restingEmotion: config.restingEmotion === oldSlug ? newSlug : config.restingEmotion,
            emotionTriangulation,
        }),
    };
}

export function removeVerb(
    config: FaceConfigState,
    expressionIndex: number
): { config: FaceConfigState } | { error: string } {
    const exprName = config.expressions[expressionIndex];
    if (!exprName) return { error: "invalid verb" };
    if (!exprName.startsWith("Verb")) return { error: "not a verb expression" };

    const expressions = [...config.expressions];
    const expressionIsEmotion = [...config.expressionIsEmotion];
    const baseTargets = config.baseTargets.map(r => cloneRow(r));
    const idleAnim = config.idleAnim.map(r => ({ ...r }));

    expressions.splice(expressionIndex, 1);
    expressionIsEmotion.splice(expressionIndex, 1);
    baseTargets.splice(expressionIndex, 1);
    idleAnim.splice(expressionIndex, 1);

    const namedEmotionToExpressionIndex = remapIndicesAfterRemove(
        config.namedEmotionToExpressionIndex,
        expressionIndex
    );

    const verbTimelines = config.verbTimelines
        .filter(t => t.verb !== expressionIndex)
        .map(t => ({
            ...t,
            verb: t.verb > expressionIndex ? t.verb - 1 : t.verb,
        }));

    // A trigger that played the removed verb plays nothing.
    const triggers = { ...config.triggers };
    for (const name of TRIGGER_NAMES) {
        if (triggers[name] === exprName) triggers[name] = null;
    }

    return {
        config: applyConfigPatch(config, {
            expressions,
            expressionIsEmotion,
            baseTargets,
            idleAnim,
            namedEmotionToExpressionIndex,
            verbTimelines,
            triggers,
        }),
    };
}

export function addVerb(
    config: FaceConfigState,
    slug: string
): { config: FaceConfigState } | { error: string } {
    const err = validateSlug(slug, "verb");
    if (err) return { error: err };
    if (slug === "none") return { error: '"none" is reserved' };

    const exprName = verbSlugToExpressionName(slug);
    if (config.expressions.includes(exprName)) {
        return { error: `verb "${slug}" already exists` };
    }
    if (config.emotionNames.some(n => n.toLowerCase() === slug.toLowerCase())) {
        return { error: `slug "${slug}" conflicts with an emotion name` };
    }

    const exprIdx = config.expressions.length;
    const expressions = [...config.expressions, exprName];
    const expressionIsEmotion = [...config.expressionIsEmotion, false];
    const baseTargets = [...config.baseTargets.map(r => cloneRow(r)), EMPTY_PARAM_ROW()];
    const idleAnim = [...config.idleAnim.map(r => ({ ...r })), defaultVerbIdleRow(config)];
    const verbTimelines = [...config.verbTimelines, defaultVerbTimeline(exprIdx)];

    return {
        config: applyConfigPatch(config, {
            expressions,
            expressionIsEmotion,
            baseTargets,
            idleAnim,
            verbTimelines,
        }),
    };
}

/**
 * Rename a verb. Its expression name changes ("VerbThinking" for
 * "thinking"), and with it every trigger that plays the verb.
 */
export function renameVerb(
    config: FaceConfigState,
    expressionIndex: number,
    newSlug: string
): { config: FaceConfigState } | { error: string } {
    const err = validateSlug(newSlug, "verb");
    if (err) return { error: err };
    const oldName = config.expressions[expressionIndex];
    if (!oldName || !oldName.startsWith("Verb")) return { error: "not a verb expression" };
    const newName = verbSlugToExpressionName(newSlug);
    if (newName === oldName) return { config };
    if (config.expressions.some((n, i) => i !== expressionIndex && n.toLowerCase() === newName.toLowerCase())) {
        return { error: `verb "${newSlug}" already exists` };
    }
    if (config.emotionNames.some(n => n.toLowerCase() === newSlug.toLowerCase())) {
        return { error: `"${newSlug}" is an emotion's name` };
    }
    const expressions = [...config.expressions];
    expressions[expressionIndex] = newName;
    const triggers = { ...config.triggers };
    for (const name of TRIGGER_NAMES) {
        if (triggers[name] === oldName) triggers[name] = newName;
    }
    return { config: applyConfigPatch(config, { expressions, triggers }) };
}

/** Give every verb a timeline: one without can be neither edited nor played. */
export function ensureVerbTimelines(config: FaceConfigState): FaceConfigState {
    const verbTimelines = config.verbTimelines.map(t => ({
        ...t,
        keyframes: t.keyframes.map(k => ({ ...k, overrides: k.overrides.map(o => ({ ...o })) })),
    }));
    for (let idx = 0; idx < config.expressions.length; idx++) {
        if (config.expressionIsEmotion[idx]) continue;
        if (verbTimelines.some(t => t.verb === idx)) continue;
        verbTimelines.push(defaultVerbTimeline(idx));
    }
    return { ...config, verbTimelines };
}

export function listVerbExpressionNames(config: FaceConfigState): string[] {
    return config.expressions.filter(
        (_, i) => !config.expressionIsEmotion[i] && config.expressions[i]!.startsWith("Verb")
    );
}

function applyConfigPatch(
    config: FaceConfigState,
    patch: Partial<FaceConfigState>
): FaceConfigState {
    return { ...config, ...patch };
}

/** Resolve inspector / blend anchor label to emotion index. */
export function emotionIndexFromAnchorLabel(config: FaceConfigState, anchorLabel: string): number {
    const slug = anchorLabel.charAt(0).toLowerCase() + anchorLabel.slice(1);
    return config.emotionNames.findIndex(
        n => n === slug || namedEmotionAnchorLabel(n) === anchorLabel
    );
}
