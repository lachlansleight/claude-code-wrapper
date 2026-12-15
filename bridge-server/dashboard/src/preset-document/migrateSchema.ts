import type { FaceConfigState } from "../face-engine/faceConfigState";
import {
    FieldIndex,
    P,
    TRIGGER_NAMES,
    type ParamI16,
    type TriggerName,
    type TriggerVerbs,
} from "../face-engine/faceConfigTypes";
import {
    LED_EMOTION_STRENGTH,
    LED_FIELD_DEFAULTS,
} from "../face-engine/ledRing";
import { explicitHolds } from "../../../src/presets/channels";

/**
 * Schema version this editor writes. 3 = arm fields in FaceParams; 4 = LED
 * fields; 5 = the spotlight brightness adds instead of multiplying; 6 = verbs
 * carry notes for the speaker; 7 = the config says which verb each firmware
 * trigger plays, its background and foreground colours, which emotions
 * breathe, and which emotion is the resting one; 8 = in a verb, each field
 * moves between its own keys.
 */
export const FACE_CONFIG_SCHEMA_VERSION = 8;

/** Legacy v2 arm table row (removed from schema v3). */
interface LegacyArmPreset {
    min_deg: number;
    max_deg: number;
    period_s: number;
    interval_s: number;
}

const FIELD_COUNT = FieldIndex.Count;

/** The LED fields and their defaults, in `FieldIndex` order. */
const LED_DEFAULT_CELLS: readonly [FieldIndex, number][] = [
    [FieldIndex.LedBrightness, LED_FIELD_DEFAULTS.led_brightness],
    [FieldIndex.LedSpotBrightness, LED_FIELD_DEFAULTS.led_spot_brightness],
    [FieldIndex.LedSpotSize, LED_FIELD_DEFAULTS.led_spot_size],
    [FieldIndex.LedSpotPos, LED_FIELD_DEFAULTS.led_spot_pos],
];

function armCellsFromPreset(p: LegacyArmPreset): ParamI16[] {
    const periodMs = Math.max(50, Math.round(p.period_s * 1000));
    const intervalMs = Math.max(0, Math.round(p.interval_s * 1000));
    return [P(p.min_deg), P(p.max_deg), P(periodMs), P(intervalMs)];
}

/** Default cell for a field a short (older-schema) row lacks. */
function defaultCell(field: number): ParamI16 {
    const led = LED_DEFAULT_CELLS.find(([f]) => f === field);
    return led ? P(led[1], LED_EMOTION_STRENGTH) : P(0, 0);
}

function padRow(cells: ParamI16[]): ParamI16[] {
    const out = cells.slice(0, FIELD_COUNT).map(c => ({ ...c }));
    for (let i = out.length; i < FIELD_COUNT; ++i) out.push(defaultCell(i));
    return out;
}

/** v2 → v3: fold `armPresets` into `baseTargets`; drop `motion` tables. */
function migrateToV3(config: FaceConfigState): FaceConfigState {
    const armPresets = (config as FaceConfigState & { armPresets?: LegacyArmPreset[] }).armPresets ?? [];
    const fromV2 = (config.schemaVersion ?? 2) < 3;
    const baseTargets = config.baseTargets.map((row, i) => {
        const cells = row.map(c => ({ value: c.value, strength: c.strength }));
        if (fromV2 && cells.length < FieldIndex.ArmMinDeg + 4) {
            const preset = armPresets[i];
            const arm = preset ? armCellsFromPreset(preset) : [P(0), P(0), P(0), P(0)];
            return padRow([...cells.slice(0, FieldIndex.ArmMinDeg), ...arm]);
        }
        return padRow(cells);
    });
    const { armPresets: _a, motion: _m, motionRuntime: _r, ...rest } = config as FaceConfigState & {
        armPresets?: unknown;
        motion?: unknown;
        motionRuntime?: unknown;
    };
    return { ...rest, schemaVersion: Math.max(3, config.schemaVersion ?? 2), baseTargets };
}

/**
 * v3 → v4: every verb gets the LED defaults on its first keyframe (a new one
 * at 0 ms if it has none there), unless a keyframe already sets that field.
 * Emotion rows got the defaults when they were padded to 32 fields.
 */
function migrateToV4(config: FaceConfigState): FaceConfigState {
    if ((config.schemaVersion ?? 2) >= 4) return config;
    const verbTimelines = config.verbTimelines.map(tab => {
        const keyframes = tab.keyframes.map(kf => ({
            ...kf,
            overrides: kf.overrides.map(o => ({ ...o })),
        }));
        let first = keyframes.find(kf => kf.time_ms === 0);
        if (!first) {
            first = { time_ms: 0, override_count: 0, overrides: [] };
            keyframes.unshift(first);
        }
        for (const [field, value] of LED_DEFAULT_CELLS) {
            if (keyframes.some(kf => kf.overrides.some(o => o.field === field))) continue;
            first.overrides.push({ field, targetValue: value, strength: 100 });
        }
        first.override_count = first.overrides.length;
        return { ...tab, keyframe_count: keyframes.length, keyframes };
    });
    return { ...config, verbTimelines, schemaVersion: 4 };
}

