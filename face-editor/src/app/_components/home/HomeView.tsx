"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Expression } from "../../_lib/face-engine/FACE_CONFIG_DATA";
import type { FaceConfigState } from "../../_lib/face-engine/faceConfigState";
import { cloneFaceConfigState } from "../../_lib/face-engine/mutableFaceConfig";
import {
    createFrameController,
    type FrameController,
} from "../../_lib/face-engine/frameController";
import { bridgeSocketUrl } from "../../_lib/face-editor/bridge";
import { LiveBehaviour } from "../../_lib/face-editor/liveBehaviour";
import { RobotFigure, setArmAngle } from "./RobotFigure";

/**
 * One pass of a pretend agent turn, looped. Overlays play once and fall back
 * to no verb; the rest hold until the next step.
 */
const SCRIPT: { verb: string | null; ms: number; overlay?: boolean }[] = [
    { verb: "VerbWaking", ms: 1500, overlay: true },
    { verb: "VerbThinking", ms: 3500 },
    { verb: "VerbReading", ms: 4500 },
    { verb: "VerbThinking", ms: 2000 },
    { verb: "VerbWriting", ms: 5000 },
    { verb: "VerbExecuting", ms: 4000 },
    { verb: "VerbStraining", ms: 3500 },
    { verb: "VerbThinking", ms: 2000 },
    { verb: "VerbCelebrating", ms: 3000, overlay: true },
    { verb: null, ms: 7000 },
    { verb: "VerbAttractingAttention", ms: 1500, overlay: true },
    { verb: null, ms: 4000 },
    { verb: "VerbSleeping", ms: 6000 },
];

/** With no agent events for this long, go back to the demo loop. */
const IDLE_BACK_TO_DEMO_MS = 60_000;

/** sultana-bot-v4's arm motor top speed, as the Mac app animates it. */
const ARM_DEGREES_PER_SECOND = 360;

/** A slow, never-repeating-looking wander over valence (−1…1) and activation (0…1). */
function moodAt(seconds: number): { v: number; a: number } {
    const v = 0.8 * Math.sin(seconds / 9) + 0.2 * Math.sin(seconds / 3.7);
    const a = 0.5 + 0.35 * Math.sin(seconds / 13 + 1) + 0.12 * Math.sin(seconds / 4.3);
    return { v, a: Math.max(0, Math.min(1, a)) };
}

function verbLabel(verb: string | null): string {
    if (!verb) return "Idle";
    const words = verb.replace(/^Verb/, "").replace(/([a-z])([A-Z])/g, "$1 $2");
    return words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();
}

function emotionLabel(name: string): string {
    return name.charAt(0).toUpperCase() + name.slice(1);
}

interface Readout {
    verb: string;
    v: number;
    a: number;
    emotion: string;
    /** The agent being mirrored, or null for the demo loop. */
    source: string | null;
}

/**
 * The landing page, with no controls: Sultana acting out a looping turn,
 * until an agent sends events through the bridge; then she mirrors that
 * agent, and goes back to the loop after a minute without events.
 */
