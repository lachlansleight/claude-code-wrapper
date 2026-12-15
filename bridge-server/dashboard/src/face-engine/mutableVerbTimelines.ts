import type { KeyframeOverride, VerbNote } from "./engineBase";

/** Editor session copy — same shape as `VerbTimeline` but deep-mutable arrays. */
export type MutableKeyframeOverride = {
    field: KeyframeOverride["field"];
    targetValue: number;
    strength: number;
};

/**
 * A time in the verb's loop, and the fields that have a key there. A field
 * with no key here is passing through, on its way from its key before to its
 * key after (`src/presets/channels.ts`); a key of strength 0 is where the
 * verb lets go of the field.
 */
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
