/**
 * Preflight cleanup for Codex CLI's OAuth callback port (TCP 1455).
 *
 * Codex CLI's `codex login` opens a local OAuth callback server on port
 * 1455. If a previous login flow gets killed mid-OAuth (esc, SIGINT,
 * browser closed, network blip) the listener sometimes leaks as an orphan
 * process. The next attempt then crashes with:
 *
 *   Codex OAuth failed: Failed to bind port 1455: Address already in use
 *   (os error 98 on Linux, os error 48 on macOS)
 *
 * Upstream Codex has no auto-recover or fallback-port logic, so we handle
 * it from our side. The preflight:
 *
 *   1. Tries to bind 127.0.0.1:1455 ourselves. If we can, the port is
 *      free; we drop the listener and return PortFree.
 *   2. If bind fails with EADDRINUSE, asks `lsof -a -ti tcp:1455 -sTCP:LISTEN` for the
 *      holding pid.
 *   3. Reports the holder without terminating it. A codex-looking argv does
 *      not establish ownership, staleness or a stable process identity.
 *
 * Ambiguous or inaccessible holders remain unknown. This probe never stops
 * an existing process; the caller can surface investigation instructions.
 */
import { createServer } from "node:net";
import { spawn, type ChildProcess } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { systemDiagnosticEnvironment as diagnosticEnvironment, terminateProcessTree } from "../process-execution.ts";



/** The fixed port Codex CLI's OAuth callback server tries to bind. */
export const CODEX_OAUTH_PORT = 1455;

export type PreflightOutcome =
  | { kind: "port-free" }
  | { kind: "cleared-stale-codex"; killedPid: number; descriptor: string }
  | { kind: "held-by-other"; pid: number; descriptor: string }
  | { kind: "held-unknown" };

