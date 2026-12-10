"use client";

import { useMemo } from "react";
import {
    SoundWave,
    kSoundMidiMax,
    kSoundMidiMin,
    type VerbNote,
} from "../../_lib/face-engine/faceConfigTypes";
import type { MutableVerbTimeline } from "../../_lib/face-engine/mutableVerbTimelines";
import {
    SOUND_ENVELOPE_MAX_MS,
    deleteNote,
    envelopePoints,
    noteVoiceCount,
    setNotePitch,
} from "../../_lib/face-engine/verbNoteEdit";
import { midiName } from "../../_lib/face-editor/verbSoundPreview";
import Panel from "./atoms/Panel";
import { WAVE_COLOURS } from "./PianoRoll";

const GRAPH_W = 300;
const GRAPH_H = 96;
const GRAPH_PAD = 6;

/** One cycle of each waveform, drawn in a 40x20 box. */
const WAVE_PATHS: Record<SoundWave, string> = {
    [SoundWave.Sine]: "M2 10 C 8 -4, 14 -4, 20 10 S 32 24, 38 10",
    [SoundWave.Triangle]: "M2 10 L11 2 L29 18 L38 10",
    [SoundWave.Square]: "M2 17 L2 3 L20 3 L20 17 L38 17 L38 3",
    [SoundWave.Saw]: "M2 17 L20 3 L20 17 L38 3 L38 17",
};

const WAVES: { wave: SoundWave; label: string }[] = [
    { wave: SoundWave.Sine, label: "Sine" },
    { wave: SoundWave.Triangle, label: "Triangle" },
    { wave: SoundWave.Square, label: "Square" },
    { wave: SoundWave.Saw, label: "Saw" },
];

