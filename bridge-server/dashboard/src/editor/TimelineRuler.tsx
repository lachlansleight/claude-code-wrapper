import { useMemo } from "react";

/** Height of the ruler row above a verb's tracks. */
export const RULER_H = 24;
const TICK_MINOR_PX = 4;
const TICK_HALF_PX = 8;
const TICK_MAJOR_PX = 12;

/**
 * The verb timeline's ruler marks: a tick every 100 ms, taller on the half
 * second and the second, with the time in ms written on the seconds. Fills
 * its parent, which sets the width that `displayMs` spans.
 */
export function RulerTicks({ displayMs }: { displayMs: number }) {
    const ticks = useMemo(() => {
        const dm = Math.round(displayMs);
        const out: { t: number; kind: "minor" | "half" | "major" }[] = [];
        for (let t = 0; t <= dm; t += 100) {
            let kind: "minor" | "half" | "major" = "minor";
            if (t % 1000 === 0) kind = "major";
            else if (t % 500 === 0) kind = "half";
            out.push({ t, kind });
        }
        return out;
    }, [displayMs]);

    return (
        <>
            {ticks.map(({ t, kind }) => {
                const leftPct = (t / displayMs) * 100;
                const h =
                    kind === "major"
                        ? TICK_MAJOR_PX
                        : kind === "half"
                          ? TICK_HALF_PX
                          : TICK_MINOR_PX;
                const lineClass =
                    kind === "major"
                        ? "bg-face-muted"
                        : kind === "half"
                          ? "bg-face-border"
                          : "bg-face-border/70";
                return (
                    <div
                        key={t}
                        className="pointer-events-none absolute inset-y-0 w-0"
                        style={{
                            left: `${leftPct}%`,
                            transform: "translateX(-50%)",
                        }}
                    >
                        {kind === "major" || (kind === "half" && ticks.length < 20) ? (
                            <span className="absolute left-1/2 top-0 -translate-x-1/2 font-mono text-[10px] tabular-nums leading-none text-face-muted">
                                {t}
                            </span>
                        ) : null}
                        <div
                            className={`absolute bottom-0 left-1/2 w-px -translate-x-1/2 ${lineClass}`}
                            style={{ height: h }}
                        />
                    </div>
                );
            })}
        </>
    );
}
