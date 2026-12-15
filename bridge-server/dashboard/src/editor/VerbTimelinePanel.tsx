import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    PARAM_UI_SECTIONS,
    fieldIndexFromParamField,
    paramFieldLabel,
    type ParamField,
} from "../face-engine/faceParams";
import type { MutableVerbTimeline } from "../face-engine/mutableVerbTimelines";
import {
    moveKeyframeToTime,
    snapVerbPlayheadMs,
    VERB_PLAYHEAD_QUANT_MS,
} from "../face-engine/verbTimelineEdit";
import type { VerbNote } from "../face-engine/faceConfigTypes";
import { FaFastBackward, FaPause, FaPlay, FaVolumeMute, FaVolumeUp } from "./icons";
import Panel from "./atoms/Panel";
import { PianoRoll } from "./PianoRoll";
import { RULER_H, RulerTicks } from "./TimelineRuler";

/** What the verbs page's timeline shows: the face's keyframes, or the verb's notes. */
export type VerbEditMode = "keyframes" | "audio";

const ROW_H = 14;

export function VerbTimelinePanel({
    verbNames,
    selectedVerb,
    onVerbChange,
    tab,
    timelineRev,
    playheadMs,
    onPlayheadMs,
    selectedKeyframeIndex,
    onSelectKeyframe,
    playSpeed,
    onPlaySpeed,
    onJumpToStart,
    onLoopDurationMsCommit,
    onKeyframeMoved,
    editMode,
    onEditMode,
    selectedNote,
    onSelectNote,
    onNotesMutated,
    onAuditionNote,
    soundOn,
    onSoundOn,
}: {
    verbNames: string[];
    selectedVerb: string;
    onVerbChange: (v: string) => void;
    tab: MutableVerbTimeline | undefined;
    timelineRev: number;
    playheadMs: number;
    onPlayheadMs: (ms: number) => void;
    selectedKeyframeIndex: number | null;
    onSelectKeyframe: (i: number | null) => void;
    playSpeed: 0 | 0.25 | 0.5 | 1 | 2;
    onPlaySpeed: (s: 0 | 0.25 | 0.5 | 1 | 2) => void;
    onJumpToStart: () => void;
    /** Mutates `tab` in place; parent should bump revision and re-snap playhead. */
    onLoopDurationMsCommit: (ms: number) => void;
    /** After a successful keyframe time drag (tab mutated in place). */
    onKeyframeMoved: (keyframeIndex: number, timeMs: number) => void;
    editMode: VerbEditMode;
    onEditMode: (mode: VerbEditMode) => void;
    selectedNote: number | null;
    onSelectNote: (index: number | null) => void;
    /** After the verb's notes or its sound option changed (tab mutated in place). */
    onNotesMutated: () => void;
    onAuditionNote: (note: VerbNote) => void;
    /** Whether this page plays the verb's sound (the robot is not affected). */
    soundOn: boolean;
    onSoundOn: (on: boolean) => void;
}) {
    const trackRef = useRef<HTMLDivElement>(null);
    const [loopDraft, setLoopDraft] = useState("1000");
    const [draggingKeyframe, setDraggingKeyframe] = useState<{
        ki: number;
        originMs: number;
        draftMs: number;
    } | null>(null);

    const loopMs = tab?.loop_duration_ms ?? 1000;
    const displayMs = Math.max(loopMs, 1000);

    useEffect(() => {
        if (!tab) {
            setLoopDraft("1000");
            return;
        }
        setLoopDraft(String(tab.loop_duration_ms));
    }, [tab, timelineRev]);

    const commitLoopDraft = useCallback(() => {
        if (!tab) return;
        const trimmed = loopDraft.trim();
        const n = parseInt(trimmed, 10);
        if (Number.isNaN(n)) {
            setLoopDraft(String(tab.loop_duration_ms));
            return;
        }
        onLoopDurationMsCommit(n);
    }, [tab, loopDraft, onLoopDurationMsCommit]);

    const xToMs = useCallback(
        (clientX: number): number => {
            const el = trackRef.current;
            if (!el) return 0;
            const rect = el.getBoundingClientRect();
            if (rect.width <= 0) return 0;
            const u = (clientX - rect.left) / rect.width;
            const raw = u * displayMs;
            return snapVerbPlayheadMs(Math.max(0, Math.min(displayMs, raw)), loopMs);
        },
        [displayMs, loopMs]
    );

    const keyframeDisplayMs = useCallback(
        (ki: number): number => {
            if (!tab) return 0;
            if (draggingKeyframe?.ki === ki) return draggingKeyframe.draftMs;
            const kf = tab.keyframes[ki];
            if (!kf) return 0;
            return snapVerbPlayheadMs(kf.time_ms, loopMs);
        },
        [tab, loopMs, draggingKeyframe]
    );

    const beginKeyframeDrag = useCallback(
        (ki: number, e: React.PointerEvent<HTMLElement>) => {
            e.stopPropagation();
            if (!tab) return;
            const kf = tab.keyframes[ki];
            if (!kf) return;
            const originMs = snapVerbPlayheadMs(kf.time_ms, loopMs);
            onSelectKeyframe(ki);
            onPlayheadMs(originMs);
            if (playSpeed !== 0) return;
            setDraggingKeyframe({ ki, originMs, draftMs: originMs });
            e.currentTarget.setPointerCapture(e.pointerId);
        },
        [playSpeed, tab, loopMs, onSelectKeyframe, onPlayheadMs]
    );

    const onKeyframeDragMove = useCallback(
        (e: React.PointerEvent<HTMLElement>) => {
            if (!draggingKeyframe) return;
            if (e.buttons !== 1) return;
            setDraggingKeyframe(d =>
                d ? { ...d, draftMs: xToMs(e.clientX) } : d
            );
            onPlayheadMs(xToMs(e.clientX));
        },
        [draggingKeyframe, xToMs, onPlayheadMs]
    );

    const endKeyframeDrag = useCallback(
        (e: React.PointerEvent<HTMLElement>) => {
            if (!draggingKeyframe || !tab) {
                setDraggingKeyframe(null);
                return;
            }
            const { ki, originMs, draftMs } = draggingKeyframe;
            setDraggingKeyframe(null);
            try {
                e.currentTarget.releasePointerCapture(e.pointerId);
            } catch {
                /* no capture */
            }
            const snappedDraft = snapVerbPlayheadMs(draftMs, loopMs);
            if (snappedDraft === originMs) return;
            const result = moveKeyframeToTime(tab, ki, snappedDraft);
            if (!result.ok) return;
            onKeyframeMoved(result.index, result.timeMs);
        },
        [draggingKeyframe, tab, loopMs, onKeyframeMoved]
    );

    const onTrackPointerDown = (e: React.PointerEvent) => {
        if (draggingKeyframe) return;
        trackRef.current?.setPointerCapture(e.pointerId);
        onPlayheadMs(xToMs(e.clientX));
    };

    const onTrackPointerMove = (e: React.PointerEvent) => {
        if (draggingKeyframe) return;
        if (!trackRef.current?.hasPointerCapture(e.pointerId)) return;
        if (e.buttons !== 1) return;
        onPlayheadMs(xToMs(e.clientX));
    };

    const rulerKeyframeHandles = useMemo(() => {
        if (!tab) return null;
        const nodes: React.ReactNode[] = [];
        for (let ki = 0; ki < tab.keyframe_count; ki++) {
            const t = keyframeDisplayMs(ki);
            const leftPct = (t / displayMs) * 100;
            const sel = selectedKeyframeIndex === ki;
            const dragging = draggingKeyframe?.ki === ki;
            nodes.push(
                <button
                    key={`ruler-kf-${ki}`}
                    type="button"
                    className={
                        sel || dragging
                            ? "absolute z-[4] h-3 w-3 -translate-x-1/2 cursor-ew-resize rounded-sm border-2 border-emerald-400 bg-emerald-400/80 p-0 shadow"
                            : "absolute z-[4] h-2.5 w-2.5 -translate-x-1/2 cursor-ew-resize rounded-sm border border-face-border bg-face-accent p-0 shadow hover:bg-face-accent/90"
                    }
                    style={{
                        left: `${leftPct}%`,
                        bottom: 2,
                    }}
                    title={`Keyframe ${ki} @ ${t}ms — drag horizontally`}
                    onPointerDown={e => beginKeyframeDrag(ki, e)}
                    onPointerMove={onKeyframeDragMove}
                    onPointerUp={endKeyframeDrag}
                    onPointerCancel={endKeyframeDrag}
                />
            );
        }
        return nodes;
    }, [
        tab,
        displayMs,
        selectedKeyframeIndex,
        draggingKeyframe,
        keyframeDisplayMs,
        beginKeyframeDrag,
        onKeyframeDragMove,
        endKeyframeDrag,
    ]);

    function keyframeMarkersForField(f: ParamField): React.ReactNode[] {
        if (!tab) return [];
        const fi = fieldIndexFromParamField(f);
        const nodes: React.ReactNode[] = [];
        const kfs = tab.keyframes.slice(0, tab.keyframe_count);
        for (let ki = 0; ki < kfs.length; ki++) {
            const kf = kfs[ki]!;
            const n = Math.min(kf.override_count, kf.overrides.length);
            for (let oi = 0; oi < n; oi++) {
                const o = kf.overrides[oi];
                if (!o || o.field !== fi) continue;
                // A key of strength 0, where the verb lets go of the field, is drawn hollow.
                const letsGo = o.strength <= 0;
                const snappedT = keyframeDisplayMs(ki);
                const leftPct = (snappedT / displayMs) * 100;
                const sel = selectedKeyframeIndex === ki;
                nodes.push(
                    <button
                        key={`${ki}-${oi}`}
                        type="button"
                        onPointerDown={e => beginKeyframeDrag(ki, e)}
                        onPointerMove={onKeyframeDragMove}
                        onPointerUp={endKeyframeDrag}
                        onPointerCancel={endKeyframeDrag}
                        className={
                            sel
                                ? `absolute z-[2] h-2 w-2 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize rounded-full border-2 border-emerald-400 p-0 shadow ${letsGo ? "bg-face-canvas" : "bg-emerald-300"}`
                                : letsGo
                                  ? "absolute z-[1] h-2 w-2 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize rounded-full border border-face-accent bg-face-canvas p-0 shadow hover:bg-face-panel-2"
                                  : "absolute z-[1] h-2 w-2 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize rounded-full border border-face-border bg-face-accent p-0 shadow hover:bg-face-accent/90"
                        }
                        style={{
                            left: `${leftPct}%`,
                            top: "50%",
                        }}
                        title={`${paramFieldLabel(f)} · kf ${ki} @ ${kf.time_ms}ms (tick ${snappedT}ms)${letsGo ? " · strength 0: the verb lets go here" : ""} — drag horizontally`}
                    />
                );
            }
        }
        return nodes;
    }

    return (
        <Panel>
            <div className="mb-2 flex flex-wrap items-center gap-2 text-[0.85em]">
                <label className="flex items-center gap-1.5 text-face-text">
                    <span className="text-face-muted">Verb</span>
                    <select
                        className="rounded border border-face-border bg-face-panel px-2 py-1 font-mono text-face-text"
                        value={selectedVerb}
                        onChange={e => onVerbChange(e.target.value)}
                    >
                        {verbNames.map(n => (
                            <option key={n} value={n}>
                                {n}
                            </option>
                        ))}
                    </select>
                </label>
                <span className="text-face-muted">·</span>
                <label className="flex items-center gap-1.5 text-face-text">
                    <span className="text-face-muted">Loop</span>
                    <input
                        type="number"
                        className="w-[5.5rem] rounded border border-face-border bg-face-panel px-1.5 py-0.5 font-mono text-[0.8em] text-face-text"
                        min={VERB_PLAYHEAD_QUANT_MS}
                        step={VERB_PLAYHEAD_QUANT_MS}
                        disabled={!tab}
                        value={loopDraft}
                        onChange={e => setLoopDraft(e.target.value)}
                        onBlur={commitLoopDraft}
                        onKeyDown={e => {
                            if (e.key === "Enter") {
                                (e.target as HTMLInputElement).blur();
                            }
                        }}
                        title="Loop length in ms (60 ms steps). Shorter/longer than last keyframe is clamped."
                    />
                    <span className="text-face-muted">ms</span>
                </label>
                <span className="font-mono text-[0.8em] text-face-muted">· view {displayMs}ms</span>
                <span className="text-face-muted hidden sm:inline">·</span>
                <span className="text-[0.78em] text-face-muted">rev {timelineRev}</span>
                <div
                    className="ml-auto inline-flex overflow-hidden rounded border border-face-border"
                    role="group"
                    aria-label="What the timeline shows"
                >
                    {(
                        [
                            ["keyframes", "Keyframes"],
                            ["audio", "Audio"],
                        ] as const
                    ).map(([mode, label]) => (
                        <button
                            key={mode}
                            type="button"
                            aria-pressed={editMode === mode}
                            className={
                                editMode === mode
                                    ? "bg-face-panel-2 px-2.5 py-1 text-xs font-semibold text-face-accent"
                                    : "bg-face-panel px-2.5 py-1 text-xs text-face-muted hover:text-face-text"
                            }
                            onClick={() => onEditMode(mode)}
                        >
                            {label}
                        </button>
                    ))}
                </div>
            </div>

            <div className="mb-2 flex flex-wrap items-center gap-1.5">
                <button
                    type="button"
                    className="rounded border border-face-border bg-face-panel px-2 py-1 text-xs font-inherit text-face-text hover:bg-face-panel-2"
                    onClick={onJumpToStart}
                >
                    <FaFastBackward />
                </button>
                {playSpeed === 0 ? (
                    <button
                        type="button"
                        className="rounded border border-face-border bg-face-panel px-2 py-1 text-xs font-inherit text-face-text hover:bg-face-panel-2"
                        onClick={() => onPlaySpeed(1)}
                    >
                        <FaPlay />
                    </button>
                ) : (
                    <button
                        type="button"
                        className="rounded border border-face-border bg-face-panel px-2 py-1 text-xs font-inherit text-face-text hover:bg-face-panel-2"
                        onClick={() => onPlaySpeed(0)}
                    >
                        <FaPause />
                    </button>
                )}
                <button
                    type="button"
                    className={
                        playSpeed === 0.25
                            ? "rounded border border-face-accent bg-face-panel-2 px-2 py-1 text-xs font-inherit text-face-accent"
                            : "rounded border border-face-border bg-face-panel px-2 py-1 text-xs font-inherit text-face-text hover:bg-face-panel-2"
                    }
                    onClick={() => onPlaySpeed(0.25)}
                >
                    0.25x
                </button>
                <button
                    type="button"
                    className={
                        playSpeed === 0.5
                            ? "rounded border border-face-accent bg-face-panel-2 px-2 py-1 text-xs font-inherit text-face-accent"
                            : "rounded border border-face-border bg-face-panel px-2 py-1 text-xs font-inherit text-face-text hover:bg-face-panel-2"
                    }
                    onClick={() => onPlaySpeed(0.5)}
                >
                    0.5x
                </button>
                <button
                    type="button"
                    className={
                        playSpeed === 1
                            ? "rounded border border-face-accent bg-face-panel-2 px-2 py-1 text-xs font-inherit text-face-accent"
                            : "rounded border border-face-border bg-face-panel px-2 py-1 text-xs font-inherit text-face-text hover:bg-face-panel-2"
                    }
                    onClick={() => onPlaySpeed(1)}
                >
                    1x
                </button>
                <button
                    type="button"
                    className={
                        playSpeed === 2
                            ? "rounded border border-face-accent bg-face-panel-2 px-2 py-1 text-xs font-inherit text-face-accent"
                            : "rounded border border-face-border bg-face-panel px-2 py-1 text-xs font-inherit text-face-text hover:bg-face-panel-2"
                    }
                    onClick={() => onPlaySpeed(2)}
                >
                    2x
                </button>
                <span className="ml-2 font-mono text-[0.75em] text-face-muted">
                    t={Math.round(playheadMs)}ms
                </span>
                <button
                    type="button"
                    className={
                        soundOn
                            ? "ml-auto rounded border border-face-border bg-face-panel px-2 py-1 text-xs font-inherit text-face-text hover:bg-face-panel-2"
                            : "ml-auto rounded border border-face-border bg-face-panel px-2 py-1 text-xs font-inherit text-face-muted hover:bg-face-panel-2"
                    }
                    aria-pressed={soundOn}
                    title={
                        soundOn
                            ? "This page plays the verb's sound. Click to silence it here."
                            : "This page is silent. Click to hear the verb's sound."
                    }
                    onClick={() => onSoundOn(!soundOn)}
                >
                    {soundOn ? <FaVolumeUp /> : <FaVolumeMute />}
                </button>
                {editMode === "audio" ? (
                    <label
                        className="flex items-center gap-1.5 text-[0.8em] text-face-text"
                        title="On the robot: once plays the notes when the verb starts; every loop repeats them with the animation. Here they sound whenever the playhead passes."
                    >
                        <span className="text-face-muted">Sound plays</span>
                        <select
                            className="rounded border border-face-border bg-face-panel px-2 py-1 text-face-text"
                            disabled={!tab}
                            value={tab?.sound_loop ? "loop" : "once"}
                            onChange={e => {
                                if (!tab) return;
                                tab.sound_loop = e.target.value === "loop";
                                onNotesMutated();
                            }}
                        >
                            <option value="once">once</option>
                            <option value="loop">every loop</option>
                        </select>
                    </label>
                ) : null}
            </div>

            {editMode === "audio" && tab ? (
                <PianoRoll
                    tab={tab}
                    timelineRev={timelineRev}
                    displayMs={displayMs}
                    playheadMs={playheadMs}
                    selectedNote={selectedNote}
                    onSelectNote={onSelectNote}
                    onNotesMutated={onNotesMutated}
                    onAudition={onAuditionNote}
                    onScrubMs={onPlayheadMs}
                />
            ) : (
                <div className="flex border border-face-border text-[0.65em]">
                    <div
                        className="w-[6.5rem] shrink-0 border-r border-face-border py-0.5 pl-1 text-face-muted"
                        style={{ paddingTop: 2 }}
                    >
                        <div
                            className="shrink-0 border-b border-face-border/40 bg-face-panel/50"
                            style={{ height: RULER_H }}
                            aria-hidden
                        />
                        {PARAM_UI_SECTIONS.map((sec, secIndex) => (
                            <div
                                key={sec.section}
                                className={
                                    secIndex === 0
                                        ? "mt-0 border-t-0 pt-0"
                                        : "mt-2.5 border-t border-face-border pt-1.5"
                                }
                            >
                                {sec.groups.map((group, gi) => (
                                    <div
                                        key={`${sec.section}-g${gi}`}
                                        className={
                                            gi === 0
                                                ? "mt-0 border-t-0 pt-0"
                                                : "mt-1.5 border-t border-dashed border-face-border pt-1.5"
                                        }
                                    >
                                        {group.map(f => (
                                            <div
                                                key={f}
                                                className="truncate leading-none text-[12px]"
                                                style={{ height: ROW_H, lineHeight: `${ROW_H}px` }}
                                                title={f}
                                            >
                                                {paramFieldLabel(f)}
                                            </div>
                                        ))}
                                    </div>
                                ))}
                            </div>
                        ))}
                    </div>
                    <div
                        ref={trackRef}
                        className="relative flex min-h-0 min-w-[320px] flex-1 touch-none select-none cursor-crosshair flex-col bg-face-canvas"
                        onPointerDown={onTrackPointerDown}
                        onPointerMove={onTrackPointerMove}
                        onPointerUp={e => {
                            try {
                                trackRef.current?.releasePointerCapture(e.pointerId);
                            } catch {
                                /* no capture */
                            }
                        }}
                    >
                        <div
                            className="relative shrink-0 border-b border-face-border/50 bg-face-panel/30"
                            style={{ height: RULER_H }}
                        >
                            {rulerKeyframeHandles}
                            <RulerTicks displayMs={displayMs} />
                        </div>
                        <div className="flex min-h-0 flex-1 flex-col">
                            {PARAM_UI_SECTIONS.map((sec, secIndex) => (
                                <div
                                    key={sec.section}
                                    className={
                                        secIndex === 0
                                            ? "mt-0 border-t-0 pt-0"
                                            : "mt-2.5 border-t border-face-border pt-1.5"
                                    }
                                >
                                    {sec.groups.map((group, gi) => (
                                        <div
                                            key={`${sec.section}-track-g${gi}`}
                                            className={
                                                gi === 0
                                                    ? "mt-0 border-t-0 pt-0"
                                                    : "mt-1.5 border-t border-dashed border-face-border pt-1.5"
                                            }
                                        >
                                            {group.map(f => (
                                                <div
                                                    key={f}
                                                    className="relative shrink-0 border-b border-face-border/25"
                                                    style={{ height: ROW_H }}
                                                >
                                                    {keyframeMarkersForField(f)}
                                                </div>
                                            ))}
                                        </div>
                                    ))}
                                </div>
                            ))}
                        </div>

                        <div className="pointer-events-none absolute inset-0 z-[3] w-full" aria-hidden>
                            <div
                                className="absolute top-0 bottom-0 w-px bg-red-500/90 shadow"
                                style={{ left: `${(playheadMs / displayMs) * 100}%` }}
                            />
                        </div>
                    </div>
                </div>
            )}
        </Panel>
    );
}
