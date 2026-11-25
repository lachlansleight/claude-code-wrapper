"use client";

import type { RefObject } from "react";

/*
 * Sultana drawn as the Mac app draws it (sultana-app/macos/SultanaDock/RobotWindow.swift,
 * `RobotLayout`), with its default colours. Units are the Figma frame's design
 * points relative to the body's centre, with y pointing down here (the app's
 * y points up, so its y values are negated).
 */

const VIEW = { x: -156, y: -118, width: 312, height: 254 };
const BODY_DIAMETER = 215.5;
const FACE_DIAMETER = 199.84;
const FACE_BORDER = 4;
const SCREEN_DIAMETER = FACE_DIAMETER - 2 * FACE_BORDER;
const BODY_COLOUR = "#FFFFFF";
const FACE_BORDER_COLOUR = "#EEEEEE";
const ARM_COLOUR = "#8EE270";

/** The right arm's outline ("Vector 31"), in its own 88.74 × 23.15 box. */
const ARM_PATH =
    "M83.7439 0H0V23.1544L84.3906 12.1452C86.8809 11.8203 88.7439 9.69863 88.7439 7.18723V5C88.7439 2.23858 86.5053 0 83.7439 0Z";
/** Top-left of the right arm's box, and the pivot it swings about. */
const ARM_BOX = { x: 58.2646, y: -23.1544 };
export const ARM_PIVOT = { x: 99.75, y: -14.28 };

/** Where the screen disc sits in the figure, as percentages, for the face canvas. */
const SCREEN_BOX = {
    left: ((-VIEW.x - SCREEN_DIAMETER / 2) / VIEW.width) * 100,
    top: ((-VIEW.y - SCREEN_DIAMETER / 2) / VIEW.height) * 100,
    width: (SCREEN_DIAMETER / VIEW.width) * 100,
};

/** Rotate the drawn arms; a positive angle raises them, as on the robot. */
export function setArmAngle(right: SVGGElement | null, left: SVGGElement | null, degrees: number): void {
    right?.setAttribute("transform", `rotate(${-degrees} ${ARM_PIVOT.x} ${ARM_PIVOT.y})`);
    left?.setAttribute("transform", `rotate(${degrees} ${-ARM_PIVOT.x} ${ARM_PIVOT.y})`);
}

export function RobotFigure({
    canvasRef,
    rightArmRef,
    leftArmRef,
}: {
    canvasRef: RefObject<HTMLCanvasElement>;
    rightArmRef: RefObject<SVGGElement>;
    leftArmRef: RefObject<SVGGElement>;
}): JSX.Element {
    return (
        <div className="relative w-full" style={{ aspectRatio: `${VIEW.width} / ${VIEW.height}` }}>
            <svg
                viewBox={`${VIEW.x} ${VIEW.y} ${VIEW.width} ${VIEW.height}`}
                className="absolute inset-0 h-full w-full"
                aria-hidden
            >
                <defs>
                    <radialGradient id="sultana-body">
                        <stop offset={0} stopColor={BODY_COLOUR} />
                        <stop offset={0.94231} stopColor={BODY_COLOUR} />
                        <stop offset={0.97115} stopColor="rgb(224,224,224)" />
                        <stop offset={1} stopColor="rgb(192,192,192)" />
                    </radialGradient>
                    <radialGradient id="sultana-contact">
                        <stop offset={0} stopColor="#000" stopOpacity={1} />
                        <stop offset={1} stopColor="#000" stopOpacity={0} />
                    </radialGradient>
                    <filter id="sultana-contact-blur" x="-20%" y="-60%" width="140%" height="220%">
                        <feGaussianBlur stdDeviation={4.85} />
                    </filter>
                    <filter id="sultana-drop" x="-20%" y="-20%" width="140%" height="140%">
                        <feDropShadow dx={0} dy={3} stdDeviation={2.5} floodColor="#000" floodOpacity={0.3} />
                    </filter>
                </defs>

                {/* Contact shadow on the "ground"; the body hides its upper half. */}
                <ellipse
                    cx={0}
                    cy={100.22}
                    rx={206.129 / 2}
                    ry={41.87 / 2}
                    fill="url(#sultana-contact)"
                    filter="url(#sultana-contact-blur)"
                />

                <circle r={BODY_DIAMETER / 2} fill="url(#sultana-body)" filter="url(#sultana-drop)" />

                <g ref={rightArmRef} filter="url(#sultana-drop)">
                    <path d={ARM_PATH} fill={ARM_COLOUR} transform={`translate(${ARM_BOX.x} ${ARM_BOX.y})`} />
                </g>
                <g ref={leftArmRef} filter="url(#sultana-drop)">
                    <path
                        d={ARM_PATH}
                        fill={ARM_COLOUR}
                        transform={`translate(${-ARM_BOX.x} ${ARM_BOX.y}) scale(-1 1)`}
                    />
                </g>

                {/* The face: the screen inside a thin border, in front of the arms' roots. */}
                <circle
                    r={(FACE_DIAMETER - FACE_BORDER) / 2}
                    fill="#000"
                    stroke={FACE_BORDER_COLOUR}
                    strokeWidth={FACE_BORDER}
                />
            </svg>
            <canvas
                ref={canvasRef}
                width={480}
                height={480}
                className="absolute aspect-square rounded-full"
                style={{ left: `${SCREEN_BOX.left}%`, top: `${SCREEN_BOX.top}%`, width: `${SCREEN_BOX.width}%` }}
            />
        </div>
    );
}
