"use client";

import { useEffect, useState } from "react";
import Panel from "./atoms/Panel";
import { BRIDGE_BASE_CHANGE_EVENT, dashboardUrl } from "../../_lib/face-editor/bridge";

/**
 * Robot settings (display mode, arm movement on or off) used to be sent
 * from here to every robot at once. They are set per robot in the bridge's
 * own dashboard now, which also shows what each robot is set to. The old
 * routes (`POST /api/raw/config/*`) still work, for scripts. The face's
 * colours are not a robot's setting: they are part of the face config
 * (`colours`), and are drawn by every robot that runs it.
 */
export function SettingsPanel(): JSX.Element {
    const [href, setHref] = useState("");

    useEffect(() => {
        const update = () => setHref(dashboardUrl());
        update();
        window.addEventListener(BRIDGE_BASE_CHANGE_EVENT, update);
        return () => window.removeEventListener(BRIDGE_BASE_CHANGE_EVENT, update);
    }, []);

    return (
        <Panel className="flex flex-col gap-2">
            <h4 className="m-0 text-[0.72em] font-bold uppercase tracking-wide text-face-muted">Robot settings</h4>
            <p className="m-0 text-[0.72em] leading-snug text-face-muted">
                Display mode and arm movement are set for each robot in the bridge&apos;s dashboard, which shows
                what the robot is set to now.
            </p>
            <div>
                <a
                    href={href}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-block rounded border border-face-accent bg-face-panel px-3 py-1 text-[0.72em] text-face-accent no-underline hover:bg-face-panel-2"
                >
                    Open the dashboard
                </a>
            </div>
        </Panel>
    );
}
