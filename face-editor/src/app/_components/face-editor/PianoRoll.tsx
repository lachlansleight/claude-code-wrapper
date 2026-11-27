"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    SoundWave,
    kSoundMidiMax,
    kSoundMidiMin,
    kSoundVoiceCount,
    kVerbSoundNotesMax,
    type VerbNote,
} from "../../_lib/face-engine/faceConfigTypes";
import type { MutableVerbTimeline } from "../../_lib/face-engine/mutableVerbTimelines";
import {
    DEFAULT_NOTE_DURATION_MS,
    createNote,
    deleteNote,
    moveNote,
    noteVoiceCount,
    resizeNote,
    setNotePitch,
    voiceOverloads,
} from "../../_lib/face-engine/verbNoteEdit";
import { VERB_PLAYHEAD_QUANT_MS } from "../../_lib/face-engine/verbTimelineEdit";
import { isBlackKey, midiName } from "../../_lib/face-editor/verbSoundPreview";
import { RULER_H, RulerTicks } from "./TimelineRuler";

const ROW_H = 10;
const ROWS = kSoundMidiMax - kSoundMidiMin + 1;
/** Width of the strip at a note's right end that resizes it, in px. */
const EDGE_PX = 6;
const Q = VERB_PLAYHEAD_QUANT_MS;

/** One colour per waveform; a note that is noise alone gets its own. */
export const WAVE_COLOURS: Record<SoundWave, string> = {
    [SoundWave.Sine]: "#6ea8ff",
    [SoundWave.Triangle]: "#58d68d",
    [SoundWave.Square]: "#f5b041",
    [SoundWave.Saw]: "#ff7b7b",
};
const NOISE_COLOUR = "#b9a6ff";

type Drag = {
    kind: "move" | "resize" | "create";
    index: number;
    /** Where the pointer went down, in ms along the timeline. */
    downMs: number;
    startMs: number;
    durationMs: number;
    changed: boolean;
};

/**
 * A verb's notes as a piano roll: time across (the same scale as the
 * keyframe tracks), pitch up, four octaves from C2 to C6. Click an empty cell
 * for a new note, drag a note to move it in time, drag its right edge to
 * change its length. With a note selected, Delete removes it and the arrow
 * keys nudge it (left/right a frame, up/down a semitone).
 */
