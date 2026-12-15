/**
 * A verb's timeline as a robot is sent it.
 *
 * In a preset each field moves between its own keys. The firmware's sampler
 * (and `verbTimeline.ts`, its port) holds a field that a keyframe leaves
 * out, so the bridge's compiler writes each field's value into the keyframes
 * between its keys before a device sees them. The engine samples the same
 * filled timeline, made by the compiler's own function, so what is drawn
 * here is what the robot plays.
 */

import { filledKeyframes } from "../../../src/presets/channels";
import type { MutableVerbTimeline } from "./mutableVerbTimelines";
import type { VerbTimelineSampleSource } from "./verbTimeline";

/**
 * A number that changes when anything the fill reads does. The editor
 * changes a timeline in place, so this is how a kept answer is known to be
 * out of date.
 */
function fingerprint(tab: MutableVerbTimeline): number {
    let h = 2166136261;
    const mix = (n: number): void => {
        h = Math.imul(h ^ (n | 0), 16777619);
    };
    mix(tab.loop_duration_ms);
    mix(tab.keyframes.length);
    for (const kf of tab.keyframes) {
        mix(kf.time_ms);
        mix(kf.overrides.length);
        for (const o of kf.overrides) {
            mix(o.field);
            mix(o.targetValue);
            mix(o.strength);
        }
    }
    return h;
}

const filled = new WeakMap<MutableVerbTimeline, { print: number; timeline: VerbTimelineSampleSource }>();

/** `tab` with every field written into the keyframes between its keys. */
export function filledTimeline(tab: MutableVerbTimeline): VerbTimelineSampleSource {
    const print = fingerprint(tab);
    const known = filled.get(tab);
    if (known && known.print === print) return known.timeline;
    const keyframes = filledKeyframes(tab);
    const timeline: VerbTimelineSampleSource = {
        loop_duration_ms: tab.loop_duration_ms,
        keyframe_count: keyframes.length,
        keyframes,
    };
    filled.set(tab, { print, timeline });
    return timeline;
}
