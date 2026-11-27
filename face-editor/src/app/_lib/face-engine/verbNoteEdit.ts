import {
    SoundWave,
    kSoundMidiMax,
    kSoundMidiMin,
    kSoundVoiceCount,
    kVerbSoundNotesMax,
    type VerbNote,
} from "./faceConfigTypes";
import type { MutableVerbTimeline } from "./mutableVerbTimelines";
import { VERB_PLAYHEAD_QUANT_MS } from "./verbTimelineEdit";

/**
 * Editing a verb's notes (the piano roll). Like `verbTimelineEdit`, these
 * change the timeline in place; the caller bumps its revision afterwards.
 * A note starts on a frame (60 ms) and lasts a whole number of frames, and
 * lies wholly inside the verb's loop.
 */

const Q = VERB_PLAYHEAD_QUANT_MS;

/** Shortest attack, decay or release the synth plays (`Synth::kMinRampMs`). */
export const SOUND_MIN_RAMP_MS = 3;
/** Longest attack, decay or release the inspector offers. */
export const SOUND_ENVELOPE_MAX_MS = 2000;
/** Length of a newly drawn note until one has been resized. */
export const DEFAULT_NOTE_DURATION_MS = 4 * Q;

/** What a click on the piano roll makes: a triangle at half level, held flat, with a short release. */
export const NOTE_DEFAULTS = {
    wave: SoundWave.Triangle,
    amplitude: 50,
    noise: 0,
    attack_ms: 0,
    decay_ms: 0,
    sustain: 100,
    release_ms: 100,
} as const;

/** The last frame boundary a note may end on. */
export function noteGridEndMs(tab: MutableVerbTimeline): number {
    return Math.floor(tab.loop_duration_ms / Q) * Q;
}

function clampMidi(midi: number): number {
    return Math.max(kSoundMidiMin, Math.min(kSoundMidiMax, Math.round(midi)));
}

function snap(ms: number): number {
    return Math.round(ms / Q) * Q;
}

/** Voices a note takes while it sounds: its tone, its noise, or both. */
export function noteVoiceCount(n: VerbNote): number {
    return (n.amplitude > 0 ? 1 : 0) + (n.noise > 0 ? 1 : 0);
}

export type CreateNoteResult = { ok: true; index: number } | { ok: false; reason: string };

/** Add a note starting on the frame at or before `startMs`. */
export function createNote(
    tab: MutableVerbTimeline,
    startMs: number,
    midi: number,
    durationMs: number
): CreateNoteResult {
    if (tab.notes.length >= kVerbSoundNotesMax) {
        return { ok: false, reason: `A verb holds at most ${kVerbSoundNotesMax} notes.` };
    }
    const gridEnd = noteGridEndMs(tab);
    const start = Math.max(0, Math.floor(startMs / Q) * Q);
    if (start + Q > gridEnd) return { ok: false, reason: "That is past the end of the loop." };
    const duration = Math.max(Q, Math.min(snap(durationMs), gridEnd - start));
    tab.notes.push({
        start_ms: start,
        duration_ms: duration,
        midi: clampMidi(midi),
        ...NOTE_DEFAULTS,
    });
    return { ok: true, index: tab.notes.length - 1 };
}

/** Move a note in time, keeping its length. Returns the start it ended up with. */
export function moveNote(tab: MutableVerbTimeline, index: number, startMs: number): number {
    const n = tab.notes[index];
    if (!n) return 0;
    const maxStart = Math.max(0, noteGridEndMs(tab) - n.duration_ms);
    n.start_ms = Math.max(0, Math.min(maxStart, snap(startMs)));
    return n.start_ms;
}

/** Change a note's length by moving its end. Returns the length it ended up with. */
export function resizeNote(tab: MutableVerbTimeline, index: number, durationMs: number): number {
    const n = tab.notes[index];
    if (!n) return 0;
    const maxDuration = Math.max(Q, noteGridEndMs(tab) - n.start_ms);
    n.duration_ms = Math.max(Q, Math.min(maxDuration, snap(durationMs)));
    return n.duration_ms;
}

export function setNotePitch(tab: MutableVerbTimeline, index: number, midi: number): void {
    const n = tab.notes[index];
    if (n) n.midi = clampMidi(midi);
}

export function deleteNote(tab: MutableVerbTimeline, index: number): void {
    if (index >= 0 && index < tab.notes.length) tab.notes.splice(index, 1);
}

/** Attack, decay and release as the synth plays them: never shorter than its ramp. */
function ramps(n: VerbNote): { a: number; d: number; r: number } {
    return {
        a: Math.max(SOUND_MIN_RAMP_MS, n.attack_ms),
        d: Math.max(SOUND_MIN_RAMP_MS, n.decay_ms),
        r: Math.max(SOUND_MIN_RAMP_MS, n.release_ms),
    };
}

/**
 * The note's level over time, as `[ms from its start, level 0..1]` corners:
 * up over the attack, down to the sustain level over the decay, held to the
 * end of the note, then down over the release. A note shorter than its attack
 * and decay releases from wherever it had got to.
 */
export function envelopePoints(n: VerbNote): [number, number][] {
    const { a, d, r } = ramps(n);
    const s = n.sustain / 100;
    const dur = n.duration_ms;
    const pts: [number, number][] = [[0, 0]];
    if (dur <= a) {
        pts.push([dur, dur / a], [dur + r, 0]);
        return pts;
    }
    pts.push([a, 1]);
    if (dur <= a + d) {
        pts.push([dur, 1 - ((1 - s) * (dur - a)) / d], [dur + r, 0]);
        return pts;
    }
    pts.push([a + d, s]);
    if (s <= 0) return pts;
    pts.push([dur, s], [dur + r, 0]);
    return pts;
}

/** When the note's voices fall silent, in ms from its start. */
export function noteSoundingMs(n: VerbNote): number {
    const pts = envelopePoints(n);
    return pts[pts.length - 1]![0];
}

/**
 * Stretches of the loop where more voices are asked for than the synth has
 * (release tails count: a voice is busy until it is silent). There the robot
 * cuts the oldest or quietest voice short. With a looping sound, a tail that
 * runs past the end of the loop carries on over its start.
 */
export function voiceOverloads(tab: MutableVerbTimeline): { fromMs: number; toMs: number }[] {
    const L = tab.loop_duration_ms;
    if (L <= 0) return [];
    const edges: [number, number][] = [];
    const add = (from: number, to: number, voices: number) => {
        if (to <= from) return;
        edges.push([from, voices], [to, -voices]);
    };
    for (const n of tab.notes) {
        const voices = noteVoiceCount(n);
        if (voices === 0) continue;
        const from = n.start_ms;
        const to = from + noteSoundingMs(n);
        add(from, Math.min(to, L), voices);
        if (tab.sound_loop && to > L) add(0, Math.min(to - L, L), voices);
    }
    edges.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    const out: { fromMs: number; toMs: number }[] = [];
    let count = 0;
    let since: number | null = null;
    for (const [t, delta] of edges) {
        count += delta;
        if (count > kSoundVoiceCount && since === null) since = t;
        if (count <= kSoundVoiceCount && since !== null) {
            if (t > since) out.push({ fromMs: since, toMs: t });
            since = null;
        }
    }
    return out;
}