/** The note's level over its life: attack, decay, sustain to the note's end, release. */
function EnvelopeGraph({ note }: { note: VerbNote }) {
    const { path, offX, totalMs } = useMemo(() => {
        const pts = envelopePoints(note);
        const total = Math.max(pts[pts.length - 1]![0], note.duration_ms, 1);
        const x = (ms: number) => GRAPH_PAD + (ms / total) * (GRAPH_W - 2 * GRAPH_PAD);
        const y = (level: number) => GRAPH_H - GRAPH_PAD - level * (GRAPH_H - 2 * GRAPH_PAD);
        return {
            path: pts
                .map(
                    ([ms, level], i) =>
                        `${i === 0 ? "M" : "L"}${x(ms).toFixed(1)} ${y(level).toFixed(1)}`
                )
                .join(" "),
            offX: x(note.duration_ms),
            totalMs: total,
        };
        // The note is edited in place, so its fields are the dependencies.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [note, note.duration_ms, note.attack_ms, note.decay_ms, note.sustain, note.release_ms]);

    return (
        <figure className="m-0">
            <svg
                viewBox={`0 0 ${GRAPH_W} ${GRAPH_H}`}
                className="block w-full rounded border border-face-border bg-face-canvas"
                role="img"
                aria-label="The note's level over time"
            >
                <line
                    x1={GRAPH_PAD}
                    x2={GRAPH_W - GRAPH_PAD}
                    y1={GRAPH_H - GRAPH_PAD}
                    y2={GRAPH_H - GRAPH_PAD}
                    stroke="#2a3140"
                />
                {/* Where the note ends on the timeline and its release begins. */}
                <line
                    x1={offX}
                    x2={offX}
                    y1={GRAPH_PAD}
                    y2={GRAPH_H - GRAPH_PAD}
                    stroke="#8b93a7"
                    strokeDasharray="3 3"
                />
                <path
                    d={`${path} L${GRAPH_PAD} ${GRAPH_H - GRAPH_PAD} Z`}
                    fill="#6ea8ff22"
                    stroke="none"
                />
                <path
                    d={path}
                    fill="none"
                    stroke="#6ea8ff"
                    strokeWidth={2}
                    strokeLinejoin="round"
                />
            </svg>
            <figcaption className="mt-1 flex justify-between font-mono text-[0.72em] text-face-muted">
                <span>0</span>
                <span>note ends at {note.duration_ms} ms</span>
                <span>{Math.round(totalMs)} ms</span>
            </figcaption>
        </figure>
    );
}

function SliderRow({
    label,
    title,
    value,
    min,
    max,
    step,
    shown,
    onChange,
    onDone,
}: {
    label: string;
    title: string;
    value: number;
    min: number;
    max: number;
    step: number;
    /** The value as text, with its unit. */
    shown: string;
    onChange: (v: number) => void;
    /** The slider was let go: a good moment to play the note. */
    onDone: () => void;
}) {
    return (
        <label
            className="my-1 grid grid-cols-[5.5rem_1fr_4rem] items-center gap-2 text-[0.8em]"
            title={title}
        >
            <span className="font-mono text-face-muted">{label}</span>
            <input
                type="range"
                className="w-full border-0 bg-transparent p-0"
                min={min}
                max={max}
                step={step}
                value={value}
                onChange={e => onChange(Number(e.target.value))}
                onPointerUp={onDone}
                onKeyUp={onDone}
            />
            <span className="text-right font-mono tabular-nums text-face-text">{shown}</span>
        </label>
    );
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
const fraction = (pct: number) => (pct / 100).toFixed(2);

/**
 * The verbs page's right-hand column in audio mode: the selected note's
 * envelope, waveform, level and noise.
 */
export function NoteInspector({
    verbName,
    tab,
    selectedNote,
    onNotesMutated,
    onSelectNote,
    onAudition,
}: {
    verbName: string;
    tab: MutableVerbTimeline | undefined;
    /** Bumps when `tab` is changed in place, so this redraws. */
    timelineRev: number;
    selectedNote: number | null;
    onNotesMutated: () => void;
    onSelectNote: (index: number | null) => void;
    onAudition: (note: VerbNote) => void;
}) {
    const note = tab && selectedNote !== null ? tab.notes[selectedNote] : undefined;

    const set = (patch: Partial<VerbNote>) => {
        if (!note) return;
        Object.assign(note, patch);
        onNotesMutated();
    };
    const hear = () => {
        if (note) onAudition(note);
    };

    return (
        <>
            <h3 className="mt-4 mb-1.5 text-[24px] font-semibold uppercase tracking-wide text-center font-mono text-face-bg bg-face-panel-2 text-face-text">
                {verbName} · sound
            </h3>
            {!tab || !note || selectedNote === null ? (
                <p className="mb-1.5 text-[0.78em] text-face-muted">
                    Select a note in the piano roll to shape it, or click an empty cell to add one.
                </p>
            ) : (
                <Panel>
                    <EnvelopeGraph note={note} />

                    <div className="mt-3">
                        <SliderRow
                            label="Attack"
                            title="Time to rise to full level"
                            value={note.attack_ms}
                            min={0}
                            max={SOUND_ENVELOPE_MAX_MS}
                            step={10}
                            shown={seconds(note.attack_ms)}
                            onChange={v => set({ attack_ms: v })}
                            onDone={hear}
                        />
                        <SliderRow
                            label="Decay"
                            title="Time to fall from full level to the sustain level"
                            value={note.decay_ms}
                            min={0}
                            max={SOUND_ENVELOPE_MAX_MS}
                            step={10}
                            shown={seconds(note.decay_ms)}
                            onChange={v => set({ decay_ms: v })}
                            onDone={hear}
                        />
                        <SliderRow
                            label="Sustain"
                            title="Level held until the note ends, as a fraction of full level"
                            value={note.sustain}
                            min={0}
                            max={100}
                            step={1}
                            shown={fraction(note.sustain)}
                            onChange={v => set({ sustain: v })}
                            onDone={hear}
                        />
                        <SliderRow
                            label="Release"
                            title="Time to fade out after the note ends"
                            value={note.release_ms}
                            min={0}
                            max={SOUND_ENVELOPE_MAX_MS}
                            step={10}
                            shown={seconds(note.release_ms)}
                            onChange={v => set({ release_ms: v })}
                            onDone={hear}
                        />
                    </div>

                    <div className="mt-3 border-t border-face-border pt-3">
                        <div className="mb-1 font-mono text-[0.8em] text-face-muted">Waveform</div>
                        <div
                            className="grid grid-cols-4 gap-1.5"
                            role="group"
                            aria-label="Waveform"
                        >
                            {WAVES.map(({ wave, label }) => {
                                const on = note.wave === wave;
                                return (
                                    <button
                                        key={wave}
                                        type="button"
                                        aria-pressed={on}
                                        title={label}
                                        className={
                                            on
                                                ? "rounded border border-face-accent bg-face-panel-2 px-1 py-1.5 text-[0.7em] text-face-text"
                                                : "rounded border border-face-border bg-face-panel px-1 py-1.5 text-[0.7em] text-face-muted hover:bg-face-panel-2"
                                        }
                                        onClick={() => {
                                            set({ wave });
                                            hear();
                                        }}
                                    >
                                        <svg
                                            viewBox="0 0 40 20"
                                            className="mx-auto block h-5 w-10"
                                            aria-hidden
                                        >
                                            <path
                                                d={WAVE_PATHS[wave]}
                                                fill="none"
                                                stroke={on ? WAVE_COLOURS[wave] : "currentColor"}
                                                strokeWidth={2}
                                                strokeLinejoin="round"
                                                strokeLinecap="round"
                                            />
                                        </svg>
                                        {label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    <div className="mt-3 border-t border-face-border pt-3">
                        <SliderRow
                            label="Amplitude"
                            title="Level of the tone. At zero the note is noise alone."
                            value={note.amplitude}
                            min={0}
                            max={100}
                            step={1}
                            shown={fraction(note.amplitude)}
                            onChange={v => set({ amplitude: v })}
                            onDone={hear}
                        />
                        <SliderRow
                            label="Noise"
                            title="Level of pitched noise added to the note. Above zero it takes a second voice."
                            value={note.noise}
                            min={0}
                            max={100}
                            step={1}
                            shown={fraction(note.noise)}
                            onChange={v => set({ noise: v })}
                            onDone={hear}
                        />
                        <p className="mt-1 text-[0.75em] text-face-muted">
                            {noteVoiceCount(note) === 0
                                ? "Silent: both levels are zero."
                                : noteVoiceCount(note) === 2
                                  ? "Uses 2 of the 4 voices (tone and noise)."
                                  : note.amplitude > 0
                                    ? "Uses 1 of the 4 voices."
                                    : "Uses 1 of the 4 voices (noise alone)."}
                        </p>
                    </div>

                    <div className="mt-3 flex items-center gap-2 border-t border-face-border pt-3 text-[0.8em]">
                        <span className="font-mono text-face-muted">Pitch</span>
                        <button
                            type="button"
                            className="rounded border border-face-border bg-face-panel px-2 py-0.5 text-face-text hover:bg-face-panel-2 disabled:opacity-40"
                            aria-label="Down a semitone"
                            disabled={note.midi <= kSoundMidiMin}
                            onClick={() => {
                                setNotePitch(tab, selectedNote, note.midi - 1);
                                onNotesMutated();
                                hear();
                            }}
                        >
                            −
                        </button>
                        <span className="w-10 text-center font-mono text-face-text">
                            {midiName(note.midi)}
                        </span>
                        <button
                            type="button"
                            className="rounded border border-face-border bg-face-panel px-2 py-0.5 text-face-text hover:bg-face-panel-2 disabled:opacity-40"
                            aria-label="Up a semitone"
                            disabled={note.midi >= kSoundMidiMax}
                            onClick={() => {
                                setNotePitch(tab, selectedNote, note.midi + 1);
                                onNotesMutated();
                                hear();
                            }}
                        >
                            +
                        </button>
                        <span className="ml-auto font-mono text-face-muted">
                            {note.start_ms} ms · {note.duration_ms} ms long
                        </span>
                    </div>

                    <div className="mt-3 flex gap-2 border-t border-face-border pt-3">
                        <button
                            type="button"
                            className="rounded border border-face-border bg-face-panel px-2 py-1 text-xs text-face-text hover:bg-face-panel-2"
                            onClick={hear}
                        >
                            Play note
                        </button>
                        <button
                            type="button"
                            className="ml-auto rounded border border-face-border bg-face-panel px-2 py-1 text-xs text-face-text hover:border-red-500/60 hover:bg-red-950/40 hover:text-red-300"
                            onClick={() => {
                                deleteNote(tab, selectedNote);
                                onSelectNote(null);
                                onNotesMutated();
                            }}
                        >
                            Delete note
                        </button>
                    </div>
                </Panel>
            )}
        </>
    );
}