export function HomeView(): JSX.Element {
    const [faceConfig, setFaceConfig] = useState<FaceConfigState | null>(null);

    useEffect(() => {
        let cancelled = false;
        void fetch("/api/loadFaceConfig")
            .then(res => res.json())
            .then((body: { ok: true; config: FaceConfigState } | { ok: false }) => {
                if (!cancelled && body.ok) setFaceConfig(body.config);
            })
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, []);

    const fc = useMemo(
        () =>
            faceConfig
                ? createFrameController({
                      faceConfig: cloneFaceConfigState(faceConfig),
                      armOverlay: false,
                  })
                : null,
        [faceConfig]
    );

    return (
        <main className="flex min-h-[calc(100vh-4rem)] flex-col items-center justify-center gap-10 bg-[radial-gradient(ellipse_at_center,rgba(110,168,255,0.07),transparent_60%)] px-4 py-8 text-face-text">
            {fc ? <LiveRobot fc={fc} /> : <p className="text-face-muted">Waking Sultana…</p>}
        </main>
    );
}

function LiveRobot({ fc }: { fc: FrameController }): JSX.Element {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const rightArmRef = useRef<SVGGElement>(null);
    const leftArmRef = useRef<SVGGElement>(null);
    const verbRef = useRef<string | null>(null);
    const sourceRef = useRef<string | null>(null);
    const [readout, setReadout] = useState<Readout | null>(null);

    // The face, the arms and whichever is driving them: the demo loop, or a
    // live agent through the bridge. Per frame this only writes to the engine
    // and the DOM (a setState per frame would stall page navigation).
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        fc.setBlendMode(true);
        fc.start(canvas);

        const known = new Set(fc.expressions());
        const steps = SCRIPT.filter(s => s.verb === null || known.has(s.verb));
        const exprFor = (verb: string | null) =>
            verb && known.has(verb) ? (fc.expressionIndex(verb) as Expression) : null;

        let live: LiveBehaviour | null = null;
        let lastEventAt = 0;
        let shownVerb: string | null | undefined;
        let demoT0 = performance.now();
        let demoTimer = 0;
        let step = 0;

        const playStep = () => {
            const s = steps[step % steps.length]!;
            verbRef.current = s.verb;
            const expr = exprFor(s.verb);
            if (expr !== null && s.overlay) fc.fireBlendVerbTransient(expr, s.ms, null);
            else fc.setBlendVerbPreview(expr);
            step += 1;
            demoTimer = window.setTimeout(playStep, s.ms);
        };
        const startDemo = () => {
            live = null;
            sourceRef.current = null;
            demoT0 = performance.now();
            step = 0;
            playStep();
        };
        const goLive = () => {
            window.clearTimeout(demoTimer);
            live = new LiveBehaviour(fc.blendVA());
            shownVerb = undefined;
        };

        // The bridge's feed. Any agent event takes over from the demo.
        let ws: WebSocket | null = null;
        let retry = 0;
        let closed = false;
        const connect = () => {
            void bridgeSocketUrl().then(open, () => undefined);
        };
        const open = (url: string) => {
            if (closed) return;
            try {
                ws = new WebSocket(url);
            } catch {
                return;
            }
            ws.onmessage = msg => {
                let frame: { type?: string; agent?: unknown };
                try {
                    frame = JSON.parse(String(msg.data));
                } catch {
                    return;
                }
                const now = performance.now();
                if (frame.type === "agent_event") {
                    lastEventAt = now;
                    sourceRef.current = typeof frame.agent === "string" ? frame.agent : "agent";
                    if (!live) goLive();
                }
                live?.onFrame(frame, now);
            };
            ws.onclose = () => {
                live?.onDisconnect();
                if (!closed) retry = window.setTimeout(connect, 2000);
            };
        };
        connect();
        startDemo();

        let drawnArm = fc.armOffsetDeg();
        let last = performance.now();
        let raf = 0;
        const frame = (now: number) => {
            const dt = now - last;
            last = now;
            if (live && now - lastEventAt > IDLE_BACK_TO_DEMO_MS) startDemo();
            if (live) {
                live.tick(now, dt);
                const point = live.point();
                fc.setBlendVA(point.v, point.a);
                const verb = live.effectiveVerb(now);
                if (verb !== shownVerb) {
                    fc.setBlendVerbPreview(exprFor(verb));
                    shownVerb = verb;
                    verbRef.current = verb;
                }
            } else {
                const mood = moodAt((now - demoT0) / 1000);
                fc.setBlendVA(mood.v, mood.a);
            }
            const maxStep = (ARM_DEGREES_PER_SECOND * dt) / 1000;
            drawnArm += Math.max(-maxStep, Math.min(maxStep, fc.armOffsetDeg() - drawnArm));
            setArmAngle(rightArmRef.current, leftArmRef.current, drawnArm);
            raf = requestAnimationFrame(frame);
        };
        raf = requestAnimationFrame(frame);

        return () => {
            closed = true;
            cancelAnimationFrame(raf);
            window.clearTimeout(demoTimer);
            window.clearTimeout(retry);
            ws?.close();
            fc.setBlendVerbPreview(null);
            fc.stop();
        };
    }, [fc]);

    // The readout, a few times a second.
    useEffect(() => {
        const update = () => {
            const { v, a } = fc.blendVA();
            let nearest = "";
            let best = Infinity;
            for (const anchor of fc.emotionTriangulation().anchors) {
                const d = (anchor.v - v) ** 2 + (anchor.a - a) ** 2;
                if (d < best) {
                    best = d;
                    nearest = anchor.emotion;
                }
            }
            setReadout({
                verb: verbLabel(verbRef.current),
                v,
                a,
                emotion: emotionLabel(nearest),
                source: sourceRef.current,
            });
        };
        update();
        const id = window.setInterval(update, 250);
        return () => window.clearInterval(id);
    }, [fc]);

    return (
        <>
            <div className="w-[min(92vw,680px,calc((100vh-15rem)*312/254))]">
                <RobotFigure
                    canvasRef={canvasRef}
                    rightArmRef={rightArmRef}
                    leftArmRef={leftArmRef}
                />
            </div>
            {readout ? <ReadoutBar readout={readout} /> : null}
        </>
    );
}

