"use client";

import { useEffect, useState } from "react";
import { bridgeBase, bridgeToken, getBridgeJson, setBridgeBase } from "../../_lib/face-editor/bridge";
import { Btn, INPUT_CLASS } from "./ui";

interface Health {
    ok: boolean;
    version: string;
    uptime_seconds: number;
}

interface ClientInfo {
    client_id: string;
    address: string;
    user_agent: string;
    connected_at: number;
}

/** Name a WebSocket client from its User-Agent. */
function clientLabel(c: ClientInfo): string {
    const ua = c.user_agent.toLowerCase();
    if (ua.includes("arduino")) return `robot ${c.address.replace(/^::ffff:/, "")}`;
    if (ua.includes("sultana")) return "Sultana app";
    if (ua.includes("mozilla")) return "browser";
    if (ua.includes("node")) return "node script";
    return c.user_agent || "unknown";
}

/**
 * Bridge address (shared with the editor's other pages), whether a token is
 * set, and who is connected. Polls every 3 s.
 */
export function BridgeStatus({ onBaseChange }: { onBaseChange: (base: string) => void }): JSX.Element {
    const [draft, setDraft] = useState("");
    const [health, setHealth] = useState<Health | null>(null);
    const [clients, setClients] = useState<ClientInfo[] | null>(null);
    const [rev, setRev] = useState(0);
    const hasToken = bridgeToken() !== "";

    useEffect(() => setDraft(bridgeBase()), []);

    useEffect(() => {
        let cancelled = false;
        const poll = async () => {
            const [h, c] = await Promise.all([
                getBridgeJson<Health>("/api/health"),
                getBridgeJson<{ clients: ClientInfo[] }>("/api/clients"),
            ]);
            if (cancelled) return;
            setHealth(h);
            setClients(c?.clients ?? null);
        };
        void poll();
        const id = window.setInterval(poll, 3000);
        return () => {
            cancelled = true;
            window.clearInterval(id);
        };
    }, [rev]);

    const apply = () => {
        const base = setBridgeBase(draft);
        setDraft(base);
        setRev(r => r + 1);
        onBaseChange(base);
    };

    return (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.78rem]">
            <label className="flex items-center gap-2 text-face-muted">
                Bridge
                <input
                    className={`${INPUT_CLASS} w-56`}
                    value={draft}
                    onChange={e => setDraft(e.target.value)}
                    onKeyDown={e => {
                        if (e.key === "Enter") apply();
                    }}
                />
            </label>
            <Btn onClick={apply}>Use</Btn>
            <span className={health ? "text-face-good" : "text-face-bad"}>
                {health ? `● online, v${health.version}` : "● unreachable"}
            </span>
            {hasToken ? (
                clients ? (
                    <span className="text-face-muted">
                        connected:{" "}
                        {clients.length === 0 ? "nobody" : clients.map(clientLabel).join(", ")}
                    </span>
                ) : health ? (
                    <span className="text-face-bad">token rejected</span>
                ) : null
            ) : (
                <span className="text-face-bad">
                    no token: set NEXT_PUBLIC_BRIDGE_TOKEN in face-editor/.env and restart npm run dev
                </span>
            )}
        </div>
    );
}
