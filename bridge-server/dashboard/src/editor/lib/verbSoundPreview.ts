import type { VerbNote } from "../../face-engine/faceConfigTypes";

/**
 * The verbs page's sound: the robot's synth running in the browser
 * (`public/verb-synth.worklet.js`), driven the way the firmware drives its
 * speaker (`robot/sultana-bot-v4/src/app/VerbSound.cpp`): notes start and stop
 * as the playhead crosses their edges, and their envelopes run from there.
 *
 * One difference from the robot: here a note sounds every time the playhead
 * passes it, whether or not the verb's sound loops. The loop option changes
 * what the robot does when its animation comes round again.
 */

/** Wave number the synth uses for a note's noise voice (`Synth::Wave::Noise`). */
const SYNTH_WAVE_NOISE = 4;
/** Tag for one-off notes, clear of any note index. */
const AUDITION_TAG = 0xffff;
/** How loud the preview is: the robot's own full-scale level. */
const PREVIEW_GAIN = 0.9;
/** A longer gap between two frames than this is a stall: skip, don't burst. */
const MAX_STEP_MS = 500;

export function midiToHz(midi: number): number {
    return 440 * Math.pow(2, (midi - 69) / 12);
}

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

/** "C4" for 60. */
export function midiName(midi: number): string {
    return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

export function isBlackKey(midi: number): boolean {
    return NOTE_NAMES[((midi % 12) + 12) % 12]!.includes("#");
}

type SynthParams = {
    wave: number;
    freqHz: number;
    level: number;
    attackMs: number;
    decayMs: number;
    sustain: number;
    releaseMs: number;
};

/** The voices a note needs: its tone, its noise, or both. */
function voicesFor(n: VerbNote): SynthParams[] {
    const shared = {
        freqHz: midiToHz(n.midi),
        attackMs: n.attack_ms,
        decayMs: n.decay_ms,
        sustain: n.sustain / 100,
        releaseMs: n.release_ms,
    };
    const out: SynthParams[] = [];
    if (n.amplitude > 0) out.push({ ...shared, wave: n.wave as number, level: n.amplitude / 100 });
    if (n.noise > 0) out.push({ ...shared, wave: SYNTH_WAVE_NOISE, level: n.noise / 100 });
    return out;
}

export interface VerbSoundSource {
    loop_duration_ms: number;
    notes: readonly VerbNote[];
}

export class VerbSoundPreview {
    private ctx: AudioContext | null = null;
    private node: AudioWorkletNode | null = null;
    private enabled = true;

    /** Where the playhead was last frame; null when not following. */
    private prevPos: number | null = null;
    private lastFrameAt = 0;
    /** Notes started and waiting for the playhead to reach their end. */
    private held = new Set<number>();

    /**
     * Load the synth, ready to sound. The output stays suspended until wake():
     * browsers only start audio from a click or key press.
     */
    prepare(): void {
        if (this.ctx || typeof window === "undefined" || !("AudioWorkletNode" in window)) return;
        const ctx = new AudioContext({ latencyHint: "interactive" });
        this.ctx = ctx;
        ctx.audioWorklet
            .addModule("/assets/verb-synth.worklet.js")
            .then(() => {
                if (this.ctx !== ctx) return;
                const node = new AudioWorkletNode(ctx, "verb-synth", {
                    numberOfInputs: 0,
                    numberOfOutputs: 1,
                    outputChannelCount: [2],
                });
                node.connect(ctx.destination);
                this.node = node;
                this.post({ type: "gain", gain: this.enabled ? PREVIEW_GAIN : 0 });
            })
            .catch(err => {
                // Closed while it was loading (dispose): not a failure.
                if (this.ctx === ctx) console.error("verb sound preview failed to start", err);
            });
    }

    /** Start the audio output. Call from a click or key press; later calls are free. */
    wake(): void {
        this.prepare();
        if (this.ctx?.state === "suspended") void this.ctx.resume();
    }

    /** Turn the preview's sound on or off (the robot is not affected). */
    setEnabled(enabled: boolean): void {
        this.enabled = enabled;
        this.post({ type: "gain", gain: enabled ? PREVIEW_GAIN : 0 });
    }

    /** Close the audio output for good. */
    dispose(): void {
        this.node?.disconnect();
        this.node = null;
        void this.ctx?.close();
        this.ctx = null;
    }

    /** Nothing is sent until the synth has loaded: a note asked for before then is not played late. */
    private post(message: Record<string, unknown>): void {
        this.node?.port.postMessage(message);
    }

    private startNote(n: VerbNote, tag: number, holdMs: number): void {
        for (const params of voicesFor(n)) this.post({ type: "noteOn", params, tag, holdMs });
    }

    /** Play one note by itself for its own length (a click on it, an edit to it). */
    audition(n: VerbNote): void {
        this.wake();
        this.post({ type: "noteOff", tag: AUDITION_TAG });
        this.startNote(n, AUDITION_TAG, Math.max(1, n.duration_ms));
    }

    /** Release everything and forget the playhead (paused, or another verb). */
    stop(): void {
        this.post({ type: "allNotesOff" });
        this.held.clear();
        this.prevPos = null;
    }

    /** Start and stop the notes whose edges lie in (from, to]. */
    private playWindow(src: VerbSoundSource, from: number, to: number): void {
        if (to <= from) return;
        src.notes.forEach((n, i) => {
            const start = n.start_ms;
            const end = start + n.duration_ms;
            const ends = end > from && end <= to;
            if (start > from && start <= to) {
                if (ends) {
                    this.startNote(n, i + 1, n.duration_ms);
                } else {
                    this.startNote(n, i + 1, 0);
                    this.held.add(i);
                }
            } else if (ends && this.held.has(i)) {
                this.post({ type: "noteOff", tag: i + 1 });
                this.held.delete(i);
            }
        });
    }

    /**
     * Follow the playhead while it plays: call every frame with where it is.
     * The first call after stop() starts from that point, including a note
     * that begins exactly there.
     */
    follow(src: VerbSoundSource, playheadMs: number): void {
        const now = performance.now();
        const stalled = this.prevPos !== null && now - this.lastFrameAt > MAX_STEP_MS;
        this.lastFrameAt = now;
        if (this.prevPos === null || stalled) {
            if (stalled) this.stop();
            this.prevPos = playheadMs - 0.001;
        } else if (playheadMs < this.prevPos) {
            // The playhead came round: finish the old pass, then start the new one.
            this.playWindow(src, this.prevPos, src.loop_duration_ms);
            if (this.held.size) {
                this.post({ type: "allNotesOff" });
                this.held.clear();
            }
            this.prevPos = -1;
        }
        this.playWindow(src, this.prevPos, playheadMs);
        this.prevPos = playheadMs;
    }
}