export function PianoRoll({
    tab,
    timelineRev,
    displayMs,
    playheadMs,
    selectedNote,
    onSelectNote,
    onNotesMutated,
    onAudition,
    onScrubMs,
}: {
    tab: MutableVerbTimeline;
    timelineRev: number;
    displayMs: number;
    playheadMs: number;
    selectedNote: number | null;
    onSelectNote: (index: number | null) => void;
    /** After `tab.notes` was changed in place. */
    onNotesMutated: () => void;
    /** Let the note be heard (it was clicked, made or changed). */
    onAudition: (note: VerbNote) => void;
    /** Move the playhead (a click or drag on the ruler). */
    onScrubMs: (ms: number) => void;
}) {
    const gridRef = useRef<HTMLDivElement>(null);
    const rulerRef = useRef<HTMLDivElement>(null);
    const dragRef = useRef<Drag | null>(null);
    const lastDurationRef = useRef<number>(DEFAULT_NOTE_DURATION_MS);
    const [message, setMessage] = useState<string | null>(null);

    const loopMs = tab.loop_duration_ms;

    const overloads = useMemo(
        () => voiceOverloads(tab),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- timelineRev bumps on in-place mutation
        [tab, timelineRev]
    );

    const msAt = useCallback(
        (el: HTMLElement | null, clientX: number): number => {
            if (!el) return 0;
            const rect = el.getBoundingClientRect();
            if (rect.width <= 0) return 0;
            return ((clientX - rect.left) / rect.width) * displayMs;
        },
        [displayMs]
    );

    const midiAt = useCallback((clientY: number): number => {
        const el = gridRef.current;
        if (!el) return kSoundMidiMin;
        const row = Math.floor((clientY - el.getBoundingClientRect().top) / ROW_H);
        return kSoundMidiMax - Math.max(0, Math.min(ROWS - 1, row));
    }, []);

    const onGridPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.button !== 0) return;
        const grid = gridRef.current;
        if (!grid) return;
        const downMs = msAt(grid, e.clientX);
        const target = (e.target as HTMLElement).closest<HTMLElement>("[data-note]");
        setMessage(null);

        if (target) {
            const index = Number(target.dataset.note);
            const n = tab.notes[index];
            if (!n) return;
            const fromRight = target.getBoundingClientRect().right - e.clientX;
            const edge = Math.min(EDGE_PX, target.getBoundingClientRect().width / 3);
            dragRef.current = {
                kind: fromRight <= edge ? "resize" : "move",
                index,
                downMs,
                startMs: n.start_ms,
                durationMs: n.duration_ms,
                changed: false,
            };
            onSelectNote(index);
            onAudition(n);
        } else {
            const made = createNote(tab, downMs, midiAt(e.clientY), lastDurationRef.current);
            if (!made.ok) {
                setMessage(made.reason);
                return;
            }
            const n = tab.notes[made.index]!;
            dragRef.current = {
                kind: "create",
                index: made.index,
                downMs,
                startMs: n.start_ms,
                durationMs: n.duration_ms,
                changed: false,
            };
            onSelectNote(made.index);
            onNotesMutated();
            onAudition(n);
        }
        grid.setPointerCapture(e.pointerId);
        e.preventDefault();
    };

    const onGridPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag || e.buttons !== 1) return;
        const n = tab.notes[drag.index];
        if (!n) return;
        const ms = msAt(gridRef.current, e.clientX);
        const before = `${n.start_ms}/${n.duration_ms}`;
        if (drag.kind === "move") {
            moveNote(tab, drag.index, drag.startMs + (ms - drag.downMs));
        } else if (drag.kind === "resize") {
            resizeNote(tab, drag.index, drag.durationMs + (ms - drag.downMs));
        } else {
            // A new note: dragging past its end stretches it; it never starts shorter.
            resizeNote(
                tab,
                drag.index,
                Math.max(drag.durationMs, Math.ceil((ms - drag.startMs) / Q) * Q)
            );
        }
        if (before !== `${n.start_ms}/${n.duration_ms}`) {
            drag.changed = true;
            onNotesMutated();
        }
    };

    const onGridPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        dragRef.current = null;
        try {
            gridRef.current?.releasePointerCapture(e.pointerId);
        } catch {
            /* no capture */
        }
        if (!drag) return;
        const n = tab.notes[drag.index];
        if (!n) return;
        if (drag.kind !== "move") lastDurationRef.current = n.duration_ms;
        if (drag.changed && drag.kind !== "move") onAudition(n);
    };

    const scrub = (e: React.PointerEvent<HTMLDivElement>) => {
        onScrubMs(Math.max(0, Math.min(displayMs, msAt(rulerRef.current, e.clientX))));
    };

    /** Keys act on the selected note, unless something that takes typing has the focus. */
    useEffect(() => {
        if (selectedNote === null) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.metaKey || e.ctrlKey || e.altKey) return;
            const el = e.target as HTMLElement | null;
            const tag = el?.tagName ?? "";
            const isRange = tag === "INPUT" && (el as HTMLInputElement).type === "range";
            if (
                (tag === "INPUT" && !isRange) ||
                tag === "TEXTAREA" ||
                tag === "SELECT" ||
                el?.isContentEditable
            ) {
                return;
            }
            const n = tab.notes[selectedNote];
            if (!n) return;
            const arrow = e.key.startsWith("Arrow");
            // A focused slider keeps its own arrow keys.
            if (arrow && isRange) return;

            if (e.key === "Delete" || e.key === "Backspace") {
                deleteNote(tab, selectedNote);
                onSelectNote(null);
            } else if (e.key === "Escape") {
                onSelectNote(null);
                e.preventDefault();
                return;
            } else if (e.key === "ArrowLeft") {
                moveNote(tab, selectedNote, n.start_ms - Q);
            } else if (e.key === "ArrowRight") {
                moveNote(tab, selectedNote, n.start_ms + Q);
            } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                setNotePitch(tab, selectedNote, n.midi + (e.key === "ArrowUp" ? 1 : -1));
                onAudition(n);
            } else {
                return;
            }
            e.preventDefault();
            onNotesMutated();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [tab, selectedNote, onSelectNote, onNotesMutated, onAudition]);

    const rows = useMemo(() => {
        const out: number[] = [];
        for (let m = kSoundMidiMax; m >= kSoundMidiMin; m--) out.push(m);
        return out;
    }, []);

    const framePct = (Q / displayMs) * 100;
    const secondPct = (1000 / displayMs) * 100;

    return (
        <>
            <div className="flex border border-face-border text-[0.65em]">
                <div className="w-[6.5rem] shrink-0 border-r border-face-border text-face-muted">
                    <div
                        className="border-b border-face-border/40 bg-face-panel/50"
                        style={{ height: RULER_H }}
                        aria-hidden
                    />
                    {rows.map(m => (
                        <div
                            key={m}
                            className={
                                isBlackKey(m)
                                    ? "bg-black/50 pl-1 font-mono"
                                    : m % 12 === 0
                                      ? "border-b border-face-border bg-face-panel-2 pl-1 font-mono text-face-text"
                                      : "bg-face-panel-2/60 pl-1 font-mono"
                            }
                            style={{ height: ROW_H, lineHeight: `${ROW_H}px`, fontSize: 9 }}
                        >
                            {m % 12 === 0 ? midiName(m) : ""}
                        </div>
                    ))}
                </div>

                <div className="relative min-w-[320px] flex-1 select-none bg-face-canvas">
                    <div
                        ref={rulerRef}
                        className="relative cursor-crosshair touch-none border-b border-face-border/50 bg-face-panel/30"
                        style={{ height: RULER_H }}
                        title="Drag to move the playhead"
                        onPointerDown={e => {
                            e.currentTarget.setPointerCapture(e.pointerId);
                            scrub(e);
                        }}
                        onPointerMove={e => {
                            if (e.buttons === 1 && e.currentTarget.hasPointerCapture(e.pointerId))
                                scrub(e);
                        }}
                    >
                        <RulerTicks displayMs={displayMs} />
                        {overloads.map(o => (
                            <div
                                key={`${o.fromMs}-${o.toMs}`}
                                className="pointer-events-none absolute bottom-0 h-[3px] bg-face-bad"
                                style={{
                                    left: `${(o.fromMs / displayMs) * 100}%`,
                                    width: `${((o.toMs - o.fromMs) / displayMs) * 100}%`,
                                }}
                            />
                        ))}
                    </div>

                    <div
                        ref={gridRef}
                        className="relative cursor-cell touch-none"
                        style={{
                            height: ROWS * ROW_H,
                            backgroundImage:
                                "linear-gradient(to right, rgba(255,255,255,0.10) 1px, transparent 1px), " +
                                "linear-gradient(to right, rgba(255,255,255,0.035) 1px, transparent 1px)",
                            backgroundSize: `${secondPct}% 100%, ${framePct}% 100%`,
                        }}
                        onPointerDown={onGridPointerDown}
                        onPointerMove={onGridPointerMove}
                        onPointerUp={onGridPointerUp}
                        onPointerCancel={onGridPointerUp}
                    >
                        {rows.map((m, i) => (
                            <div
                                key={m}
                                className={
                                    isBlackKey(m)
                                        ? "pointer-events-none absolute inset-x-0 bg-black/30"
                                        : m % 12 === 0
                                          ? "pointer-events-none absolute inset-x-0 border-b border-face-border/70"
                                          : "pointer-events-none absolute inset-x-0 border-b border-face-border/15"
                                }
                                style={{ top: i * ROW_H, height: ROW_H }}
                            />
                        ))}

                        {loopMs < displayMs ? (
                            <div
                                className="pointer-events-none absolute inset-y-0 right-0 bg-black/55"
                                style={{ left: `${(loopMs / displayMs) * 100}%` }}
                                title="Past the end of the loop"
                            />
                        ) : null}

                        {tab.notes.map((n, i) => {
                            const selected = selectedNote === i;
                            const voices = noteVoiceCount(n);
                            const colour = n.amplitude > 0 ? WAVE_COLOURS[n.wave] : NOISE_COLOUR;
                            const level = Math.max(n.amplitude, n.noise) / 100;
                            return (
                                <div
                                    key={i}
                                    data-note={i}
                                    className={
                                        selected
                                            ? "absolute z-[2] cursor-grab rounded-[2px] outline outline-2 outline-white"
                                            : "absolute z-[1] cursor-grab rounded-[2px] outline outline-1 outline-black/60 hover:outline-white/60"
                                    }
                                    style={{
                                        left: `${(n.start_ms / displayMs) * 100}%`,
                                        width: `${(n.duration_ms / displayMs) * 100}%`,
                                        top: (kSoundMidiMax - n.midi) * ROW_H + 1,
                                        height: ROW_H - 2,
                                        backgroundColor: colour,
                                        opacity: voices === 0 ? 0.25 : 0.4 + 0.6 * level,
                                        // Stripes mark a note that also (or only) plays noise.
                                        backgroundImage:
                                            n.noise > 0
                                                ? "repeating-linear-gradient(135deg, rgba(0,0,0,0.45) 0 2px, transparent 2px 5px)"
                                                : undefined,
                                    }}
                                    title={`${midiName(n.midi)} · ${n.start_ms} ms, ${n.duration_ms} ms long`}
                                >
                                    <div
                                        className="absolute inset-y-0 right-0 cursor-ew-resize"
                                        style={{ width: `min(${EDGE_PX}px, 33%)` }}
                                    />
                                </div>
                            );
                        })}
                    </div>

                    <div className="pointer-events-none absolute inset-0 z-[3]" aria-hidden>
                        <div
                            className="absolute bottom-0 top-0 w-px bg-red-500/90 shadow"
                            style={{ left: `${(playheadMs / displayMs) * 100}%` }}
                        />
                    </div>
                </div>
            </div>

            <p className="mt-1.5 text-[0.75em] text-face-muted">
                {message ? (
                    <span className="text-face-bad">{message}</span>
                ) : overloads.length ? (
                    <span className="text-face-bad">
                        More than {kSoundVoiceCount} voices at once from{" "}
                        {overloads.map(o => `${Math.round(o.fromMs)} ms`).join(", ")} (marked red on
                        the ruler). The robot will cut a voice short there.
                    </span>
                ) : (
                    <>
                        Click to add a note, drag it to move it, drag its right edge to change its
                        length. Delete removes the selected note. {tab.notes.length}/
                        {kVerbSoundNotesMax} notes.
                    </>
                )}
            </p>
        </>
    );
}
