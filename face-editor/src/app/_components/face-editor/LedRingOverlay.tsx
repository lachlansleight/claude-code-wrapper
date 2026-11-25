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

/**
 * The eight LEDs on sultana-bot-v4's base, drawn around the face preview.
 * Each frame it reads the ring from `read` and sets each lit segment's
 * colour and opacity directly (no React render per frame). An LED's level
 * is linear light, so it shows at level^(1/2.2), roughly how bright it looks.
 */
export function LedRingOverlay({ read }: { read: () => LedRingState | null }) {
    const litRefs = useRef<(SVGPathElement | null)[]>([]);

    useEffect(() => {
        let raf = 0;
        const loop = () => {
            const st = read();
            if (st) {
                const fill = `rgb(${st.r | 0}, ${st.g | 0}, ${st.b | 0})`;
                for (let i = 0; i < LED_RING_COUNT; ++i) {
                    const el = litRefs.current[i];
                    if (!el) continue;
                    const level = st.levels[i] ?? 0;
                    el.setAttribute("stroke", fill);
                    el.setAttribute("stroke-opacity", Math.pow(level, 1 / 2.2).toFixed(3));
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
                <path key={`u${i}`} d={d} fill="none" stroke={UNLIT} strokeWidth={RING_WIDTH} />
            ))}
            {SEGMENTS.map((d, i) => (
                <path
                    key={`l${i}`}
                    ref={el => {
                        litRefs.current[i] = el;
                    }}
                    d={d}
                    fill="none"
                    stroke={UNLIT}
                    strokeOpacity={0}
                    strokeWidth={RING_WIDTH}
                />
            ))}
        </svg>
    );
}
