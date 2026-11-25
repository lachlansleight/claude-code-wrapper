import type { ReactNode } from "react";
import { EditorShell } from "../_components/EditorShell";

/** All four pages share one editor; see EditorShell. */
export default function EditorLayout({ children }: { children: ReactNode }) {
    return <EditorShell>{children}</EditorShell>;
}
