import type { FaceConfigState } from "../face-engine/faceConfigState";
import { FieldIndex, P, type ParamI16 } from "../face-engine/faceConfigTypes";
import {
    LED_EMOTION_STRENGTH,
    LED_FIELD_DEFAULTS,
} from "../face-engine/ledRing";

/** Schema version this editor writes. 3 = arm fields in FaceParams; 4 = LED fields. */
export const FACE_CONFIG_SCHEMA_VERSION = 4;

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

/** Bring a config of any older schema up to `FACE_CONFIG_SCHEMA_VERSION`. */
export function migrateFaceConfig(config: FaceConfigState): FaceConfigState {
    return migrateToV4(migrateToV3(config));
}
