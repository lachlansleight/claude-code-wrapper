"use client";

import type { RefObject } from "react";
import type { LedRingState } from "../../_lib/face-engine/frameController";
import { LedRingOverlay } from "./LedRingOverlay";

export function FaceStage({
    canvasRef,
    currentExpr,
    armDeg,
    fps,
    ledRing,
}: {
    canvasRef: RefObject<HTMLCanvasElement>;
    currentExpr: string;
    armDeg: string;
    fps: string;
    /** The base's LED ring, drawn around the face; omit for a plain outline. */
    ledRing?: () => LedRingState | null;
}) {
    return (
        <div className="flex flex-col items-center gap-2 pt-[16px]">
            <div className="relative aspect-square w-full max-w-[360px]">
                <canvas
                    ref={canvasRef}
                    className={
                        ledRing
                            ? "absolute inset-[2%] h-[96%] w-[96%] rounded-full bg-face-hole [image-rendering:pixelated]"
                            : "h-full w-full rounded-full border-4 border-face-border bg-face-hole [image-rendering:pixelated]"
                    }
                    width={360}
                    height={360}
                />
                {ledRing ? <LedRingOverlay read={ledRing} /> : null}
            </div>
            <div className="font-mono text-sm text-face-muted">
                <span className="text-face-good">{fps}</span>
            </div>
        </div>
    );
}
