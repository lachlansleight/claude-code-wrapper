"use client";

import { useEffect, useRef } from "react";
import type { LedRingState } from "../../_lib/face-engine/frameController";
import { LED_RING_COUNT } from "../../_lib/face-engine/ledRing";

/** Ring geometry in the 100×100 viewBox: the face hole fills radius 48. */
const RING_R = 49;
const RING_WIDTH = 2;
/** Angular gap between neighbouring LEDs, degrees. */
const GAP_DEG = 9;
/** Colour of an unlit LED: the old outline's grey (`face-border`). */
const UNLIT = "#2a3140";

/**
 * Point on the ring `turns` clockwise from the front. The ring is drawn as
 * seen from above with the robot's front at the bottom, so clockwise on
 * screen is clockwise on the robot.
 */
function ringPoint(turns: number): [number, number] {
    const a = Math.PI / 2 + turns * 2 * Math.PI;
    return [50 + RING_R * Math.cos(a), 50 + RING_R * Math.sin(a)];
}

function segmentPath(i: number): string {
    const half = 0.5 / LED_RING_COUNT - GAP_DEG / 2 / 360;
    const centre = i / LED_RING_COUNT;
    const [x0, y0] = ringPoint(centre - half);
    const [x1, y1] = ringPoint(centre + half);
    return `M ${x0.toFixed(3)} ${y0.toFixed(3)} A ${RING_R} ${RING_R} 0 0 1 ${x1.toFixed(3)} ${y1.toFixed(3)}`;
}

const SEGMENTS = Array.from({ length: LED_RING_COUNT }, (_, i) => segmentPath(i));

/** Linear 0..1 → sRGB 0..1 (gamma 2.2, the firmware's). */
function linearToSrgb(x: number): number {
    return Math.pow(Math.min(Math.max(x, 0), 1), 1 / 2.2);
}

const UNLIT_RGB = [0x2a, 0x31, 0x40] as const;

/**
 * The eight LEDs on sultana-bot-v4's base, drawn around the face preview.
 * Each frame it reads the ring from `read` and sets each segment's colour
 * directly (no React render per frame): the unlit grey plus the LED's light,
 * converted back from linear so it looks about as bright as the LED.
 */
export function LedRingOverlay({ read }: { read: () => LedRingState | null }) {
    const segRefs = useRef<(SVGPathElement | null)[]>([]);

    useEffect(() => {
        let raf = 0;
        const loop = () => {
            const st = read();
            if (st) {
                for (let i = 0; i < LED_RING_COUNT; ++i) {
                    const el = segRefs.current[i];
                    const led = st.leds[i];
                    if (!el || !led) continue;
                    const ch = (c: number) =>
                        Math.min(255, Math.round(UNLIT_RGB[c]! + 255 * linearToSrgb(led[c]!)));
                    el.setAttribute("stroke", `rgb(${ch(0)}, ${ch(1)}, ${ch(2)})`);
                }
            }
            raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);
        return () => cancelAnimationFrame(raf);
    }, [read]);

    return (
        <svg
            className="pointer-events-none absolute inset-0 h-full w-full"
            viewBox="0 0 100 100"
            aria-hidden
        >
            {SEGMENTS.map((d, i) => (
                <path
                    key={i}
                    ref={el => {
                        segRefs.current[i] = el;
                    }}
                    d={d}
                    fill="none"
                    stroke={UNLIT}
                    strokeWidth={RING_WIDTH}
                />
            ))}
        </svg>
    );
}
