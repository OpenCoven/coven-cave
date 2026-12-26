// Whether the installed Coven can run the Antigravity CLI (#6856).
//
// Workflows, flows, research missions and the one-shot board helpers launch
// through the Coven daemon or `coven run`. Coven's `agy` recipe, with the
// stream protocol those helpers read, arrived in OpenCoven/coven 8377a2eb,
// which also added `coven adapter models`. Coven 0.5.2 still lists `agy` from
// Cave's registry manifest, since Cave passes its adapters folder, but it
// passes a stream run's prompt as an argument that `agy` rejects. So both
// tests apply: `coven adapter --help` lists `models`, and `coven adapter list
// --json` lists `agy` as available. Anything else keeps the refusal.
//
// Read at most once a minute; a written manifest clears the cache.

import { spawn } from "node:child_process";
import { covenLaunchCommand, covenWrapperSpawnEnv } from "../coven-bin.ts";
import { ensureAdapterManifestScaffold } from "./adapter-manifest-scaffold.ts";

/** ready: Coven runs AGY. unavailable: this Coven has the recipe but can't run `agy`. unsupported: this Coven has no AGY recipe. */
export type CovenAgySupport = "ready" | "unavailable" | "unsupported";

const CACHE_MS = 60_000;
const TIMEOUT_MS = 3_000;

export function covenAgySupportFromAdapterList(output: string): CovenAgySupport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    return "unsupported";
  }
  if (!Array.isArray(parsed)) return "unsupported";
  const entry = parsed.find(
    (item): item is { id: unknown; available?: unknown } =>
      typeof item === "object" && item !== null && (item as { id?: unknown }).id === "agy",
  );
  if (!entry) return "unsupported";
  return entry.available === true ? "ready" : "unavailable";
}

/** True when `coven adapter --help` lists the `models` subcommand from 8377a2eb. */
export function covenAdapterHelpHasModels(help: string): boolean {
  return /^\s+models\s/m.test(help);
}

export type CovenAgySupportDeps = {
  /** Resolves with a `coven` command's stdout, or null when it can't run or fails. */
  runCoven?: (args: readonly string[]) => Promise<string | null>;
  ensureManifest?: () => Promise<boolean>;
  now?: () => number;
};

let cached: { at: number; support: CovenAgySupport } | null = null;

export function resetCovenAgySupportCache(): void {
  cached = null;
}

export async function readCovenAgySupport(deps: CovenAgySupportDeps = {}): Promise<CovenAgySupport> {
  const now = deps.now ?? Date.now;
  // A familiar set to AGY before the registry carried it has no manifest yet.
  const wrote = await (deps.ensureManifest ?? (() => ensureAdapterManifestScaffold("agy")))().catch(() => false);
  if (!wrote && cached && now() - cached.at < CACHE_MS) return cached.support;
  const run = deps.runCoven ?? runCovenCommand;
  const [help, list] = await Promise.all([
    run(["adapter", "--help"]).catch(() => null),
    run(["adapter", "list", "--json"]).catch(() => null),
  ]);
  // A Coven with the recipe that doesn't list `agy` as available is a setup
  // problem on this computer, not an old Coven.
  const support: CovenAgySupport = help === null || list === null || !covenAdapterHelpHasModels(help)
    ? "unsupported"
    : covenAgySupportFromAdapterList(list) === "ready" ? "ready" : "unavailable";
  cached = { at: now(), support };
  return support;
}

function runCovenCommand(args: readonly string[]): Promise<string | null> {
  return new Promise((resolve) => {
    let launch;
    try {
      launch = covenLaunchCommand();
    } catch {
      resolve(null);
      return;
    }
    let out = "";
    let settled = false;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    let child;
    try {
      child = spawn(launch.command, [...launch.fixedArgs, ...args], {
        windowsHide: true,
        env: covenWrapperSpawnEnv(),
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {
      resolve(null);
      return;
    }
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      finish(null);
    }, TIMEOUT_MS);
    child.stdout?.on("data", (chunk: Buffer) => {
      if (out.length < 256 * 1024) out += chunk.toString("utf8");
    });
    child.on("error", () => finish(null));
    child.on("close", (code) => finish(code === 0 ? out : null));
  });
}
