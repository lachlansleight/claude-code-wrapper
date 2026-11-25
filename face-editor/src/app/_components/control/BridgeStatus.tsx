"use client";

import { useEffect, useState } from "react";
import {
    bridgeConnection,
    bridgeToken,
    getBridgeJson,
    setBridgeConnection,
} from "../../_lib/face-editor/bridge";
import { Btn, INPUT_CLASS } from "./ui";

interface Health {
    ok: boolean;
    version: string;
    uptime_seconds: number;
    /** `hosted` for a bridge with accounts and many buses; absent on old bridges. */
    mode?: "local" | "hosted";
}

interface ClientInfo {
    client_id: string;
    address: string;
    user_agent: string;
    connected_at: number;
    /** What the device says about itself, if it does. */
    state?: { name?: string };
}

interface Bus {
    id: string;
    name: string;
}

/** Name a WebSocket client: by what it calls itself, else from its User-Agent. */
function clientLabel(c: ClientInfo): string {
    if (c.state?.name) return c.state.name;
    const ua = c.user_agent.toLowerCase();
    if (ua.includes("arduino")) return `robot ${c.address.replace(/^::ffff:/, "")}`;
    if (ua.includes("relay")) return "relaying bridge";
    if (ua.includes("sultana")) return "Sultana app";
    if (ua.includes("mozilla")) return "browser";
    if (ua.includes("node")) return "node script";
    return c.user_agent || "unknown";
}

/**
 * Which bridge the editor talks to (shared with its other pages): the
 * address, the key, and on a hosted bridge the bus. Shows whether it
 * answers and who is connected. Polls every 3 s.
 */
export function BridgeStatus(): JSX.Element {
    const [draft, setDraft] = useState({ base: "", key: "", bus: "" });
    const [health, setHealth] = useState<Health | null>(null);
    const [clients, setClients] = useState<ClientInfo[] | null>(null);
    const [buses, setBuses] = useState<Bus[] | null>(null);
    const [rev, setRev] = useState(0);
    const hasToken = bridgeToken() !== "";
    const hosted = health?.mode === "hosted";

    useEffect(() => setDraft(bridgeConnection()), []);

    useEffect(() => {
        let cancelled = false;
        const poll = async () => {
            const [h, b] = await Promise.all([
                getBridgeJson<Health>("/api/health"),
                getBridgeJson<{ buses: Bus[] }>("/api/buses"),
            ]);
            // A hosted bridge lists a bus's clients only once a bus is chosen.
            const needsBus = h?.mode === "hosted" && !bridgeConnection().bus;
            const c = needsBus ? null : await getBridgeJson<{ clients: ClientInfo[] }>("/api/clients");
            if (cancelled) return;
            setHealth(h);
            setBuses(b?.buses ?? null);
            setClients(c?.clients ?? null);
        };
        void poll();
        const id = window.setInterval(poll, 3000);
        return () => {
            cancelled = true;
            window.clearInterval(id);
        };
    }, [rev]);

    const apply = (next = draft) => {
        setDraft(setBridgeConnection(next));
        setRev(r => r + 1);
    };
    const onEnter = (e: React.KeyboardEvent) => {
        if (e.key === "Enter") apply();
    };

    return (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.78rem]">
            <label className="flex items-center gap-2 text-face-muted">
                Bridge
                <input
                    className={`${INPUT_CLASS} w-56`}
                    value={draft.base}
                    onChange={e => setDraft(d => ({ ...d, base: e.target.value }))}
                    onKeyDown={onEnter}
                />
            </label>
            <label className="flex items-center gap-2 text-face-muted">
                Key
                <input
                    className={`${INPUT_CLASS} w-36`}
                    type="password"
                    autoComplete="off"
                    placeholder={process.env.NEXT_PUBLIC_BRIDGE_TOKEN ? "from .env" : "token or device key"}
                    value={draft.key}
                    onChange={e => setDraft(d => ({ ...d, key: e.target.value }))}
                    onKeyDown={onEnter}
                />
            </label>
            {hosted ? (
                <label className="flex items-center gap-2 text-face-muted">
                    Bus
                    <select
                        className={`${INPUT_CLASS} w-36`}
                        value={draft.bus}
                        onChange={e => apply({ ...draft, bus: e.target.value })}
                    >
                        <option value="">choose…</option>
                        {(buses ?? []).map(b => (
                            <option key={b.id} value={b.id}>
                                {b.name}
                            </option>
                        ))}
                    </select>
                </label>
            ) : null}
            <Btn onClick={() => apply()}>Use</Btn>
            <span className={health ? "text-face-good" : "text-face-bad"}>
                {health ? `● online, v${health.version}${hosted ? ", hosted" : ""}` : "● unreachable"}
            </span>
            {!hasToken ? (
                <span className="text-face-bad">
                    no key: enter the bridge&apos;s token here, or set NEXT_PUBLIC_BRIDGE_TOKEN in face-editor/.env
                </span>
            ) : health && !buses && !clients ? (
                // Bridges before 0.4 have no bus list, so either answer will do.
                <span className="text-face-bad">key rejected</span>
            ) : hosted && !draft.bus ? (
                <span className="text-face-bad">choose a bus to drive and watch</span>
            ) : clients ? (
                <span className="text-face-muted">
                    connected: {clients.length === 0 ? "nobody" : clients.map(clientLabel).join(", ")}
                </span>
            ) : null}
        </div>
    );
}
