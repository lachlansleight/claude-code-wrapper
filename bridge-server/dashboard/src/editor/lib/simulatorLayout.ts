import type { ParamField } from "../../face-engine/faceParams";
import { PARAM_UI_SECTIONS, paramFieldLabel } from "../../face-engine/faceParams";
import { LED_FIELD_SCALE } from "../../face-engine/ledRing";

/** min, max and step are in displayed units: the stored value divided by `scale` (default 1). */
export type SliderRowDef = [
    field: string,
    label: string,
    min: number,
    max: number,
    step: number,
    reversed?: boolean,
    scale?: number,
];

/** Stored value → the number a slider shows. */
export function sliderDisplayValue(row: SliderRowDef, stored: number): number {
    const scale = row[6] ?? 1;
    return scale === 1 ? stored : stored / scale;
}

/** Number a slider shows → stored (integer) value. */
export function sliderStoredValue(row: SliderRowDef, shown: number): number {
    const scale = row[6] ?? 1;
    return scale === 1 ? shown : Math.round(shown * scale);
}

export interface SliderSectionDef {
    section: string;
    groups: SliderRowDef[][];
}

/** Slider min / max / step (and optional RTL range) — labels come from `paramFieldLabel`. */
const PARAM_SLIDER_RANGE: Record<
    ParamField,
    readonly [min: number, max: number, step: number, reversed?: boolean]
> = {
    eye_dy: [-30, 30, 1],
    mouth_dy: [-30, 30, 1],
    face_y: [-30, 30, 1],
    face_rot: [-90, 90, 1],
    eye_rx: [0, 35, 1],
    pupil_r: [0, 50, 1],
    eye_open_amt: [0, 50, 1],
    eye_arc_amt: [-200, 200, 1],
    pupil_dx: [-50, 50, 1],
    pupil_dy: [-50, 50, 1],
    eye_wave_amp: [0, 20, 1],
    eye_wave_freq: [0, 100, 1],
    eye_wave_speed: [0, 1000, 10],
    eye_thick: [0, 10, 1],
    mouth_rx: [0, 100, 1],
    mouth_open_amt: [0, 50, 1],
    mouth_arc_amt: [-200, 200, 1],
    mouth_wave_amp: [0, 20, 1],
    mouth_wave_freq: [0, 100, 1],
    mouth_wave_speed: [0, 1000, 10],
    mouth_thick: [0, 10, 1],
    ring_r: [0, 255, 1],
    ring_g: [0, 255, 1],
    ring_b: [0, 255, 1],
    arm_min_deg: [-45, 45, 1],
    arm_max_deg: [-45, 45, 1],
    arm_period_ms: [50, 30000, 50],
    arm_interval_ms: [0, 30000, 50],
    led_brightness: [0, 1, 0.01],
    led_spot_brightness: [-1, 1, 0.01],
    led_spot_size: [0, 1, 0.005],
    led_spot_pos: [-4, 4, 0.005],
};

/** Stored units per displayed unit, for fields stored as fixed point. */
const PARAM_DISPLAY_SCALE: Partial<Record<ParamField, number>> = {
    led_brightness: LED_FIELD_SCALE,
    led_spot_brightness: LED_FIELD_SCALE,
    led_spot_size: LED_FIELD_SCALE,
    led_spot_pos: LED_FIELD_SCALE,
};

function sliderRowForField(f: ParamField): SliderRowDef {
    const spec = PARAM_SLIDER_RANGE[f]!;
    const [min, max, step, reversed] = spec;
    const scale = PARAM_DISPLAY_SCALE[f];
    if (scale !== undefined) {
        return [f, paramFieldLabel(f), min, max, step, reversed ?? false, scale];
    }
    if (reversed !== undefined) {
        return [f, paramFieldLabel(f), min, max, step, reversed];
    }
    return [f, paramFieldLabel(f), min, max, step];
}

/** Every face field: verb keyframes and the static preview. */
export const PARAM_LAYOUT: SliderSectionDef[] = PARAM_UI_SECTIONS.map(sec => ({
    section: sec.section,
    groups: sec.groups.map(grp => grp.map(f => sliderRowForField(f))),
}));

/** The fields an emotion sets: everything but the verb-only sections. */
export const PARAM_LAYOUT_EMOTION: SliderSectionDef[] = PARAM_LAYOUT.filter(
    (_, i) => !PARAM_UI_SECTIONS[i]!.verbOnly
);

export const MOD_LAYOUT: SliderRowDef[][] = [
    [
        ["blinkAmt", "Blink", 0, 1, 0.01],
        ["gdx", "Gaze X", -50, 50, 1],
        ["gdy", "Gaze Y", -50, 50, 1],
    ],
];

export const EMOTION_COLOR: Record<string, string> = {
    Neutral: "#8b93a7",
    Happy: "#58d68d",
    Excited: "#6ea8ff",
    Joyful: "#ffd166",
    Sad: "#ff7b7b",
    Sleepy: "#5a6a8c",
    Distressed: "#e8944a",
    Blissed: "#c9a0ff",
    Depressed: "#6b7588",
    Shocked: "#5cd4f0",
    Disappointed: "#a0826e",
    Cheeky: "#f2b5c6",
    Gleeful: "#b8f25c",
    Frustrated: "#d26a37",
};

/** @deprecated Use `robotVerbStartSlug()` — all Verb* expressions map to bridge slugs. */
export const VERB_MAP: Record<string, string> = {
    VerbThinking: "thinking",
    VerbReading: "reading",
    VerbWriting: "writing",
    VerbExecuting: "executing",
    VerbStraining: "straining",
    VerbSleeping: "sleeping",
    VerbWaking: "waking",
    VerbAttractingAttention: "attracting_attention",
};

export function buildParamRanges(): Record<
    string,
    { label: string; min: number; max: number; step: number }
> {
    const PARAM_RANGES: Record<string, { label: string; min: number; max: number; step: number }> =
        {};
    for (const sec of PARAM_LAYOUT) {
        for (const grp of sec.groups) {
            for (const [field, label, min, max, step] of grp) {
                PARAM_RANGES[field] = { label, min, max, step };
            }
        }
    }
    return PARAM_RANGES;
}

export function buildModRanges(): Record<
    string,
    { label: string; min: number; max: number; step: number }
> {
    const MOD_RANGES: Record<string, { label: string; min: number; max: number; step: number }> =
        {};
    for (const grp of MOD_LAYOUT) {
        for (const [field, label, min, max, step] of grp) {
            MOD_RANGES[field] = { label, min, max, step };
        }
    }
    return MOD_RANGES;
}

export function isEmotionExprName(name: string): boolean {
    return !name.startsWith("Verb");
}