function ReadoutBar({ readout }: { readout: Readout }): JSX.Element {
    return (
        <div className="flex w-full max-w-[680px] flex-col items-center gap-5">
            <div className="flex items-center gap-2 text-[0.72rem] uppercase tracking-[0.18em] text-face-muted">
                <span
                    className={`h-2 w-2 rounded-full ${readout.source ? "bg-face-good" : "bg-face-border"}`}
                />
                {readout.source ? `Live · ${readout.source}` : "Demo"}
            </div>
            <div className="grid w-full grid-cols-2 gap-x-8 gap-y-5 sm:grid-cols-4">
                <Stat label="Doing">{readout.verb}</Stat>
                <Stat label="Feeling">{readout.emotion}</Stat>
                <Stat label="Valence">
                    <Meter value={(readout.v + 1) / 2} centred />
                    <span className="font-mono text-sm">
                        {readout.v >= 0 ? "+" : "−"}
                        {Math.abs(readout.v).toFixed(2)}
                    </span>
                </Stat>
                <Stat label="Activation">
                    <Meter value={readout.a} />
                    <span className="font-mono text-sm">{readout.a.toFixed(2)}</span>
                </Stat>
            </div>
        </div>
    );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }): JSX.Element {
    return (
        <div className="flex flex-col items-center gap-1.5">
            <span className="text-[0.68rem] font-semibold uppercase tracking-[0.18em] text-face-muted">
                {label}
            </span>
            <div className="flex min-h-[1.75rem] w-full flex-col items-center justify-center gap-1 text-lg font-medium">
                {children}
            </div>
        </div>
    );
}

/** A thin bar; `centred` draws from the middle (for valence, −1…1). */
function Meter({ value, centred = false }: { value: number; centred?: boolean }): JSX.Element {
    const v = Math.max(0, Math.min(1, value));
    const left = centred ? Math.min(v, 0.5) : 0;
    const width = centred ? Math.abs(v - 0.5) : v;
    return (
        <div className="relative h-1.5 w-28 overflow-hidden rounded-full bg-face-panel-2">
            {centred ? <div className="absolute inset-y-0 left-1/2 w-px bg-face-border" /> : null}
            <div
                className="absolute inset-y-0 rounded-full bg-face-accent transition-[left,width] duration-200"
                style={{ left: `${left * 100}%`, width: `${width * 100}%` }}
            />
        </div>
    );
}