/**
 * v4 → v5: `led_spot_brightness` was a multiplier (1000 = no change) and is
 * now added to each channel (0 = no change), so a stored m becomes m - 1000,
 * clamped to the new -1000..1000 range. Only for configs that were v4: the
 * steps before this one already write the v5 default.
 */
function migrateToV5(config: FaceConfigState, wasV4: boolean): FaceConfigState {
    if (!wasV4) return { ...config, schemaVersion: Math.max(5, config.schemaVersion ?? 2) };
    const convert = (v: number) => Math.min(1000, Math.max(-1000, v - 1000));
    const baseTargets = config.baseTargets.map(row =>
        row.map((c, i) =>
            i === FieldIndex.LedSpotBrightness ? { ...c, value: convert(c.value) } : { ...c }
        )
    );
    const verbTimelines = config.verbTimelines.map(tab => ({
        ...tab,
        keyframes: tab.keyframes.map(kf => ({
            ...kf,
            overrides: kf.overrides.map(o =>
                o.field === FieldIndex.LedSpotBrightness
                    ? { ...o, targetValue: convert(o.targetValue) }
                    : { ...o }
            ),
        })),
    }));
    return { ...config, baseTargets, verbTimelines, schemaVersion: 5 };
}

/** v5 → v6: every verb gets an empty list of notes, played once. */
function migrateToV6(config: FaceConfigState): FaceConfigState {
    const verbTimelines = config.verbTimelines.map(tab => ({
        ...tab,
        sound_loop: tab.sound_loop ?? false,
        notes: tab.notes ?? [],
    }));
    return { ...config, verbTimelines, schemaVersion: Math.max(6, config.schemaVersion ?? 2) };
}

/** The verb each trigger played while the firmware named its verbs in code. */
const V6_TRIGGER_VERBS: Record<TriggerName, string> = {
    thinking: "VerbThinking",
    reading: "VerbReading",
    writing: "VerbWriting",
    executing: "VerbExecuting",
    straining: "VerbStraining",
    asleep: "VerbSleeping",
    waking: "VerbWaking",
    attention: "VerbAttractingAttention",
    celebrating: "VerbCelebrating",
};

/** The emotions the firmware's renderer used to name as not breathing. */
const V6_STILL_EMOTIONS = ["joyful", "gleeful"];

/**
 * v6 → v7: what the firmware used to decide by name moves into the config,
 * with the values it had there. Each field is filled only where it is
 * missing, so this is safe to run on a v7 config.
 */
function migrateToV7(config: FaceConfigState): FaceConfigState {
    const old = config as Partial<FaceConfigState>;
    const triggers = {} as TriggerVerbs;
    for (const name of TRIGGER_NAMES) {
        const given = old.triggers?.[name];
        if (given !== undefined) {
            triggers[name] = given;
            continue;
        }
        const verb = V6_TRIGGER_VERBS[name];
        triggers[name] = config.expressions.includes(verb) ? verb : null;
    }
    const emotionBreathes =
        old.emotionBreathes?.length === config.emotionNames.length
            ? [...old.emotionBreathes]
            : config.emotionNames.map(n => !V6_STILL_EMOTIONS.includes(n));
    const restingEmotion =
        old.restingEmotion && config.emotionNames.includes(old.restingEmotion)
            ? old.restingEmotion
            : config.emotionNames.includes("neutral")
              ? "neutral"
              : (config.emotionNames[0] ?? "neutral");
    const colours = {
        background: [...(old.colours?.background ?? [0, 0, 0])],
        foreground: [...(old.colours?.foreground ?? [255, 255, 255])],
    } as FaceConfigState["colours"];
    return {
        ...config,
        triggers,
        emotionBreathes,
        restingEmotion,
        colours,
        schemaVersion: Math.max(7, config.schemaVersion ?? 2),
    };
}

/**
 * v7 → v8: a field now moves in a straight line between its own keys. Until
 * now one that a keyframe left out stayed put until the keyframe before its
 * next key (as the firmware plays keyframes), so each verb gets the keys
 * that say so, and plays as it did. Only for a config from before v8: on a
 * v8 config those keys would undo what its gaps mean.
 */
function migrateToV8(config: FaceConfigState): FaceConfigState {
    if ((config.schemaVersion ?? 2) >= 8) return config;
    const verbTimelines = config.verbTimelines.map(tab => {
        const keyframes = explicitHolds(tab);
        return { ...tab, keyframe_count: keyframes.length, keyframes };
    });
    return { ...config, verbTimelines, schemaVersion: 8 };
}

/** Bring a config of any older schema up to `FACE_CONFIG_SCHEMA_VERSION`. */
export function migrateFaceConfig(config: FaceConfigState): FaceConfigState {
    const wasV4 = config.schemaVersion === 4;
    return migrateToV8(
        migrateToV7(migrateToV6(migrateToV5(migrateToV4(migrateToV3(config)), wasV4)))
    );
}
