"use client";

import { SettingsPanel } from "../face-editor/SettingsPanel";
import { BridgeFeed } from "./BridgeFeed";
import { RobotControls } from "./RobotControls";
import { SimulatedAgent } from "./SimulatedAgent";

/**
 * /control: drive the robot (and the Sultana app) through the bridge, and
 * watch everything the bridge broadcasts. Same grid as the editor's pages,
 * with the feed taking the main and right columns.
 */
export function ControlView(): JSX.Element {
    return (
        <div className="mx-auto max-w-[1600px] px-4 py-0 text-face-text">
            <div className="grid grid-cols-1 items-start gap-0 min-[881px]:grid-cols-12">
                <div className="col-span-3">
                    <SimulatedAgent />
                    <RobotControls />
                    <SettingsPanel />
                </div>
                <div className="col-span-9 flex h-[calc(100vh-4rem)] min-h-[24rem] flex-col min-[881px]:sticky min-[881px]:top-0">
                    <BridgeFeed />
                </div>
            </div>
        </div>
    );
}