/** Probe whether a TCP port on 127.0.0.1 is rebindable right now. */
export async function portIsFree(
  port: number,
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<boolean> {
  const timeoutMs = options.timeoutMs ?? 1000;
  if (options.signal?.aborted || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) return false;
  const started = performance.now();
  return new Promise<boolean>((resolve) => {
    const controller = new AbortController();
    let server: ReturnType<typeof createServer> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    const closeOwnedServer = () => {
      try { server?.close(); } catch { /* A failed bind may have no handle. */ }
    };
    const finish = (free: boolean) => {
      if (settled) return;
      free = free && !options.signal?.aborted && performance.now() - started < timeoutMs;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      if (!free) {
        // Cancels a pending native listen as well as closing an active probe.
        controller.abort();
        closeOwnedServer();
      }
      resolve(free);
    };
    const onAbort = () => finish(false);
    options.signal?.addEventListener("abort", onAbort, { once: true });
    timer = setTimeout(() => finish(false), timeoutMs);
    try {
      server = createServer();
      server.unref();
      // A connection accepted during the short probe must not hold close open.
      server.on("connection", (socket) => socket.destroy());
      server.once("error", () => finish(false));
      server.once("listening", () => {
        if (settled) { closeOwnedServer(); return; }
        try { server!.close((error) => finish(error === undefined)); }
        catch { finish(false); }
      });
      if (performance.now() - started >= timeoutMs) { finish(false); return; }
      server.listen({ port, host: "127.0.0.1", exclusive: true, signal: controller.signal });
    } catch {
      finish(false);
    }
  });
}

/**
 * Find the single listening pid for `port`, excluding established connections.
 * Returns null if lsof is missing, the port has no holder, or multiple
 * processes hold it (refuses to disambiguate — safer to print instructions).
 */
export async function pidHoldingPort(port: number, signal?: AbortSignal): Promise<number | null> {
  if (signal?.aborted || process.platform === "win32" || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return new Promise<number | null>((resolve) => {
    const expires = performance.now() + 2000;
    let child: ChildProcess | undefined;
    let stopping = false;
    let settled = false;
    const finish = (output: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(signal?.aborted || performance.now() >= expires ? null : output);
    };
    const stop = (output: number | null = null) => {
      if (stopping || settled) return;
      stopping = true;
      clearTimeout(timer);
      if (!child) { finish(null); return; }
      void terminateProcessTree(child).then(
        (complete) => finish(complete ? output : null),
        () => finish(null),
      );
    };
    const onAbort = () => stop();
    const timer = setTimeout(onAbort, 2000);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) { stop(); return; }
    try {
      const env = diagnosticEnvironment();
      if (performance.now() >= expires) { stop(); return; }
      const launched = spawn("lsof", ["-a", "-nP", "-ti", `tcp:${port}`, "-sTCP:LISTEN"], {
        env, shell: false, detached: true, windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      child = launched;
      const decoder = new StringDecoder("utf8");
      let output = "";
      let stdoutBytes = 0;
      let stderrBytes = 0;
      launched.stdout.on("data", (chunk: Buffer | string) => {
        if (stopping || settled) return;
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (bytes.length > 65536 - stdoutBytes) { stop(); return; }
        stdoutBytes += bytes.length;
        const next = output + decoder.write(bytes);
        if (Buffer.byteLength(next) > 65536) { stop(); return; }
        output = next;
      });
      launched.stderr.on("data", (chunk: Buffer | string) => {
        if (stopping || settled) return;
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (bytes.length > 65536 - stderrBytes) { stop(); return; }
        stderrBytes += bytes.length;
      });
      launched.stdout.on("error", () => stop());
      launched.stderr.on("error", () => stop());
      launched.on("error", () => stop());
      launched.on("close", (code) => {
        if (stopping || settled) return;
        const final = output + decoder.end();
        const records = final.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        const pid = records.length === 1 && /^[1-9]\d*$/.test(records[0]!) ? Number(records[0]) : NaN;
        const valid = code === 0 && Buffer.byteLength(final) <= 65536 && Number.isSafeInteger(pid) && pid <= 0xffffffff;
        stop(valid ? pid : null);
      });
      if (signal?.aborted) onAbort();
    } catch { stop(); }
  });
}

/**
 * Get a best-effort process descriptor for `pid` via `ps -o command=`.
 * Returns an empty string if the process is gone or ps is unavailable.
 */
export async function describePid(pid: number, signal?: AbortSignal): Promise<string> {
  if (signal?.aborted || process.platform === "win32" || !Number.isSafeInteger(pid) || pid < 1 || pid > 0xffffffff) return "";
  return new Promise<string>((resolve) => {
    const expires = performance.now() + 2000;
    let child: ChildProcess | undefined;
    let stopping = false;
    let settled = false;
    const finish = (output: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(signal?.aborted || performance.now() >= expires ? "" : output);
    };
    const stop = (output = "") => {
      if (stopping || settled) return;
      stopping = true;
      clearTimeout(timer);
      if (!child) { finish(""); return; }
      void terminateProcessTree(child).then(
        (complete) => finish(complete ? output : ""),
        () => finish(""),
      );
    };
    const onAbort = () => stop();
    const timer = setTimeout(onAbort, 2000);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) { stop(); return; }
    try {
      const env = diagnosticEnvironment();
      if (performance.now() >= expires) { stop(); return; }
      const launched = spawn("ps", ["-o", "command=", "-p", String(pid)], {
        env, shell: false, detached: true, windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      child = launched;
      const decoder = new StringDecoder("utf8");
      let output = "";
      let stdoutBytes = 0;
      let stderrBytes = 0;
      launched.stdout.on("data", (chunk: Buffer | string) => {
        if (stopping || settled) return;
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (bytes.length > 65536 - stdoutBytes) { stop(); return; }
        stdoutBytes += bytes.length;
        const next = output + decoder.write(bytes);
        if (Buffer.byteLength(next) > 65536) { stop(); return; }
        output = next;
      });
      launched.stderr.on("data", (chunk: Buffer | string) => {
        if (stopping || settled) return;
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (bytes.length > 65536 - stderrBytes) { stop(); return; }
        stderrBytes += bytes.length;
      });
      launched.stdout.on("error", () => stop());
      launched.stderr.on("error", () => stop());
      launched.on("error", () => stop());
      launched.on("close", (code) => {
        if (stopping || settled) return;
        const final = output + decoder.end();
        stop(code === 0 && Buffer.byteLength(final) <= 65536 ? final.trim() : "");
      });
      if (signal?.aborted) onAbort();
    } catch { stop(); }
  });
}

/**
 * Token-level heuristic for whether a descriptor looks like a Codex CLI
 * process. Split on whitespace, slashes, and backslashes so that:
 *   "node /opt/homebrew/lib/node_modules/@openai/codex/bin/codex.js login"
 * matches (it has the `codex` token from the path *and* `codex.js`),
 * but
 *   "/opt/vscodex/bin/start" or "not-codex-tool foo"
 * does NOT.
 */
export function descriptorLooksLikeCodex(descriptor: string): boolean {
  if (!descriptor) return false;
  const tokens = descriptor.split(/[\s/\\]+/);
  return tokens.some(
    (t) => t === "codex" || t === "codex.js" || t === "@openai/codex",
  );
}

/**
 * Check the port and identify its holder for diagnostics. Without a verified
 * owned-process receipt, leave every holder untouched.
 */
export async function preflightCodexOAuthPort(options: { signal?: AbortSignal } = {}): Promise<PreflightOutcome> {
  const { signal } = options;
  if (signal?.aborted) return { kind: "held-unknown" };
  const free = await portIsFree(CODEX_OAUTH_PORT, { signal });
  if (signal?.aborted) return { kind: "held-unknown" };
  if (free) {
    return { kind: "port-free" };
  }

  const pid = await pidHoldingPort(CODEX_OAUTH_PORT, signal);
  if (signal?.aborted || pid === null) {
    return { kind: "held-unknown" };
  }

  const descriptor = await describePid(pid, signal);
  if (signal?.aborted) return { kind: "held-unknown" };
  // A descriptor is diagnostic text, not an owned-process receipt. Another
  // login flow or an unrelated program can contain the same token, and a PID
  // can be reused. Leave the holder untouched when ownership is unproven.
  return { kind: "held-by-other", pid, descriptor };
}
