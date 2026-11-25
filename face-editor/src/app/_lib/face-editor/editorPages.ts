/** The editor's pages. Each URL selects one `FaceSimulator` mode. */

export type SimulatorPanelMode = "blend" | "verbTimeline" | "logReplay" | "control";

export const EDITOR_PAGES: { mode: SimulatorPanelMode; href: string; label: string }[] = [
    { mode: "blend", href: "/emotions", label: "Emotions" },
    { mode: "verbTimeline", href: "/verbs", label: "Verbs" },
    { mode: "logReplay", href: "/logs", label: "Logs" },
    { mode: "control", href: "/control", label: "Control" },
];

export function modeForPath(pathname: string | null): SimulatorPanelMode {
    return EDITOR_PAGES.find(p => pathname?.startsWith(p.href))?.mode ?? "blend";
}

export function pathForMode(mode: SimulatorPanelMode): string {
    return EDITOR_PAGES.find(p => p.mode === mode)!.href;
}
