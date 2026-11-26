/**
 * Client for the bridge's HTTP API and WebSocket feed.
 *
 * Which bridge, and how to get in, is three settings kept in the browser:
 *
 *   address  a bridge on this machine (the default), or a hosted one
 *   key      that bridge's token, or on a hosted bridge a device key made
 *            for this tool in its dashboard. NEXT_PUBLIC_BRIDGE_TOKEN in
 *            .env is used when none is stored.
 *   bus      on a hosted bridge, which bus to drive and watch. A bridge on
 *            this machine has one bus and ignores it.
 */

import type { ParsedLogEvent } from "./logReplay";

export const BRIDGE_HTTP_BASE_KEY = "claude-code-wrapper.bridge_http_base";
const BRIDGE_KEY_KEY = "claude-code-wrapper.bridge_key";
const BRIDGE_BUS_KEY = "claude-code-wrapper.bridge_bus";

export function normalizeBridgeBase(raw: string | null): string {
    const s = (raw || "").trim().replace(/\/+$/, "");
    return s || "http://localhost:8787";
}

function stored(key: string): string {
    if (typeof window === "undefined") return "";
    try {
        return (localStorage.getItem(key) ?? "").trim();
    } catch {
        return "";
    }
}

export function bridgeBase(): string {
    return normalizeBridgeBase(stored(BRIDGE_HTTP_BASE_KEY) || null);
}

/** Fired on `window` when the bridge address, key or bus changes. */
export const BRIDGE_BASE_CHANGE_EVENT = "bridge-base-change";

export interface BridgeConnection {
    base: string;
    /** Empty means "use NEXT_PUBLIC_BRIDGE_TOKEN". */
    key: string;
    /** Empty for a bridge with one bus. */
    bus: string;
}

/** What is stored, as typed: the key is empty when it comes from .env. */
export function bridgeConnection(): BridgeConnection {
    return { base: bridgeBase(), key: stored(BRIDGE_KEY_KEY), bus: stored(BRIDGE_BUS_KEY) };
}

/** Remember another bridge for every page of the editor. */
export function setBridgeConnection(next: Partial<BridgeConnection>): BridgeConnection {
    const save = (key: string, value: string | undefined): void => {
        if (value === undefined) return;
        try {
            if (value.trim()) localStorage.setItem(key, value.trim());
            else localStorage.removeItem(key);
        } catch {
            // Storage blocked: the setting applies to this page load only.
        }
    };
    if (next.base !== undefined) save(BRIDGE_HTTP_BASE_KEY, normalizeBridgeBase(next.base));
    save(BRIDGE_KEY_KEY, next.key);
    save(BRIDGE_BUS_KEY, next.bus);
    window.dispatchEvent(new Event(BRIDGE_BASE_CHANGE_EVENT));
    return bridgeConnection();
}

/** Remember another bridge address for every page of the editor. */
export function setBridgeBase(raw: string): string {
    return setBridgeConnection({ base: raw }).base;
}

export function bridgeToken(): string {
    return stored(BRIDGE_KEY_KEY) || process.env.NEXT_PUBLIC_BRIDGE_TOKEN || "";
}

export function bridgeBus(): string {
    return stored(BRIDGE_BUS_KEY);
}

/** A bridge URL for `path`, naming the bus when one is set. */
function bridgeUrl(path: string): string {
    const bus = bridgeBus();
    if (!bus) return bridgeBase() + path;
    return `${bridgeBase()}${path}${path.includes("?") ? "&" : "?"}bus=${encodeURIComponent(bus)}`;
}

/**
 * The bridge's own dashboard, where robot settings live. A bridge on this
 * machine is handed the token in the address's fragment, which the browser
 * keeps to itself; a hosted one asks you to sign in.
 */
export function dashboardUrl(): string {
    const base = bridgeBase();
    const token = bridgeToken();
    let local = false;
    try {
        local = ["localhost", "127.0.0.1", "[::1]"].includes(new URL(base).hostname);
    } catch {
        // Not an address: the link just won't work.
    }
    return local && token ? `${base}/#token=${encodeURIComponent(token)}` : `${base}/`;
}

/**
 * The address of the bridge's WebSocket feed. A browser can't set headers
 * on a WebSocket, so the key is swapped for a single-use ticket first: it
 * never sits in an address that gets logged. With no ticket (wrong key,
 * bridge unreachable) the address has no credential and the socket is
 * refused; its caller retries.
 */
export async function bridgeSocketUrl(): Promise<string> {
    const url = new URL(bridgeBase());
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.pathname = "/ws";
    url.search = "";
    const bus = bridgeBus();
    if (bus) url.searchParams.set("bus", bus);
    const token = bridgeToken();
    try {
        const res = await fetch(bridgeBase() + "/api/ws-ticket", {
            method: "POST",
            headers: token ? { Authorization: "Bearer " + token } : {},
        });
        if (res.ok) {
            const { ticket } = (await res.json()) as { ticket?: string };
            if (ticket) {
                url.searchParams.set("ticket", ticket);
                return url.toString();
            }
        }
    } catch {
        // Unreachable: the WebSocket will fail too.
    }
    return url.toString();
}

/** `GET` a bridge JSON endpoint; null if the bridge can't be reached or answers with an error. */
export async function getBridgeJson<T>(path: string): Promise<T | null> {
    const token = bridgeToken();
    try {
        const res = await fetch(bridgeUrl(path), {
            headers: token ? { Authorization: "Bearer " + token } : {},
        });
        if (!res.ok) return null;
        return (await res.json()) as T;
    } catch {
        return null;
    }
}

/**
 * Inject already-parsed agent events as if an agent sent them
 * (`POST /hooksRaw/:agent`). The bridge tracks sessions and permissions from
 * them exactly as it does for real hooks.
 */
export function postAgentEvents(agent: string, events: ParsedLogEvent[]): Promise<Response | null> {
    return postBridge(`/hooksRaw/${encodeURIComponent(agent)}`, { events });
}

/** `POST` to one of the bridge's `/api/raw/*` routes, which it broadcasts to the robot and the app. */
export function postRaw(path: string, body: unknown): Promise<Response | null> {
    return postBridge(path, body);
}

/** `POST` JSON to any bridge route with the token; null if the bridge can't be reached. */
export async function postBridge(path: string, body: unknown): Promise<Response | null> {
    const url = bridgeUrl(path);
    const token = bridgeToken();
    try {
        const headers: Record<string, string> = {
            "Content-Type": "application/json",
        };
        if (token) headers.Authorization = "Bearer " + token;
        const res = await fetch(url, {
            method: "POST",
            headers,
            body: JSON.stringify(body ?? {}),
        });
        if (!res.ok) {
            const text = await res.text().catch(() => "");
            console.warn("raw POST failed", res.status, res.statusText, url, text);
        }
        return res;
    } catch (e) {
        console.warn("raw POST error", url, e);
        return null;
    }
}
