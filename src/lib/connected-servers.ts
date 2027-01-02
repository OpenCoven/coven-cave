"use client";

/** The connectors a familiar's runtime has, shared by the Familiar page and the
 *  chat menu, and the calls that change them (#7172). */

import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { McpConnectResponse, McpServersResponse } from "@/app/api/mcp/servers/route";
import type { McpCheck } from "@/lib/server/mcp-check";
import type { ConnectedServer } from "@/lib/server/mcp-runtimes";
import type { McpServerSpec } from "@/lib/mcp-connect";

export type { ConnectedServer, McpCheck, McpConnectResponse };

export type ConnectedServersState = {
  /** The last answer. Null until the first one. */
  data: McpServersResponse | null;
  loading: boolean;
  /** Set when the last read failed; `data` keeps what was known before it. */
  error: string | null;
  refresh: () => Promise<void>;
};

const LOAD_FAILED = "Connectors couldn't be loaded.";
const FRESH_MS = 15_000;

/** Replaced, never changed in place, so React sees every step. */
type Entry = Readonly<{ data: McpServersResponse | null; error: string | null; at: number; reading: Promise<void> | null }>;
const NOTHING: Entry = { data: null, error: null, at: 0, reading: null };
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const put = (harness: string, entry: Entry) => {
  entries.set(harness, entry);
  listeners.forEach((listener) => listener());
};

async function load(harness: string): Promise<McpServersResponse | string> {
  try {
    const response = await fetch(`/api/mcp/servers?harness=${encodeURIComponent(harness)}`, { cache: "no-store" });
    // Only this computer may read them: they say what is installed on it.
    if (response.status === 403) return "Open Cave on the computer that runs this familiar to see its connectors.";
    const body = (await response.json()) as McpServersResponse;
    return body.runtimeName === undefined ? body.error ?? LOAD_FAILED : body;
  } catch {
    return LOAD_FAILED;
  }
}

function read(harness: string, force: boolean): Promise<void> {
  const known = entries.get(harness) ?? NOTHING;
  // A forced read follows a change, so an answer already on its way is too old.
  if (known.reading && !force) return known.reading;
  if (!force && known.data && !known.error && Date.now() - known.at < FRESH_MS) return Promise.resolve();
  const reading: Promise<void> = load(harness).then((answer) => {
    const current = entries.get(harness) ?? NOTHING;
    if (current.reading !== reading) return;
    const failed = typeof answer === "string" ? answer : answer.ok ? null : answer.error ?? LOAD_FAILED;
    // A refusal still says what this runtime can do, which decides what to offer.
    const data = typeof answer === "string" || (failed && current.data) ? current.data : answer;
    put(harness, { data, error: failed, at: Date.now(), reading: null });
  });
  put(harness, { ...known, reading });
  return reading;
}

export function useConnectedServers(harness: string | null | undefined, active = true): ConnectedServersState {
  const entry = useSyncExternalStore(subscribe, () => (harness && entries.get(harness)) || NOTHING, () => NOTHING);
  useEffect(() => {
    if (harness && active) void read(harness, false);
  }, [harness, active]);
  const refresh = useCallback(() => (harness ? read(harness, true) : Promise.resolve()), [harness]);
  return { data: entry.data, loading: entry.reading !== null, error: entry.error, refresh };
}

/** The address without its query, which is how a connected server is listed. */
const address = (link: string | undefined): string | null => {
  try {
    const url = new URL(link ?? "");
    return `${url.origin}${url.pathname === "/" ? "" : url.pathname}`;
  } catch {
    return null;
  }
};

/** A directory server this runtime already has, by its name or, when it was
 *  added under another one, by its link. */
export function serverIsConnected(servers: readonly ConnectedServer[], server: { id: string; target?: string }): boolean {
  return servers.some((item) => item.name === server.id || (item.transport !== "stdio" && item.target === address(server.target)));
}

async function send<T extends { ok: boolean }>(path: string, method: "POST" | "DELETE", body: unknown): Promise<T | { ok: false; code: string; error: string }> {
  try {
    const response = await fetch(`/api/mcp/servers${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return (await response.json()) as T;
  } catch {
    return { ok: false, code: "offline", error: "Cave didn't answer. Try again." };
  }
}

export type ConnectInput = {
  harness: string;
  /** A server from the directory, by id… */
  server?: string;
  /** …or one a person pasted. */
  spec?: McpServerSpec;
  values?: Record<string, string>;
  replace?: boolean;
  /** Save it even though it didn't answer. */
  anyway?: boolean;
};

export const connectMcpServer = (input: ConnectInput) => send<McpConnectResponse>("", "POST", input);
export const removeMcpServer = (harness: string, name: string) => send<{ ok: true }>("", "DELETE", { harness, name });
export const checkMcpServerNow = (harness: string, name: string) => send<{ ok: true; check: McpCheck }>("/check", "POST", { harness, name });
export const signInToMcpServer = (harness: string, name: string) => send<{ ok: true }>("/sign-in", "POST", { harness, name });
