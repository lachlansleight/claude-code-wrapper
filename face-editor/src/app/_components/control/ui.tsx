"use client";

import type { ReactNode } from "react";
import Panel from "../face-editor/atoms/Panel";

const BTN_BASE =
    "rounded border bg-face-panel px-2.5 py-1 text-[0.78rem] font-inherit hover:bg-face-panel-2 disabled:pointer-events-none disabled:opacity-40";

const TONES = {
    plain: "border-face-border text-face-text",
    accent: "border-face-accent text-face-accent",
    good: "border-face-good/70 text-face-good",
    bad: "border-face-bad/70 text-face-bad",
    amber: "border-amber-500/70 text-amber-200",
} as const;

export function Btn({
    children,
    onClick,
    tone = "plain",
    active = false,
    disabled = false,
    title,
}: {
    children: ReactNode;
    onClick: () => void;
    tone?: keyof typeof TONES;
    active?: boolean;
    disabled?: boolean;
    title?: string;
}): JSX.Element {
    return (
        <button
            type="button"
            title={title}
            disabled={disabled}
            className={`${BTN_BASE} ${TONES[tone]}${active ? " bg-face-panel-2 font-semibold" : ""}`}
            onClick={onClick}
        >
            {children}
        </button>
    );
}

export function Section({
    title,
    hint,
    status,
    children,
}: {
    title: string;
    hint?: ReactNode;
    status?: string | null;
    children: ReactNode;
}): JSX.Element {
    return (
        <Panel className="flex flex-col gap-2">
            <h2 className="m-0 text-[0.72em] font-bold uppercase tracking-wide text-face-muted">{title}</h2>
            {hint ? <p className="m-0 text-[0.75rem] leading-snug text-face-muted">{hint}</p> : null}
            {children}
            {status ? <p className="m-0 font-mono text-[0.72rem] text-face-muted">{status}</p> : null}
        </Panel>
    );
}

export function Row({ children }: { children: ReactNode }): JSX.Element {
    return <div className="flex flex-wrap items-center gap-2">{children}</div>;
}

export const INPUT_CLASS =
    "rounded border border-face-border bg-face-panel px-2 py-1 font-mono text-[0.78rem] text-face-text outline-none focus:border-face-accent";

/** A one-line result for a bridge POST: "label → ok" or the HTTP error. */
export async function describe(res: Response | null, label: string): Promise<string> {
    if (!res) return `${label} → bridge unreachable`;
    if (res.ok) return `${label} → ok`;
    const text = await res.text().catch(() => "");
    return `${label} → HTTP ${res.status}${text ? `: ${text}` : ""}`;
}
