"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { modeForPath } from "../_lib/face-editor/editorPages";
import { ControlView } from "./control/ControlView";
import { EditorHeader } from "./EditorHeader";
import { FaceSimulator } from "./face-editor/FaceSimulator";

/**
 * The layout every page shares. One `FaceSimulator` stays mounted across
 * pages, so unsaved edits survive moving between them; the URL picks what it
 * shows. On /control it's hidden (still mounted) and the control view shows.
 */
export function EditorShell({ children }: { children: ReactNode }): JSX.Element {
    const control = modeForPath(usePathname()) === "control";

    return (
        <>
            <EditorHeader />
            <div className={control ? "hidden" : undefined}>
                <FaceSimulator />
            </div>
            {control ? <ControlView /> : null}
            {children}
        </>
    );
}
