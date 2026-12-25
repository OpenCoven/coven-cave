// Live Antigravity CLI model inventory (#6851).
//
// The list comes from the installed `agy models` (no model turn, no quota),
// so new AGY models appear without a Cave release. Provenance:
// - live: this call ran `agy models` and it listed at least one model;
// - cached: a fresh result from the last ten minutes, or the last good list
//   when a refresh failed (signed out, offline, a timeout, garbage output);
// - unavailable: no list has ever been read for this launcher and familiar.
// The last good list is also kept on disk, so a restart while AGY is
// unreachable still has a picker. A failed refresh never replaces it.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { caveHome } from "../coven-paths.ts";
import { harnessSpawnEnv, warmHarnessSpawnPath } from "../harness-spawn-env.ts";
import { agyLaunchCommand } from "../agy-bin.ts";
import { cleanAgyEfforts, parseAgyModels, type AgyModelFamily } from "../agy-models.ts";
import type { RuntimeModelOption } from "../runtime-models.ts";

export type AgyModelInventory = {
  models: RuntimeModelOption[];
  provenance: "live" | "cached" | "unavailable";
};

export type AgyModelDependencies = {
  /** Run `agy models`; resolves with the exit code and stdout. */
  run?: (command: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number, maxBytes: number) =>
    Promise<{ code: number | null; stdout: string }>;
  scopedEnv?: (familiarId?: string | null) => NodeJS.ProcessEnv;
  launch?: (env: NodeJS.ProcessEnv) => { command: string; fixedArgs: string[] };
  cacheFile?: () => string;
  now?: () => number;
  forceRefresh?: boolean;
  /** Serve the last good list, however old, before running `agy models`.
   * The send route needs only a family's efforts and must not wait. */
  staleOk?: boolean;
  timeoutMs?: number;
};

const FRESH_MS = 10 * 60_000;
const TIMEOUT_MS = 15_000;
const MAX_BYTES = 64 * 1024;
const MAX_KEYS = 32;

const fresh = new Map<string, { at: number; models: RuntimeModelOption[] }>();
const lastGood = new Map<string, RuntimeModelOption[]>();
const inFlight = new Map<string, Promise<RuntimeModelOption[] | null>>();

export function clearAgyModelCache(): void {
  fresh.clear();
  lastGood.clear();
  inFlight.clear();
}

/** Callers get their own copies: the cached lists are never shared. */
function copyOptions(models: readonly RuntimeModelOption[]): RuntimeModelOption[] {
  return models.map((model) => ({ ...model, ...(model.efforts ? { efforts: [...model.efforts] } : {}) }));
}

export function agyFamiliesToOptions(families: readonly AgyModelFamily[]): RuntimeModelOption[] {
  return families.map((family) => ({
    id: family.id,
    label: family.label,
    efforts: [...family.efforts],
  }));
}

/** Run one bounded `agy` subcommand: stdout only, killed past its time or
 * byte budget. Shared with the quota reader (#6854). */
export const runAgyCommand: NonNullable<AgyModelDependencies["run"]> = (command, args, env, timeoutMs, maxBytes) =>
  new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command, args, { env, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    } catch {
      resolve({ code: null, stdout: "" });
      return;
    }
    let stdout = "";
    let bytes = 0;
    let settled = false;
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout });
    };
    const timer = setTimeout(() => {
      try { child.kill("SIGTERM"); } catch { /* already gone */ }
      finish(null);
    }, timeoutMs);
    child.stdout?.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        try { child.kill("SIGTERM"); } catch { /* already gone */ }
        finish(null);
        return;
      }
      stdout += chunk.toString("utf8");
    });
    child.once("error", () => finish(null));
    child.once("close", (code) => finish(code));
  });

function defaultCacheFile(): string {
  return path.join(/* turbopackIgnore: true */ caveHome(), "agy-models-v1.json");
}

type DiskCache = { version: 1; entries: Record<string, { savedAt: number; models: RuntimeModelOption[] }> };

