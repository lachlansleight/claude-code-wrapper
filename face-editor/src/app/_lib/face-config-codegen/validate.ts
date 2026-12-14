import type { FaceConfigState } from "../face-engine/faceConfigState";
import {
    FieldIndex,
    SoundWave,
    TRIGGER_NAMES,
    kMaxEmotions,
    kMaxVerbs,
    kSoundMidiMax,
    kSoundMidiMin,
    kVerbSoundNotesMax,
} from "../face-engine/faceConfigTypes";
import {
    SYSTEM_VERB_EXPRESSION_NAMES,
    validateUniqueSlugs,
    expressionNameToVerbSlug,
} from "../face-engine/faceSchema";

const MAX_EMOTIONS = kMaxEmotions;
const MAX_VERBS = kMaxVerbs;
/** One expression row per emotion and per verb. */
const MAX_EXPRESSIONS = MAX_EMOTIONS + MAX_VERBS;

function isColour(c: unknown): boolean {
    return (
        Array.isArray(c) &&
        c.length === 3 &&
        c.every(v => Number.isInteger(v) && v >= 0 && v <= 255)
    );
}

export function validateFaceConfigState(config: FaceConfigState): string | null {
    if (config.expressions.length !== config.expressionIsEmotion.length) {
        return "expressions and expressionIsEmotion length mismatch";
    }
    if (config.expressions.length > MAX_EXPRESSIONS) {
        return `at most ${MAX_EXPRESSIONS} expressions`;
    }
    if (config.baseTargets.length !== config.expressions.length) {
        return "baseTargets row count must match expressions";
    }
    if (config.idleAnim.length !== config.expressions.length) {
        return "idleAnim row count must match expressions";
    }

    if (config.emotionNames.length !== config.emotionPoints.length) {
        return "emotionNames and emotionPoints length mismatch";
    }
    if (config.emotionNames.length < 3) {
        return "need at least 3 emotion points for triangulation";
    }
    if (config.emotionNames.length > MAX_EMOTIONS) {
        return `at most ${MAX_EMOTIONS} emotions`;
    }
    if (!config.emotionNames.includes("neutral")) {
        return 'emotion "neutral" is required';
    }

    const verbSlugs: string[] = [];
    for (let i = 0; i < config.expressions.length; i++) {
        if (config.expressionIsEmotion[i]) continue;
        const slug = expressionNameToVerbSlug(config.expressions[i]!);
        if (slug) verbSlugs.push(slug);
    }
    if (verbSlugs.length > MAX_VERBS) {
        return `at most ${MAX_VERBS} verbs`;
    }

    const slugErr = validateUniqueSlugs(config.emotionNames, verbSlugs);
    if (slugErr) return slugErr;

    if (config.pickOrderIndices.length !== config.emotionNames.length) {
        return "pickOrderIndices length must match emotionNames";
    }
    if (config.namedEmotionToExpressionIndex.length !== config.emotionNames.length) {
        return "namedEmotionToExpressionIndex length must match emotionNames";
    }

    const pickSet = new Set(config.pickOrderIndices);
    if (pickSet.size !== config.emotionNames.length) {
        return "pickOrderIndices must be a permutation of emotion indices";
    }
    for (let i = 0; i < config.emotionNames.length; i++) {
        if (!pickSet.has(i)) return "pickOrderIndices must include every emotion index";
    }

    for (const name of SYSTEM_VERB_EXPRESSION_NAMES) {
        if (!config.expressions.includes(name)) {
            return `missing required system verb expression "${name}"`;
        }
        const idx = config.expressions.indexOf(name);
        if (!config.verbTimelines.some(t => t.verb === idx)) {
            return `missing verb timeline for "${name}"`;
        }
    }

    for (const tab of config.verbTimelines) {
        const exprName = config.expressions[tab.verb];
        if (!exprName) return `verb timeline references invalid expression index ${tab.verb}`;
        if (config.expressionIsEmotion[tab.verb]) {
            return `verb timeline must reference a verb expression, not "${exprName}"`;
        }
        if (tab.keyframe_count !== tab.keyframes.length) {
            return `verb ${exprName}: keyframe_count !== keyframes.length`;
        }
        if (tab.keyframes.length > config.verbKeyframesMax) {
            return `verb ${exprName}: too many keyframes (max ${config.verbKeyframesMax})`;
        }
        for (const kf of tab.keyframes) {
            if (kf.override_count !== kf.overrides.length) {
                return `verb ${exprName} @${kf.time_ms}ms: override_count mismatch`;
            }
            if (kf.overrides.length > config.verbKeyframeOverridesMax) {
                return `verb ${exprName} @${kf.time_ms}ms: too many overrides`;
            }
        }
        const notes = tab.notes ?? [];
        if (notes.length > kVerbSoundNotesMax) {
            return `verb ${exprName}: too many notes (max ${kVerbSoundNotesMax})`;
        }
        for (const n of notes) {
            const where = `verb ${exprName} note @${n.start_ms}ms`;
            const ints = [
                n.start_ms,
                n.duration_ms,
                n.midi,
                n.wave,
                n.amplitude,
                n.noise,
                n.attack_ms,
                n.decay_ms,
                n.sustain,
                n.release_ms,
            ];
            if (!ints.every(v => Number.isInteger(v) && v >= 0)) {
                return `${where}: every field must be a whole number, zero or more`;
            }
            if (n.midi < kSoundMidiMin || n.midi > kSoundMidiMax) {
                return `${where}: pitch must be ${kSoundMidiMin}..${kSoundMidiMax}`;
            }
            if (SoundWave[n.wave] === undefined) return `${where}: unknown waveform`;
            if (n.duration_ms < 1 || n.start_ms + n.duration_ms > tab.loop_duration_ms) {
                return `${where}: must end within the verb's loop (${tab.loop_duration_ms} ms)`;
            }
            if (n.amplitude > 100 || n.noise > 100 || n.sustain > 100) {
                return `${where}: levels are 0..100`;
            }
            if (
                Math.max(n.attack_ms, n.decay_ms, n.release_ms) > 65535 ||
                tab.loop_duration_ms > 65535
            ) {
                return `${where}: times must fit in 65535 ms`;
            }
        }
    }

    for (let i = 0; i < config.expressions.length; i++) {
        const row = config.baseTargets[i];
        if (!row || row.length !== FieldIndex.Count) {
            return `baseTargets[${i}] must have ${FieldIndex.Count} ParamI16 cells`;
        }
    }

    if (config.emotionBreathes?.length !== config.emotionNames.length) {
        return "emotionBreathes length must match emotionNames";
    }
    if (!config.emotionNames.includes(config.restingEmotion)) {
        return `restingEmotion "${config.restingEmotion}" is not one of the emotions`;
    }
    if (!config.triggers) return "triggers is required";
    for (const name of TRIGGER_NAMES) {
        const verb = config.triggers[name];
        if (verb === null) continue;
        const idx = config.expressions.indexOf(verb);
        if (idx < 0 || config.expressionIsEmotion[idx]) {
            return `trigger "${name}" plays "${verb}", which is not one of the verbs`;
        }
        if (!config.verbTimelines.some(t => t.verb === idx)) {
            return `trigger "${name}" plays "${verb}", which has no timeline`;
        }
    }
    if (!isColour(config.colours?.background) || !isColour(config.colours?.foreground)) {
        return "colours.background and colours.foreground must be [r, g, b], each 0..255";
    }

    return null;
}
