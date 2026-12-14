import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Expression } from "../face-engine/engineBase";
import { type FrameController, type StreamEffectPreview } from "../face-engine/frameController";
import {
    PARAM_FIELDS_UI_ORDER,
    paramFieldLabel,
    type FaceParams,
    type ParamField,
    paramFieldFromFieldIndex,
} from "../face-engine/faceParams";
import { resetVerbTransition } from "../face-engine/verbTimeline";
import {
    applyVerbLoopDurationMs,
    fieldsInKeyframeOverrides,
    snapVerbPlayheadMs,
} from "../face-engine/verbTimelineEdit";
import { formatKBaseTargetsCpp } from "../face-editor/cppRowFormat";
import { postRaw } from "../face-editor/bridge";
import { BlendPanel } from "./BlendPanel";
import { EmotionButtons } from "./EmotionButtons";
import { EmotionPointInspector } from "./EmotionPointInspector";
import { FaceStage } from "./FaceStage";
import { KeyframeInspector } from "./KeyframeInspector";
import { NoteInspector } from "./NoteInspector";
import { StaticModePanel } from "./StaticModePanel";
import { VerbTimelinePanel, type VerbEditMode } from "./VerbTimelinePanel";
import { VerbSoundPreview } from "../face-editor/verbSoundPreview";
import type { VerbNote } from "../face-engine/faceConfigTypes";
import { EmotionSchemaPanel } from "./EmotionSchemaPanel";
import { VerbSchemaPanel } from "./VerbSchemaPanel";
import { VerbButtons } from "./VerbButtons";
import { StreamEffectPanel } from "./StreamEffectPanel";

/** Which of the editor's two pages is showing. */
export type SimulatorMode = "blend" | "verbTimeline";

/**
 * The Emotions and Verbs pages of the Face Editor: the preview on the left,
 * the blend diagram or the verb's timeline in the middle, the inspector on
 * the right. It edits the preset inside `fc` in place; loading that preset
 * and saving it are the session's business (EditorSession.tsx).
 */