function cleanOptions(value: unknown): RuntimeModelOption[] {
  if (!Array.isArray(value)) return [];
  const models: RuntimeModelOption[] = [];
  for (const entry of value.slice(0, 200)) {
    if (!entry || typeof entry !== "object") continue;
    const { id, label, efforts } = entry as Record<string, unknown>;
    if (typeof id !== "string" || !/^[a-z0-9][a-z0-9.-]{0,127}$/i.test(id)) continue;
    models.push({
      id,
      label: typeof label === "string" && label.trim() ? label.trim().slice(0, 120) : id,
      efforts: cleanAgyEfforts(efforts) ?? [],
    });
  }
  return models;
}

async function readDisk(file: string): Promise<DiskCache> {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as Partial<DiskCache>;
    if (parsed?.version === 1 && parsed.entries && typeof parsed.entries === "object") {
      return { version: 1, entries: parsed.entries as DiskCache["entries"] };
    }
  } catch { /* missing or unreadable: no fallback */ }
  return { version: 1, entries: {} };
}

async function writeDisk(file: string, key: string, models: RuntimeModelOption[], now: number): Promise<void> {
  try {
    const cache = await readDisk(file);
    cache.entries[key] = { savedAt: now, models };
    const keys = Object.keys(cache.entries)
      .sort((a, b) => (cache.entries[b]?.savedAt ?? 0) - (cache.entries[a]?.savedAt ?? 0));
    for (const stale of keys.slice(MAX_KEYS)) delete cache.entries[stale];
    await mkdir(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    await writeFile(temp, `${JSON.stringify(cache)}\n`, { mode: 0o600 });
    await rename(temp, file);
  } catch { /* the in-memory last good list still applies */ }
}

/** The cache key names the launcher and familiar, never credential values. */
function scopeKey(familiarId: string | null | undefined, command: string): string {
  return createHash("sha256").update(`${familiarId ?? ""}\u0000${command}`).digest("hex").slice(0, 32);
}

/** AGY's live model families for this familiar's environment. */
export async function listAgyModelInventory(
  familiarId?: string | null,
  dependencies: AgyModelDependencies = {},
): Promise<AgyModelInventory> {
  if (!dependencies.scopedEnv) await warmHarnessSpawnPath();
  let env: NodeJS.ProcessEnv;
  let launch: { command: string; fixedArgs: string[] };
  try {
    env = (dependencies.scopedEnv ?? harnessSpawnEnv)(familiarId);
    launch = (dependencies.launch ?? agyLaunchCommand)(env);
  } catch {
    return { models: [], provenance: "unavailable" };
  }
  const now = dependencies.now ?? Date.now;
  const key = scopeKey(familiarId, launch.command);
  const file = (dependencies.cacheFile ?? defaultCacheFile)();
  const recent = fresh.get(key);
  if (recent && !dependencies.forceRefresh && now() - recent.at < FRESH_MS) {
    return { models: copyOptions(recent.models), provenance: "cached" };
  }
  if (dependencies.staleOk && !dependencies.forceRefresh) {
    const remembered = lastGood.get(key) ?? cleanOptions((await readDisk(file)).entries[key]?.models);
    if (remembered.length) {
      lastGood.set(key, remembered);
      return { models: copyOptions(remembered), provenance: "cached" };
    }
  }

  let discovery = inFlight.get(key);
  if (!discovery) {
    discovery = (async () => {
      const result = await (dependencies.run ?? runAgyCommand)(
        launch.command,
        [...launch.fixedArgs, "models"],
        env,
        dependencies.timeoutMs ?? TIMEOUT_MS,
        MAX_BYTES,
      );
      if (result.code !== 0) return null;
      const models = agyFamiliesToOptions(parseAgyModels(result.stdout));
      return models.length ? models : null;
    })().catch(() => null).finally(() => {
      if (inFlight.get(key) === discovery) inFlight.delete(key);
    });
    inFlight.set(key, discovery);
  }
  const models = await discovery;
  if (models) {
    fresh.set(key, { at: now(), models });
    lastGood.set(key, models);
    await writeDisk(file, key, models, now());
    return { models: copyOptions(models), provenance: "live" };
  }
  const remembered = lastGood.get(key) ?? cleanOptions((await readDisk(file)).entries[key]?.models);
  if (remembered.length) {
    lastGood.set(key, remembered);
    return { models: copyOptions(remembered), provenance: "cached" };
  }
  return { models: [], provenance: "unavailable" };
}
