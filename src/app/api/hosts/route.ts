import { NextResponse } from "next/server";
import { spawn } from "node:child_process";
import { hostname } from "node:os";
import { loadConfig, saveConfig } from "@/lib/cave-config";
import { chatHostOptions, sshHostRegistry, type ChatHostOption } from "@/lib/chat-hosts";
import { isSshRuntime, normalizeFamiliarRuntime } from "@/lib/familiar-runtime";
import { OmnigentClient } from "@/lib/omnigent/client";
import { omnigentHostOptionId } from "@/lib/omnigent/ids";
import { isOmnigentEnvConfigured, isOmnigentFleetActive, resolveOmnigentBaseUrl } from "@/lib/omnigent/token";
import { rejectNonLocalRequest } from "@/lib/server/api-security";
import { terminateProcessTree } from "@/lib/process-execution";
import { JsonBodyTooLargeError, parseBoundedJsonBody } from "@/lib/voice/bounded-json";
import { scrubInheritedProcessModeEnv, scrubSidecarInternalEnv } from "@/lib/child-spawn-env";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Fast per-host reachability probe. BatchMode keeps it from hanging on a
 *  password prompt (key auth is the supported path, same as ssh-check). */
const PROBE_TIMEOUT_MS = 3_500;
const MAX_HOST_REQUEST_BODY_BYTES = 8_192;

function probeSshHost(host: string, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const child = spawn(
      "ssh",
      ["-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=3", "--", host, "true"],
      {
        windowsHide: true,
        shell: false,
        env: scrubSidecarInternalEnv(scrubInheritedProcessModeEnv({ ...process.env })),
        stdio: "ignore",
        detached: process.platform !== "win32",
      },
    );
    const started = performance.now();
    let settled = false;
    let timedOut = false;
    const finish = (online: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      resolve(online && !signal?.aborted);
    };
    const stop = () => {
      if (settled || timedOut) return;
      timedOut = true;
      void terminateProcessTree(child).then(
        () => finish(false),
        () => finish(false),
      );
    };
    const timer = setTimeout(stop, PROBE_TIMEOUT_MS);
    // Once timeout or cancellation cleanup starts, only its settlement may finish the probe.
    child.on("error", () => {
      if (performance.now() - started >= PROBE_TIMEOUT_MS) stop();
      else if (!timedOut) finish(false);
    });
    child.on("close", (code) => {
      if (performance.now() - started >= PROBE_TIMEOUT_MS) stop();
      else if (!timedOut) finish(code === 0);
    });
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) stop();
  });
}

function registryFromConfig(config: Awaited<ReturnType<typeof loadConfig>>) {
  return sshHostRegistry({
    remoteHosts: config.remoteHosts,
    familiarRuntimes: Object.values(config.familiars ?? {}).map((binding) => binding?.runtime),
  });
}

async function omnigentHostOptions(
  config: Awaited<ReturnType<typeof loadConfig>>,
): Promise<ChatHostOption[]> {
  // Master switch: no fleet host options unless OMNIGENT_SERVER_URL is in the
  // Vault AND the user flipped the Settings → Daemon enable toggle.
  if (!isOmnigentFleetActive(config.omnigent)) return [];
  const baseUrl = resolveOmnigentBaseUrl(config.omnigent.baseUrl);
  if (!baseUrl || !config.omnigent.exposeHostsInComposer) return [];
  // Fleet gate: omnigent:<host_id> options appear if and ONLY if the user has
  // OMNIGENT_TOKEN set up in their Cave Vault, and the client resolved real
  // credential material. Mirrors isFleetTokenPresent in @/lib/omnigent/fleet-gate.
  if (!isOmnigentEnvConfigured()) return [];
  try {
    const client = await OmnigentClient.fromBaseUrl(baseUrl);
    if (!client.authenticated || client.authMode === "none") return [];
    const hosts = await client.listHosts();
    return hosts.map((h) => {
      const online = (h.status ?? "").toLowerCase() === "online";
      const label = h.name?.trim() || h.host_id.slice(0, 14);
      return {
        id: omnigentHostOptionId(h.host_id),
        kind: "omnigent" as const,
        label: `Omnigent · ${label}`,
        online,
      };
    });
  } catch {
    return [];
  }
}

/**
 * GET /api/hosts — the chat host picker's registry: this machine plus every
 * registered ssh host, each ssh host annotated with a live reachability probe
 * (skip with ?probe=0 for an instant list). When Omnigent is configured,
 * fleet hosts are appended as omnigent:<host_id> options.
 */