export function FaceSimulator({ fc, mode }: { fc: FrameController; mode: SimulatorMode }) {
    const faceCanvasRef = useRef<HTMLCanvasElement>(null);
    const simulatorMode = mode;
    /** The face at rest, and the first verb: where each page starts. No name is assumed. */
    const restingExpr = fc.restingExpressionName();

    const [currentExpr, setCurrentExpr] = useState(fc.currentExpression());
    const [blendOn, setBlendOn] = useState(true);
    const [staticOn, setStaticOn] = useState(false);
    const [autoSend, setAutoSend] = useState(false);
    const [paramsText, setParamsText] = useState("");
    const [fps, setFps] = useState("—");
    const [armDeg, setArmDeg] = useState("—");
    const [copyOut, setCopyOut] = useState("/* tune sliders to populate */");
    const [staticPreset, setStaticPreset] = useState(restingExpr);
    const [sliderSnap, setSliderSnap] = useState(() => ({
        params: { ...fc.baseTargetForExpression(restingExpr) } as FaceParams,
        blinkAmt: 0,
        gdx: 0,
        gdy: 0,
    }));

    const blendSendDirty = useRef(false);
    /** While true, do not copy `currentExpr` → verb dropdown (avoids fighting the dropdown before `requestExpression` lands). */
    const verbDropdownAwaitingEngineRef = useRef(false);

    const [inspectorEmotion, setInspectorEmotion] = useState<string | null>(null);
    const [inspectorParams, setInspectorParams] = useState<FaceParams | null>(null);
    const [inspectorStrengths, setInspectorStrengths] = useState<FaceParams | null>(null);
    const [streamEffect, setStreamEffect] = useState<StreamEffectPreview>("none");

    const [verbTimelineName, setVerbTimelineName] = useState(() => fc.verbTimelineNames()[0] ?? "");
    const [schemaRev, setSchemaRev] = useState(0);
    const [verbPlayheadMs, setVerbPlayheadMs] = useState(0);
    const [verbPlaySpeed, setVerbPlaySpeed] = useState<0 | 0.25 | 0.5 | 1 | 2>(0);
    const [verbSelectedKeyframe, setVerbSelectedKeyframe] = useState<number | null>(null);
    const [timelineRev, setTimelineRev] = useState(0);
    /** Whether the verb timeline shows keyframes or the piano roll. */
    const [verbEditMode, setVerbEditMode] = useState<VerbEditMode>("keyframes");
    const [verbSelectedNote, setVerbSelectedNote] = useState<number | null>(null);
    const [verbSoundOn, setVerbSoundOn] = useState(true);
    /** The verbs page's sound: the robot's synth, following the playhead. */
    const soundPreview = useMemo(() => new VerbSoundPreview(), []);
    const [verbLiveParams, setVerbLiveParams] = useState<FaceParams>(() => ({
        ...fc.params(),
    }));

    const verbTimelineMode = simulatorMode === "verbTimeline";
    const verbTimelinePlaying = verbPlaySpeed !== 0;

    const verbEnum = useMemo(
        () => fc.expressionIndex(verbTimelineName) as Expression,
        [verbTimelineName, fc, schemaRev]
    );

    const verbTab = fc.verbTimelines().find(t => t.verb === verbEnum);

    const keyframeHighlightFields = useMemo(() => {
        const s = new Set<ParamField>();
        if (!verbTab || verbSelectedKeyframe === null) return s;
        for (const fi of fieldsInKeyframeOverrides(verbTab, verbSelectedKeyframe)) {
            const pf = paramFieldFromFieldIndex(fi);
            if (pf) s.add(pf);
        }
        return s;
        // eslint-disable-next-line react-hooks/exhaustive-deps -- timelineRev bumps on in-place table mutation
    }, [verbTab, verbSelectedKeyframe, timelineRev]);

    const readLedRing = useCallback(() => fc.ledRing(), [fc]);

    const bumpTimeline = useCallback(() => {
        setTimelineRev(n => n + 1);
    }, []);

    const commitVerbLoopDurationMs = useCallback(
        (ms: number) => {
            const t = fc.verbTimelines().find(x => x.verb === verbEnum);
            if (!t) return;
            const applied = applyVerbLoopDurationMs(t, ms);
            setVerbPlayheadMs(p => snapVerbPlayheadMs(p, applied));
            bumpTimeline();
        },
        [fc, verbEnum, bumpTimeline]
    );

    const setVerbPlayheadSnapped = useCallback(
        (ms: number) => {
            const t = fc.verbTimelines().find(x => x.verb === verbEnum);
            const loop = t?.loop_duration_ms ?? 1000;
            setVerbPlayheadMs(snapVerbPlayheadMs(ms, loop));
        },
        [fc, verbEnum]
    );

    useEffect(() => {
        if (verbSelectedKeyframe === null || !verbTab) return;
        if (verbSelectedKeyframe >= verbTab.keyframe_count) {
            setVerbSelectedKeyframe(null);
        }
    }, [verbTab, verbSelectedKeyframe, timelineRev]);

    useEffect(() => {
        if (verbSelectedNote === null) return;
        if (!verbTab || verbSelectedNote >= verbTab.notes.length) setVerbSelectedNote(null);
    }, [verbTab, verbSelectedNote, timelineRev]);

    const auditionNote = useCallback((note: VerbNote) => soundPreview.audition(note), [soundPreview]);

    useEffect(() => () => soundPreview.dispose(), [soundPreview]);

    /** Load the synth on the verbs page, so the first note clicked sounds at once. */
    useEffect(() => {
        if (verbTimelineMode) soundPreview.prepare();
    }, [soundPreview, verbTimelineMode]);

    useEffect(() => {
        soundPreview.setEnabled(verbSoundOn);
    }, [soundPreview, verbSoundOn]);

    /** Paused, another verb, or another page: let the notes die away. */
    useEffect(() => {
        soundPreview.stop();
        return () => soundPreview.stop();
    }, [soundPreview, verbTimelineMode, verbTimelinePlaying, verbEnum]);

    /** Playing: the notes follow the playhead, as they follow the face on the robot. */
    useEffect(() => {
        if (!verbTimelineMode || !verbTimelinePlaying || !verbTab) return;
        soundPreview.follow(verbTab, verbPlayheadMs);
    }, [soundPreview, verbTimelineMode, verbTimelinePlaying, verbTab, verbPlayheadMs]);

    const setModeBlend = useCallback(() => {
        verbDropdownAwaitingEngineRef.current = false;
        fc.setBlendVerbPreview(null);
        setBlendOn(true);
        setStaticOn(false);
        fc.setStaticMode(false);
        setVerbPlaySpeed(0);
        fc.setVerbTimelinePreview(null);
    }, [fc]);

    const setModeVerbTimeline = useCallback(() => {
        const va = fc.blendVA();
        fc.setBlendVerbPreview(null);
        fc.setVerbPreviewBaseVa(va.v, va.a);
        setBlendOn(false);
        setStaticOn(false);
        fc.setStaticMode(false);
        setInspectorEmotion(null);
        setInspectorParams(null);
        setInspectorStrengths(null);
        setVerbPlaySpeed(0);
    }, [fc]);

    /** Entering a page sets the preview up for its mode. */
    useEffect(() => {
        if (simulatorMode === "blend") setModeBlend();
        if (simulatorMode === "verbTimeline") setModeVerbTimeline();
    }, [simulatorMode, setModeBlend, setModeVerbTimeline]);

    useEffect(() => {
        fc.setBlendVA(0, 0.5);
    }, [fc]);

    useEffect(() => {
        const canvas = faceCanvasRef.current;
        if (!canvas) return;
        fc.start(canvas);
        return () => fc.stop();
    }, [fc]);

    useEffect(() => {
        fc.onExpressionChange((n: string) => setCurrentExpr(n));
    }, [fc]);

    /**
     * Mirror animated face (expression mode) into static sliders — verb timelines, bob, breath, etc.
     * Emotions page only: it's the only page showing those sliders.
     */
    useEffect(() => {
        if (staticOn || blendOn || simulatorMode !== "blend") return;
        let raf = 0;
        const step = () => {
            const m = fc.liveRenderMod();
            setSliderSnap({
                params: { ...fc.params() },
                blinkAmt: m.blinkAmt,
                gdx: m.gdx,
                gdy: m.gdy,
            });
            raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
        return () => cancelAnimationFrame(raf);
    }, [fc, staticOn, blendOn, simulatorMode]);

    /**
     * `FrameController.tick()` only samples verb timelines when `currentExpression`
     * is that verb. Without this, the UI can be in verb-timeline mode while the
     * engine is still on Neutral / blend pick — face and sliders stay frozen.
     */
    useEffect(() => {
        if (!verbTimelineMode) return;
        resetVerbTransition();
        fc.requestExpression(verbTimelineName);
    }, [verbTimelineMode, verbTimelineName, fc]);

    useEffect(() => {
        if (!verbTimelineMode) return;
        if (!currentExpr.startsWith("Verb")) {
            verbDropdownAwaitingEngineRef.current = false;
            resetVerbTransition();
            fc.requestExpression(verbTimelineName);
            return;
        }
        if (verbDropdownAwaitingEngineRef.current) {
            if (currentExpr === verbTimelineName) {
                verbDropdownAwaitingEngineRef.current = false;
            }
            return;
        }
        if (currentExpr !== verbTimelineName && fc.verbTimelineNames().includes(currentExpr)) {
            setVerbTimelineName(currentExpr);
            setVerbPlayheadMs(0);
            setVerbSelectedKeyframe(null);
        }
    }, [verbTimelineMode, currentExpr, verbTimelineName, fc]);

    useEffect(() => {
        if (!verbTimelineMode) {
            fc.setVerbTimelinePreview(null);
            return;
        }
        fc.setVerbTimelinePreview({ verb: verbEnum, timeMs: verbPlayheadMs });
    }, [verbTimelineMode, verbEnum, verbPlayheadMs, fc]);

    useEffect(() => {
        const vEnum = fc.expressionIndex(verbTimelineName) as Expression;
        const t = fc.verbTimelines().find(x => x.verb === vEnum);
        const loop = t?.loop_duration_ms ?? 1000;
        setVerbPlayheadMs(snapVerbPlayheadMs(0, loop));
        setVerbSelectedKeyframe(null);
        setVerbSelectedNote(null);
    }, [verbTimelineName, fc, schemaRev]);

    useEffect(() => {
        if (!verbTimelineMode || verbPlaySpeed === 0) return;
        let raf = 0;
        let last = 0;
        let primed = false;
        const step = (t: number) => {
            if (!primed) {
                primed = true;
                last = t;
                raf = requestAnimationFrame(step);
                return;
            }
            let dt = t - last;
            last = t;
            if (dt < 0) dt = 0;
            if (dt > 250) dt = 250;
            const tabNow = fc.verbTimelines().find(x => x.verb === verbEnum);
            const loop = tabNow?.loop_duration_ms ?? 1000;
            setVerbPlayheadMs(p => {
                const next = p + dt * verbPlaySpeed;
                const wrapped = ((next % loop) + loop) % loop;
                return wrapped;
            });
            raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
        return () => cancelAnimationFrame(raf);
    }, [verbTimelineMode, verbPlaySpeed, verbEnum, fc, timelineRev]);

    useEffect(() => {
        if (!verbTimelineMode || !verbTab) return;
        const loop = verbTab.loop_duration_ms;
        const tick = snapVerbPlayheadMs(verbPlayheadMs, loop);
        let found: number | null = null;
        for (let i = 0; i < verbTab.keyframe_count; i++) {
            const kf = verbTab.keyframes[i];
            if (!kf) continue;
            if (snapVerbPlayheadMs(kf.time_ms, loop) === tick) {
                found = i;
                break;
            }
        }
        setVerbSelectedKeyframe(found);
    }, [verbTimelineMode, verbTab, verbPlayheadMs, timelineRev]);

    /** Paused: snapshot rendered face when playhead / selection / timeline changes. */
    useEffect(() => {
        if (!verbTimelineMode || verbTimelinePlaying) return;
        setVerbLiveParams({ ...fc.params() });
    }, [
        verbTimelineMode,
        verbTimelinePlaying,
        verbPlayheadMs,
        verbSelectedKeyframe,
        timelineRev,
        fc,
    ]);

    /** Playing: sliders follow rendered face every frame. */
    useEffect(() => {
        if (!verbTimelineMode || !verbTimelinePlaying) return;
        let raf = 0;
        const tick = () => {
            setVerbLiveParams({ ...fc.params() });
            raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, [verbTimelineMode, verbTimelinePlaying, fc, timelineRev]);

    useEffect(() => {
        const id = window.setInterval(() => {
            setArmDeg(`${fc.armOffsetDeg().toFixed(0)}°`);
        }, 100);
        return () => clearInterval(id);
    }, [fc]);

    useEffect(() => {
        let frames = 0;
        let last = performance.now();
        let raf = 0;
        const loop = () => {
            frames++;
            const t = performance.now();
            if (t - last >= 1000) {
                setFps(`${frames} fps`);
                frames = 0;
                last = t;
            }
            raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);
        return () => cancelAnimationFrame(raf);
    }, []);

    useEffect(() => {
        const id = window.setInterval(() => {
            const p = fc.params();
            if (!p) return;
            setParamsText(
                PARAM_FIELDS_UI_ORDER.map(
                    (k: ParamField) =>
                        `${paramFieldLabel(k).padEnd(24, " ")} ${String(p[k]).padStart(5, " ")}`
                ).join("\n")
            );
        }, 200);
        return () => clearInterval(id);
    }, [fc]);

    useEffect(() => {
        const id = window.setInterval(() => {
            if (!blendSendDirty.current) return;
            blendSendDirty.current = false;
            if (!blendOn || !autoSend) return;
            const va = fc.blendVA();
            void postRaw("/api/raw/emotion/set-both", { a: va.a, v: va.v });
        }, 100);
        return () => clearInterval(id);
    }, [blendOn, autoSend, fc]);

    useEffect(() => {
        if (!blendOn || staticOn) {
            setInspectorEmotion(null);
            setInspectorParams(null);
            setInspectorStrengths(null);
        }
    }, [blendOn, staticOn]);

    const onEmotionPointSelect = useCallback(
        (emotion: string) => {
            setInspectorEmotion(emotion);
            setInspectorParams({ ...fc.liveBaseFaceParams(emotion) });
            setInspectorStrengths({ ...fc.liveBaseFaceStrengths(emotion) });
        },
        [fc]
    );

    function markBlendDirty(): void {
        blendSendDirty.current = true;
    }

    const refreshCopyOutput = useCallback(() => {
        const o = fc.staticOverride();
        setCopyOut(formatKBaseTargetsCpp(o.expression || restingExpr, o.params, fc.paramFields()));
    }, [fc, restingExpr]);

    const syncStaticSlidersFromBlendedParams = useCallback(() => {
        if (!blendOn) return;
        const va = fc.blendVA();
        let p: FaceParams = { ...fc.params() };
        const blend = fc.emotionBlendApi();
        if (blend.ready()) {
            const blended = blend.blendedFaceParams(va.v, va.a);
            if (blended) p = blended;
        }
        setSliderSnap({
            params: { ...p },
            blinkAmt: 0,
            gdx: 0,
            gdy: 0,
        });
        fc.setStaticOverride({ params: p, blinkAmt: 0, gdx: 0, gdy: 0 });
        refreshCopyOutput();
    }, [blendOn, fc, refreshCopyOutput]);

    /** Keep `fc` blend flag in sync with React (checkbox alone only updates on user click). */
    useEffect(() => {
        fc.setBlendMode(blendOn);
        if (blendOn) {
            syncStaticSlidersFromBlendedParams();
            markBlendDirty();
        }
    }, [fc, blendOn, syncStaticSlidersFromBlendedParams]);

    useEffect(() => {
        refreshCopyOutput();
        // eslint-disable-next-line react-hooks/exhaustive-deps -- one-shot after mount
    }, []);

    useEffect(() => {
        fc.setStreamEffectPreview(streamEffect);
    }, [fc, streamEffect]);

    async function onExpressionClick(name: string): Promise<void> {
        verbDropdownAwaitingEngineRef.current = false;
        fc.requestExpression(name);
        if (verbTimelineMode && name.startsWith("Verb")) {
            setVerbTimelineName(name);
        }
    }

    /** Match robot `clearVerb` + emotion-driven face: end verb on bridge and snap preview off verb timelines. */
    async function onClearVerb(): Promise<void> {
        verbDropdownAwaitingEngineRef.current = false;
        await postRaw("/api/raw/verb/clear", {});
        fc.requestExpression(restingExpr);
    }

    const expressions = fc.expressions();

    return (
        <div className="mx-auto max-w-[1600px] px-4 py-0 text-face-text">
            <div className="grid grid-cols-1 items-start gap-0 min-[881px]:grid-cols-12">
                <div className="col-span-3">
                    <FaceStage
                        canvasRef={faceCanvasRef}
                        currentExpr={currentExpr}
                        armDeg={armDeg}
                        fps={fps}
                        ledRing={readLedRing}
                    />

                    {verbTimelineMode ? (
                        <>
                            <VerbSchemaPanel
                                fc={fc}
                                selectedVerb={verbTimelineName}
                                onSelectVerb={name => {
                                    verbDropdownAwaitingEngineRef.current = true;
                                    setVerbTimelineName(name);
                                }}
                                onSchemaChange={() => {
                                    setSchemaRev(n => n + 1);
                                    if (!fc.verbTimelineNames().includes(verbTimelineName)) {
                                        setVerbTimelineName(fc.verbTimelineNames()[0] ?? "");
                                    }
                                }}
                            />
                        </>
                    ) : (
                        <>
                            <EmotionSchemaPanel
                                fc={fc}
                                onSchemaChange={() => setSchemaRev(n => n + 1)}
                            />
                        </>
                    )}

                    <StreamEffectPanel value={streamEffect} onChange={setStreamEffect} />
                </div>

                {/* data-fill-height: the piano roll stretches until this column reaches the window's bottom. */}
                <div className="col-span-6" data-fill-height>
                    {verbTimelineMode ? (
                        <>
                            <VerbTimelinePanel
                                key={schemaRev}
                                verbNames={fc.verbTimelineNames()}
                                selectedVerb={verbTimelineName}
                                onVerbChange={v => {
                                    verbDropdownAwaitingEngineRef.current = true;
                                    setVerbTimelineName(v);
                                }}
                                tab={verbTab}
                                timelineRev={timelineRev}
                                playheadMs={verbPlayheadMs}
                                onPlayheadMs={setVerbPlayheadSnapped}
                                selectedKeyframeIndex={verbSelectedKeyframe}
                                onSelectKeyframe={setVerbSelectedKeyframe}
                                playSpeed={verbPlaySpeed}
                                onPlaySpeed={speed => {
                                    // Sound can only start from a click, so start it on this one.
                                    if (speed !== 0) soundPreview.wake();
                                    setVerbPlaySpeed(speed);
                                }}
                                onJumpToStart={() => {
                                    setVerbPlayheadSnapped(0);
                                    setVerbPlaySpeed(0);
                                }}
                                onLoopDurationMsCommit={commitVerbLoopDurationMs}
                                onKeyframeMoved={(index, timeMs) => {
                                    setVerbSelectedKeyframe(index);
                                    setVerbPlayheadSnapped(timeMs);
                                    bumpTimeline();
                                }}
                                editMode={verbEditMode}
                                onEditMode={setVerbEditMode}
                                selectedNote={verbSelectedNote}
                                onSelectNote={setVerbSelectedNote}
                                onNotesMutated={bumpTimeline}
                                onAuditionNote={auditionNote}
                                soundOn={verbSoundOn}
                                onSoundOn={on => {
                                    if (on) soundPreview.wake();
                                    setVerbSoundOn(on);
                                }}
                            />
                            <EmotionButtons fc={fc} />
                        </>
                    ) : (
                        <>
                            <BlendPanel
                                fc={fc}
                                blendOn={blendOn}
                                setBlendOn={setBlendOn}
                                staticOn={staticOn}
                                setStaticOn={setStaticOn}
                                autoSend={autoSend}
                                setAutoSend={setAutoSend}
                                markBlendDirty={markBlendDirty}
                                onBlendVaCommit={syncStaticSlidersFromBlendedParams}
                                onEmotionPointSelect={onEmotionPointSelect}
                            />
                            {blendOn && !staticOn ? <VerbButtons fc={fc} /> : null}
                        </>
                    )}
                </div>
                <div className="col-span-3">
                    {verbTimelineMode && verbEditMode === "audio" ? (
                        <NoteInspector
                            verbName={verbTimelineName}
                            tab={verbTab}
                            timelineRev={timelineRev}
                            selectedNote={verbSelectedNote}
                            onNotesMutated={bumpTimeline}
                            onSelectNote={setVerbSelectedNote}
                            onAudition={auditionNote}
                        />
                    ) : verbTimelineMode ? (
                        <KeyframeInspector
                            verbName={verbTimelineName}
                            tab={verbTab}
                            timelineRev={timelineRev}
                            renderedParams={verbLiveParams}
                            isPlaying={verbTimelinePlaying}
                            playheadMs={verbPlayheadMs}
                            selectedKeyframeIndex={verbSelectedKeyframe}
                            highlightFields={keyframeHighlightFields}
                            onTimelineMutated={bumpTimeline}
                            onSelectKeyframe={setVerbSelectedKeyframe}
                        />
                    ) : inspectorEmotion && inspectorParams && inspectorStrengths ? (
                        <EmotionPointInspector
                            fc={fc}
                            emotion={inspectorEmotion}
                            params={inspectorParams}
                            strengthParams={inspectorStrengths}
                            onParamsChange={next => setInspectorParams(next)}
                            onStrengthParamsChange={next => setInspectorStrengths(next)}
                        />
                    ) : (
                        <StaticModePanel
                            fc={fc}
                            expressions={expressions}
                            blendOn={blendOn}
                            setBlendOn={setBlendOn}
                            staticOn={staticOn}
                            setStaticOn={setStaticOn}
                            staticPreset={staticPreset}
                            setStaticPreset={setStaticPreset}
                            sliderSnap={sliderSnap}
                            setSliderSnap={setSliderSnap}
                            copyOut={copyOut}
                            refreshCopyOutput={refreshCopyOutput}
                        />
                    )}
                </div>
            </div>
        </div>
    );
}
