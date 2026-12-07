import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { terminateProcessTree } from "../process-execution.ts";
import { tailscaleBin, tailscaleSpawnEnv } from "../mobile-handoff.ts";

export type TailscaleDevice = {
  name: string;
  dnsName: string | null;
  hostName: string | null;
  tailnetIp: string | null;
  os: string | null;
  online: boolean;
  lastSeen: string | null;
  isSelf: boolean;
};

type RawDevice = {
  HostName?: unknown;
  DNSName?: unknown;
  TailscaleIPs?: unknown;
  OS?: unknown;
  Online?: unknown;
  LastSeen?: unknown;
};

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function deviceFromStatus(value: unknown, isSelf: boolean): TailscaleDevice | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as RawDevice;
  const hostName = optionalString(raw.HostName);
  const dnsName = optionalString(raw.DNSName)?.replace(/\.+$/, "") ?? null;
  const ips = Array.isArray(raw.TailscaleIPs) ? raw.TailscaleIPs : [];
  const tailnetIp = ips.find((ip): ip is string => typeof ip === "string" && /^100(?:\.\d{1,3}){3}$/.test(ip)) ?? null;
  const name = hostName ?? dnsName ?? tailnetIp;
  if (!name) return null;
  return {
    name,
    dnsName,
    hostName,
    tailnetIp,
    os: optionalString(raw.OS),
    online: isSelf || raw.Online === true,
    lastSeen: optionalString(raw.LastSeen),
    isSelf,
  };
}

export function parseTailscaleDevices(rawJson: string): TailscaleDevice[] {
  if (!rawJson.trim()) return [];
  let status: unknown;
  try {
    status = JSON.parse(rawJson);
  } catch {
    throw new Error("tailscale status returned invalid JSON");
  }
  if (!status || typeof status !== "object" || Array.isArray(status)) return [];
  const record = status as { Self?: unknown; Peer?: unknown };
  const self = deviceFromStatus(record.Self, true);
  const peers = record.Peer && typeof record.Peer === "object" && !Array.isArray(record.Peer)
    ? Object.values(record.Peer as Record<string, unknown>)
        .map((peer) => deviceFromStatus(peer, false))
        .filter((peer): peer is TailscaleDevice => peer !== null)
        .sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name))
    : [];
  return self ? [self, ...peers] : peers;
}

export type TailscaleDevicesResult =
  | { ok: true; devices: TailscaleDevice[] }
  | { ok: false; reason: string };

function typedTailscaleFailure(error: { code?: string | number | null; message: string }, output: string): string {
  if (error.code === "ENOENT") return "Tailscale CLI not found";
  const detail = `${output} ${error.message}`.toLowerCase();
  if (detail.includes("logged out") || detail.includes("signed out") || detail.includes("not logged in")) {
    return "Tailscale is signed out";
  }
  if (detail.includes("not running") || detail.includes("stopped") || detail.includes("failed to connect to local tailscaled")) {
    return "Tailscale is not running";
  }
  return "Tailscale status unavailable";
}

const MAX_STATUS_BYTES = 2 * 1024 * 1024;
const MAX_DIAGNOSTIC_BYTES = 64 * 1024;
const unavailable = (): TailscaleDevicesResult => ({ ok: false, reason: "Tailscale status unavailable" });

/** Read status only; cancellation and failure await cleanup of the owned child. */
export function loadTailscaleDevices(
  timeoutMs = 5000,
  options: { signal?: AbortSignal } = {},
): Promise<TailscaleDevicesResult> {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) {
    return Promise.resolve(unavailable());
  }
  const expires = performance.now() + timeoutMs;
  const expired = () => performance.now() >= expires;
  const signal = options.signal;
  if (signal?.aborted) return Promise.resolve(unavailable());
  return new Promise((resolve) => {
    try {
      const env = tailscaleSpawnEnv({ purpose: "status-probe" });
      const command = tailscaleBin();
      if (signal?.aborted || expired()) { resolve(unavailable()); return; }
      const child = spawn(command, ["status", "--json"], {
        windowsHide: true, shell: false, detached: process.platform !== "win32",
        env, stdio: ["ignore", "pipe", "pipe"],
      });
      const output = { value: "", bytes: 0, decoder: new StringDecoder("utf8"), limit: MAX_STATUS_BYTES };
      const diagnostic = { value: "", bytes: 0, decoder: new StringDecoder("utf8"), limit: MAX_DIAGNOSTIC_BYTES };
      let stopping = false;
      let settled = false;
      const finish = (result: TailscaleDevicesResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        resolve(signal?.aborted || expired() ? unavailable() : result);
      };
      const stop = (result: TailscaleDevicesResult = unavailable()) => {
        if (stopping || settled) return;
        stopping = true;
        clearTimeout(timer);
        void terminateProcessTree(child).then(
          (complete) => finish(complete ? result : unavailable()),
          () => finish(unavailable()),
        );
      };
      const onAbort = () => stop();
      const timer = setTimeout(onAbort, Math.max(1, expires - performance.now()));
      signal?.addEventListener("abort", onAbort, { once: true });
      const collect = (target: typeof output, chunk: Buffer | string) => {
        if (stopping || settled) return;
        if (expired()) { stop(); return; }
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (bytes.length > target.limit - target.bytes) { stop(); return; }
        target.bytes += bytes.length;
        const next = target.value + target.decoder.write(bytes);
        if (Buffer.byteLength(next, "utf8") > target.limit) { stop(); return; }
        target.value = next;
      };
      child.stdout.on("data", (chunk) => collect(output, chunk));
      child.stderr.on("data", (chunk) => collect(diagnostic, chunk));
      child.stdout.on("error", () => stop());
      child.stderr.on("error", () => stop());
      child.on("error", (error) => stop({ ok: false, reason: typedTailscaleFailure(error, diagnostic.value) }));
      child.on("close", (code) => {
        if (stopping || settled) return;
        if (expired()) { stop(); return; }
        for (const target of [output, diagnostic]) {
          const next = target.value + target.decoder.end();
          if (Buffer.byteLength(next, "utf8") > target.limit) { stop(); return; }
          target.value = next;
        }
        let result: TailscaleDevicesResult;
        if (code !== 0) {
          result = { ok: false, reason: typedTailscaleFailure({ message: "" }, `${output.value} ${diagnostic.value}`) };
        } else {
          try { result = { ok: true, devices: parseTailscaleDevices(output.value) }; }
          catch { result = { ok: false, reason: "tailscale status returned invalid JSON" }; }
        }
        if (process.platform === "win32") {
          // An exited PID cannot identify its former descendants via taskkill.
          // Normal-exit Windows tree ownership requires a native request job.
          finish(result);
        } else {
          stop(result);
        }
      });
      if (signal?.aborted || expired()) onAbort();
    } catch {
      resolve(unavailable());
    }
  });
}