export async function GET(req: Request) {
  const forbidden = rejectNonLocalRequest(req);
  if (forbidden) return forbidden;

  const config = await loadConfig();
  const registry = registryFromConfig(config);
  const options = chatHostOptions({ localLabel: hostname(), registry });

  const probe = new URL(req.url).searchParams.get("probe") !== "0";
  let hosts: ChatHostOption[] = options;
  if (probe) {
    const results = await Promise.all(
      options.map(async (option) =>
        option.kind === "ssh" ? { ...option, online: await probeSshHost(option.id, req.signal) } : option,
      ),
    );
    hosts = results;
  }

  const fleet = await omnigentHostOptions(config);
  if (fleet.length) hosts = [...hosts, ...fleet];

  return NextResponse.json({ ok: true, hosts });
}

/**
 * POST /api/hosts — register a new remote host for chat execution. Validates
 * the host shape, probes reachability (BatchMode ssh), then persists it to
 * config.remoteHosts. The remote `command` is intentionally NOT accepted from
 * the client here — hosts registered through the picker run the default
 * `coven`; custom commands stay a config-file/onboarding concern.
 */
export async function POST(req: Request) {
  const forbidden = rejectNonLocalRequest(req);
  if (forbidden) return forbidden;

  const cancelledResponse = () => NextResponse.json({ ok: false, error: "Host registration cancelled" }, { status: 499 });
  if (req.signal.aborted) return cancelledResponse();
  let body: Record<string, unknown>;
  try {
    const parsed = await parseBoundedJsonBody(req, MAX_HOST_REQUEST_BODY_BYTES);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json({ ok: false, error: "invalid json body" }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch (error) {
    if (req.signal.aborted) return cancelledResponse();
    if (error instanceof JsonBodyTooLargeError) {
      return NextResponse.json({ ok: false, error: "request body too large" }, { status: 413 });
    }
    return NextResponse.json({ ok: false, error: "invalid json body" }, { status: 400 });
  }
  if (req.signal.aborted) return cancelledResponse();

  const candidate = normalizeFamiliarRuntime({
    kind: "ssh",
    host: typeof body.host === "string" ? body.host : "",
    cwd: typeof body.cwd === "string" && body.cwd.trim() ? body.cwd : "~",
  });
  if (!isSshRuntime(candidate)) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Host must be an SSH alias or hostname (letters, digits, dots, underscores, dashes, colons).",
      },
      { status: 400 },
    );
  }

  const reachable = await probeSshHost(candidate.host, req.signal);
  if (req.signal.aborted) return cancelledResponse();
  if (!reachable) {
    return NextResponse.json(
      {
        ok: false,
        error: `Couldn't reach '${candidate.host}' non-interactively. Run \`ssh ${candidate.host}\` once to trust the host key and confirm key-based auth works.`,
      },
      { status: 502 },
    );
  }

  const config = await loadConfig();
  if (req.signal.aborted) return cancelledResponse();
  await saveConfig({
    remoteHosts: [
      ...config.remoteHosts.filter((entry) => entry.host !== candidate.host),
      { host: candidate.host, cwd: candidate.cwd },
    ],
  });
  return NextResponse.json({ ok: true, host: { host: candidate.host, cwd: candidate.cwd } });
}

/**
 * DELETE /api/hosts — unregister a remote host (body: { host }). The route
 * existed for GET/POST only, leaving no removal path anywhere (cave-4zdp).
 * Conversations recorded on the removed host fail closed at send time with a
 * re-pick error rather than silently running locally.
 */
export async function DELETE(req: Request) {
  const forbidden = rejectNonLocalRequest(req);
  if (forbidden) return forbidden;

  let body: { host?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid json body" }, { status: 400 });
  }
  const host = typeof body.host === "string" ? body.host.trim() : "";
  if (!host) {
    return NextResponse.json({ ok: false, error: "host is required" }, { status: 400 });
  }
  const config = await loadConfig();
  if (!config.remoteHosts.some((entry) => entry.host === host)) {
    return NextResponse.json({ ok: false, error: `host '${host}' is not registered` }, { status: 404 });
  }
  await saveConfig({ remoteHosts: config.remoteHosts.filter((entry) => entry.host !== host) });
  return NextResponse.json({ ok: true });
}
