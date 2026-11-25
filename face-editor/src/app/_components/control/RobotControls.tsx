"use client";

import { useState } from "react";
import { postRaw } from "../../_lib/face-editor/bridge";
import { Btn, INPUT_CLASS, Row, Section, describe } from "./ui";

/** A held-valence driver id the firmware doesn't use (it uses 1 for permission, 2 for straining). */
const MANUAL_DRIVER_ID = 9;

/** `Settings::NamedColor` indices; the face only draws with these two now. */
const FACE_COLOURS = [
    { index: 0, label: "Background", initial: "#000000" },
    { index: 1, label: "Foreground", initial: "#ffffff" },
] as const;

function hexToRgb(hex: string): { r: number; g: number; b: number } {
    const n = parseInt(hex.slice(1), 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function ArmSection(): JSX.Element {
    const [angle, setAngle] = useState(0);
    const [holdMs, setHoldMs] = useState(3000);
    const [status, setStatus] = useState<string | null>(null);

    const hold = async (a: number) => {
        const res = await postRaw("/api/raw/servo/hold", { angle: a, duration_ms: holdMs });
        setStatus(await describe(res, `arm ${a}° for ${holdMs} ms`));
    };

    return (
        <Section
            title="Arm position"
            hint="Holds the arm at an angle for a while, then hands it back to the face's own arm motion."
            status={status}
        >
            <Row>
                <input
                    type="range"
                    min={-90}
                    max={90}
                    step={0.5}
                    value={angle}
                    onChange={e => setAngle(Number(e.target.value))}
                    className="flex-1"
                />
                <input
                    type="number"
                    min={-90}
                    max={90}
                    step={0.5}
                    value={angle}
                    onChange={e => setAngle(Math.max(-90, Math.min(90, Number(e.target.value) || 0)))}
                    className={`${INPUT_CLASS} w-[4.5rem]`}
                />
                <span className="text-[0.75rem] text-face-muted">°</span>
            </Row>
            <Row>
                <label className="flex items-center gap-1 text-[0.75rem] text-face-muted">
                    hold
                    <input
                        type="number"
                        min={100}
                        step={100}
                        value={holdMs}
                        onChange={e => setHoldMs(Math.max(100, Number(e.target.value) || 100))}
                        className={`${INPUT_CLASS} w-20`}
                    />
                    ms
                </label>
                <Btn tone="accent" onClick={() => void hold(angle)}>
                    Move
                </Btn>
                <Btn
                    onClick={() => {
                        setAngle(0);
                        void hold(0);
                    }}
                >
                    Centre
                </Btn>
            </Row>
        </Section>
    );
}

function ColourSection(): JSX.Element {
    const [colours, setColours] = useState<string[]>(FACE_COLOURS.map(c => c.initial));
    const [status, setStatus] = useState<string | null>(null);

    const send = async (i: number) => {
        const { index, label } = FACE_COLOURS[i]!;
        const res = await postRaw("/api/raw/config/set-color", { color: index, ...hexToRgb(colours[i]!) });
        setStatus(await describe(res, `${label} ${colours[i]}`));
    };

    return (
        <Section title="Face colours" hint="The face's background and line colour." status={status}>
            <Row>
                {FACE_COLOURS.map((c, i) => (
                    <div key={c.index} className="flex items-center gap-1.5 text-[0.75rem] text-face-muted">
                        {c.label}
                        <input
                            type="color"
                            aria-label={c.label}
                            value={colours[i]}
                            onChange={e => setColours(cur => cur.map((v, j) => (j === i ? e.target.value : v)))}
                            className="h-6 w-8 cursor-pointer border border-face-border bg-face-panel"
                        />
                        <Btn onClick={() => void send(i)}>Send</Btn>
                    </div>
                ))}
            </Row>
        </Section>
    );
}

function EmotionSection(): JSX.Element {
    const [heldV, setHeldV] = useState(-0.6);
    const [holding, setHolding] = useState(false);
    const [status, setStatus] = useState<string | null>(null);

    const post = async (path: string, body: unknown, label: string) => {
        const res = await postRaw(path, body);
        setStatus(await describe(res, label));
        return res?.ok ?? false;
    };

    return (
        <Section
            title="Emotion drivers"
            hint="Nudge the mood, or hold valence toward a target the way an open permission prompt does. Set an exact point from the Emotions page's blend diagram."
            status={status}
        >
            <Row>
                <span className="w-16 text-[0.75rem] text-face-muted">valence</span>
                <Btn onClick={() => void post("/api/raw/emotion/modify-valence", { delta_v: -0.12 }, "valence −0.12")}>−</Btn>
                <Btn onClick={() => void post("/api/raw/emotion/modify-valence", { delta_v: 0.12 }, "valence +0.12")}>+</Btn>
                <span className="w-16 pl-2 text-[0.75rem] text-face-muted">arousal</span>
                <Btn onClick={() => void post("/api/raw/emotion/modify-arousal", { delta_a: -0.12 }, "arousal −0.12")}>−</Btn>
                <Btn onClick={() => void post("/api/raw/emotion/modify-arousal", { delta_a: 0.12 }, "arousal +0.12")}>+</Btn>
            </Row>
            <Row>
                <span className="text-[0.75rem] text-face-muted">hold valence at</span>
                <input
                    type="range"
                    min={-1}
                    max={1}
                    step={0.05}
                    value={heldV}
                    onChange={e => setHeldV(Number(e.target.value))}
                    className="w-28"
                />
                <span className="w-10 font-mono text-[0.75rem]">{heldV.toFixed(2)}</span>
                <Btn
                    tone="amber"
                    active={holding}
                    onClick={() =>
                        void post(
                            "/api/raw/emotion/held-target",
                            { driver_id: MANUAL_DRIVER_ID, target_v: heldV },
                            `hold valence ${heldV.toFixed(2)}`
                        ).then(ok => ok && setHolding(true))
                    }
                >
                    Hold
                </Btn>
                <Btn
                    disabled={!holding}
                    onClick={() =>
                        void post("/api/raw/emotion/release-held", { driver_id: MANUAL_DRIVER_ID }, "release hold").then(
                            ok => ok && setHolding(false)
                        )
                    }
                >
                    Release
                </Btn>
            </Row>
        </Section>
    );
}

function BroadcastSection(): JSX.Element {
    const [text, setText] = useState('{ "type": "startVerb", "verb": "reading" }');
    const [status, setStatus] = useState<string | null>(null);

    const send = async () => {
        let body: unknown;
        try {
            body = JSON.parse(text);
        } catch (e) {
            setStatus(`not JSON: ${e instanceof Error ? e.message : String(e)}`);
            return;
        }
        const res = await postRaw("/api/raw/broadcast", body);
        setStatus(await describe(res, "broadcast"));
    };

    return (
        <Section
            title="Custom broadcast"
            hint="Any JSON object, sent as-is to every WebSocket client (the robot, the app, this page's feed)."
            status={status}
        >
            <textarea
                value={text}
                onChange={e => setText(e.target.value)}
                rows={3}
                spellCheck={false}
                className={`${INPUT_CLASS} resize-y`}
            />
            <Row>
                <Btn tone="accent" onClick={() => void send()}>
                    Send
                </Btn>
            </Row>
        </Section>
    );
}

export function RobotControls(): JSX.Element {
    return (
        <>
            <ArmSection />
            <EmotionSection />
            <ColourSection />
            <BroadcastSection />
        </>
    );
}
