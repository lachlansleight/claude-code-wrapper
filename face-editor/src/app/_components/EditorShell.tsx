"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { modeForPath } from "../_lib/face-editor/editorPages";
import { ControlView } from "./control/ControlView";
import { HomeView } from "./home/HomeView";
import { EditorHeader } from "./EditorHeader";
import { FaceSimulator } from "./face-editor/FaceSimulator";

/**
 * The layout every page shares. One `FaceSimulator` stays mounted across
 * pages, so unsaved edits survive moving between them; the URL picks what it
 * shows. On / and /control it's hidden (still mounted) and the home or
 * control view shows instead.
 */
export function EditorShell({ children }: { children: ReactNode }): JSX.Element {
    const mode = modeForPath(usePathname());

    return (
        <>
            <EditorHeader />
            <div className={mode === "home" || mode === "control" ? "hidden" : undefined}>
                <FaceSimulator />
            </div>
            {mode === "home" ? <HomeView /> : null}
            {mode === "control" ? <ControlView /> : null}
            {children}
        </>
    );
}
