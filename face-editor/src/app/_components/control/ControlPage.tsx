"use client";

import Link from "next/link";
import { useState } from "react";
import { bridgeBase } from "../../_lib/face-editor/bridge";
import { BridgeFeed } from "./BridgeFeed";
import { BridgeStatus } from "./BridgeStatus";
import { RobotControls } from "./RobotControls";
import { SimulatedAgent } from "./SimulatedAgent";

/**
 * /control: drive the robot (and the Sultana app) through the bridge, and
 * watch everything the bridge broadcasts. The editor's own tabs cover
 * emotions, verbs, log replay, display mode and motors.
 */
export function ControlPage(): JSX.Element {
    const [base, setBase] = useState(() => bridgeBase());

    return (
        <main className="flex h-screen flex-col bg-face-bg text-face-text">
            <header className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-face-border px-4 py-2">
                <Link href="/" className="text-[0.8rem] text-face-accent hover:underline">
                    ← Face editor
                </Link>
                <h1 className="m-0 text-base font-semibold">Bridge control</h1>
                <BridgeStatus onBaseChange={setBase} />
            </header>
            <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto p-3 lg:grid-cols-[minmax(340px,440px)_1fr] lg:overflow-hidden">
                <div className="min-h-0 lg:overflow-y-auto">
                    <SimulatedAgent />
                    <RobotControls />
                </div>
                <div className="flex min-h-[24rem] flex-col lg:min-h-0">
                    <BridgeFeed base={base} />
                </div>
            </div>
        </main>
    );
}
