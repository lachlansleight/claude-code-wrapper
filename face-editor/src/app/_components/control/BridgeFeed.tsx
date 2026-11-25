"use client";

import { useEffect, useRef, useState } from "react";
import { BRIDGE_BASE_CHANGE_EVENT, bridgeSocketUrl, getBridgeJson } from "../../_lib/face-editor/bridge";
import Panel from "../face-editor/atoms/Panel";
import { Btn } from "./ui";

type Frame = { type?: string; [key: string]: unknown };

interface FeedEntry {
    id: number;
    at: number;
    frame: Frame;
}

interface ActivityRef {
    kind?: string;
    tool?: string;
    summary?: string;
}

interface Pending {
    request_id: string;
    description?: string;
    activity?: ActivityRef;
}

const MAX_ENTRIES = 500;

function clip(s: unknown, n = 140): string {
    const text = typeof s === "string" ? s.replace(/\s+/g, " ").trim() : "";
    return text.length > n ? text.slice(0, n - 1) + "…" : text;
}

function time(at: number): string {
    const d = new Date(at);
    return d.toLocaleTimeString(undefined, { hour12: false }) + "." + String(d.getMilliseconds()).padStart(3, "0");
}

function activityText(a: unknown): string {
    const act = (a ?? {}) as ActivityRef;
    return [act.tool, clip(act.summary, 100)].filter(Boolean).join(" ");
}

/** One-line description of an `agent_event`'s event. */
function eventDetail(ev: Frame): string {
    switch (ev.kind) {
        case "activity.started":
            return activityText(ev.activity);
        case "activity.finished":
        case "activity.failed": {
            const ms = typeof ev.duration_ms === "number" ? ` (${Math.round(ev.duration_ms)} ms)` : "";
            return activityText(ev.activity) + ms + (ev.error_message ? ` — ${clip(ev.error_message, 80)}` : "");
        }
        case "turn.started":
            return clip(ev.prompt);
        case "turn.ended":
            return [ev.cause, ev.error].filter(Boolean).join(" ");
        case "message.user":
        case "message.assistant":
        case "thinking":
            return clip(ev.text);
        case "permission.requested":
            return clip(ev.description) || activityText(ev.activity);
        case "permission.resolved":
            return String(ev.decision ?? "");
        case "session.started":
            return String(ev.cause ?? "");
        case "todo.updated":
            return Array.isArray(ev.todos) ? `${ev.todos.length} items` : "";
        default:
            return clip(ev.message ?? ev.text ?? "");
    }
}

function describeFrame(frame: Frame): { tone: string; head: string; body: string } {
    if (frame.type === "agent_event") {
        const ev = (frame.event ?? {}) as Frame;
        const raw = typeof frame.session_id === "string" ? frame.session_id : "";
        const sid = raw.length > 12 ? "…" + raw.slice(-6) : raw;
        return {
            tone: String(ev.kind).startsWith("permission") ? "text-amber-200" : "text-face-text",
            head: `${frame.agent ?? "?"} ${sid} ${ev.kind}`,
            body: eventDetail(ev),
        };
    }
    const rest = { ...frame };
    delete rest.type;
    return { tone: "text-face-accent", head: String(frame.type ?? "frame"), body: clip(JSON.stringify(rest), 160) };
}

/**
 * Everything the bridge broadcasts over its WebSocket: agent events, raw
 * commands, permission requests. Read-only; reconnects every 2 s when the
 * bridge goes away.
 */
