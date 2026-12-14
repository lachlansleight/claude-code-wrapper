import type { KeyframeOverride, VerbKeyframe, VerbNote, VerbTimeline } from "./FACE_CONFIG_DATA";
import { kVerbTimelines } from "./FACE_CONFIG_DATA";

/** Editor session copy — same shape as `VerbTimeline` but deep-mutable arrays. */
export type MutableKeyframeOverride = {
    field: KeyframeOverride["field"];
    targetValue: number;
    strength: number;
};

export type MutableVerbKeyframe = {
    time_ms: number;
    override_count: number;
    overrides: MutableKeyframeOverride[];
};

export type MutableVerbTimeline = {
    /** `Face::Expression` discriminant (expression table index). */
    verb: number;
    loop_duration_ms: number;
    keyframe_count: number;
    keyframes: MutableVerbKeyframe[];
    /** True: the notes repeat with the animation. False: they play once, when the verb starts. */
    sound_loop: boolean;
    notes: VerbNote[];
};

/** Copies of a timeline's notes; an older config's timeline has none. */
export function cloneVerbNotes(notes: readonly VerbNote[] | undefined): VerbNote[] {
    return (notes ?? []).map(n => ({ ...n }));
}

function cloneOverride(o: KeyframeOverride): MutableKeyframeOverride {
    return { field: o.field, targetValue: o.targetValue, strength: o.strength };
}

function cloneKeyframe(k: VerbKeyframe): MutableVerbKeyframe {
    return {
        time_ms: k.time_ms,
        override_count: k.override_count,
        overrides: k.overrides.map(cloneOverride),
    };
}

/** Deep clone of shipped `kVerbTimelines` for editor-local mutation (lost on refresh). */
export function cloneMutableVerbTimelines(): MutableVerbTimeline[] {
    return kVerbTimelines.map(tab => ({
        verb: tab.verb,
        loop_duration_ms: tab.loop_duration_ms,
        keyframe_count: tab.keyframe_count,
        keyframes: tab.keyframes.map(cloneKeyframe),
        sound_loop: tab.sound_loop,
        notes: cloneVerbNotes(tab.notes),
    }));
}
