import { NextResponse } from "next/server";
import type { McpRuntime } from "@/lib/mcp-connect";
import { retireWarmCodexWorkers } from "@/lib/server/codex-app-server-pool";
import { McpRuntimeError } from "@/lib/server/mcp-runtimes";

/** Plenty for a server and its keys. */
export const MAX_BODY_BYTES = 64 * 1024;

export function stringRecord(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const entries = Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string");
  return entries.length ? Object.fromEntries(entries) : undefined;
}

/** Codex keeps a process between messages. The others read their settings each time. */
export function settingsChanged(runtime: McpRuntime): void {
  if (runtime === "codex") retireWarmCodexWorkers();
}

const STATUS: Record<McpRuntimeError["code"], number> = {
  unsupported: 400, exists: 409, missing: 404, unavailable: 503, private: 409, failed: 502, timeout: 504,
};

export function runtimeErrorResponse(error: unknown): NextResponse {
  if (error instanceof McpRuntimeError) {
    return NextResponse.json({ ok: false, code: error.code, error: error.message }, { status: STATUS[error.code] });
  }
  // Never the raw message: it can carry a command, and a command can carry a key.
  return NextResponse.json({ ok: false, code: "failed", error: "Something went wrong. Try again." }, { status: 500 });
}