export function BridgeFeed(): JSX.Element {
    const [entries, setEntries] = useState<FeedEntry[]>([]);
    const [status, setStatus] = useState("connecting");
    const [showRaw, setShowRaw] = useState(false);
    const [autoScroll, setAutoScroll] = useState(true);
    const [pending, setPending] = useState<Pending[]>([]);
    const listRef = useRef<HTMLDivElement>(null);
    const nextId = useRef(0);
    const [base, setBase] = useState(0);

    useEffect(() => {
        const onChange = () => setBase(n => n + 1);
        window.addEventListener(BRIDGE_BASE_CHANGE_EVENT, onChange);
        return () => window.removeEventListener(BRIDGE_BASE_CHANGE_EVENT, onChange);
    }, []);

    useEffect(() => {
        let ws: WebSocket | null = null;
        let retry: number | undefined;
        let closed = false;

        const addPending = (p: Pending) =>
            setPending(cur => (cur.some(x => x.request_id === p.request_id) ? cur : [...cur, p]));
        const removePending = (id: unknown) => setPending(cur => cur.filter(x => x.request_id !== id));

        const onFrame = (frame: Frame) => {
            setEntries(cur => {
                const next = [...cur, { id: nextId.current++, at: Date.now(), frame }];
                return next.length > MAX_ENTRIES ? next.slice(next.length - MAX_ENTRIES) : next;
            });
            if (frame.type === "permission_request") addPending(frame as unknown as Pending);
            if (frame.type === "permission_resolved") removePending(frame.request_id);
            if (frame.type === "agent_event") {
                const ev = (frame.event ?? {}) as Frame;
                if (ev.kind === "permission.requested") addPending(ev as unknown as Pending);
                if (ev.kind === "permission.resolved") removePending(ev.request_id);
            }
        };

        const connect = () => {
            setStatus("connecting");
            void getBridgeJson<Pending[]>("/api/permissions").then(list => {
                if (!closed && list) setPending(list);
            });
            void bridgeSocketUrl().then(open, () => setStatus("bad bridge address"));
        };

        const open = (url: string) => {
            if (closed) return;
            try {
                ws = new WebSocket(url);
            } catch {
                setStatus("bad bridge address");
                return;
            }
            ws.onopen = () => setStatus("connected");
            ws.onmessage = msg => {
                try {
                    onFrame(JSON.parse(String(msg.data)) as Frame);
                } catch {
                    onFrame({ type: "text", text: String(msg.data) });
                }
            };
            ws.onclose = ev => {
                if (closed) return;
                setStatus(ev.code === 4401 || ev.code === 1006 ? "disconnected (bridge down or token rejected)" : "disconnected");
                retry = window.setTimeout(connect, 2000);
            };
        };

        setEntries([]);
        setPending([]);
        connect();
        return () => {
            closed = true;
            window.clearTimeout(retry);
            ws?.close();
        };
    }, [base]);

    useEffect(() => {
        if (autoScroll && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
    }, [entries, autoScroll, showRaw]);

    return (
        <Panel className="flex min-h-0 flex-1 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-3">
                <h2 className="m-0 text-[0.72em] font-bold uppercase tracking-wide text-face-muted">Bridge feed</h2>
                <span className={`text-[0.75rem] ${status === "connected" ? "text-face-good" : "text-face-bad"}`}>
                    {status}
                </span>
                <span className="flex-1" />
                <label className="flex items-center gap-1 text-[0.75rem] text-face-muted">
                    <input type="checkbox" checked={showRaw} onChange={e => setShowRaw(e.target.checked)} /> Raw JSON
                </label>
                <label className="flex items-center gap-1 text-[0.75rem] text-face-muted">
                    <input type="checkbox" checked={autoScroll} onChange={e => setAutoScroll(e.target.checked)} />{" "}
                    Auto-scroll
                </label>
                <Btn onClick={() => setEntries([])}>Clear</Btn>
            </div>

            {pending.length > 0 ? (
                <div className="border border-amber-500/50 px-2 py-1.5 text-[0.75rem]">
                    <div className="mb-1 font-bold text-amber-200">Waiting for permission</div>
                    {pending.map(p => (
                        <div key={p.request_id} className="font-mono text-face-text">
                            {p.request_id} — {clip(p.description) || activityText(p.activity) || "no description"}
                        </div>
                    ))}
                    <div className="mt-1 text-face-muted">
                        Answer real requests in the agent itself; the bridge can&apos;t. Simulated ones have Allow
                        and Deny under Simulated agent.
                    </div>
                </div>
            ) : null}

            <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto bg-face-canvas px-2 py-1 font-mono text-[0.72rem]">
                {entries.length === 0 ? (
                    <div className="text-face-muted">Nothing yet. Frames appear here as the bridge broadcasts them.</div>
                ) : (
                    entries.map(entry => {
                        const d = describeFrame(entry.frame);
                        return (
                            <div key={entry.id} className="border-b border-face-border/40 py-0.5">
                                <span className="text-face-muted">{time(entry.at)} </span>
                                <span className={d.tone}>{d.head}</span>
                                {d.body ? <span className="text-face-muted"> {d.body}</span> : null}
                                {showRaw ? (
                                    <pre className="m-0 whitespace-pre-wrap break-all text-face-muted">
                                        {JSON.stringify(entry.frame, null, 2)}
                                    </pre>
                                ) : null}
                            </div>
                        );
                    })
                )}
            </div>
        </Panel>
    );
}
