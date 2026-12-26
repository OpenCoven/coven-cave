// The Antigravity CLI's quota, read from `agy usage --json` (#6854).
//
// The command starts no turn and spends no quota; it takes about 1.7 s and
// fails at once when AGY is signed out. A good read is cached for a minute
// per launcher and familiar, so a chat that refreshes its usage chip after
// every turn runs it at most once a minute. A failed read is not cached and
// returns null: the chip then falls back to Cave's local transcript count.

import { createHash } from "node:crypto";
import { agyLaunchCommand } from "../agy-bin.ts";
import { parseAgyQuota, type AgyQuotaGroup } from "../agy-quota.ts";
import { harnessSpawnEnv, warmHarnessSpawnPath } from "../harness-spawn-env.ts";
import { runAgyCommand, type AgyModelDependencies } from "./agy-models.ts";

export type AgyQuotaDependencies = {
  run?: AgyModelDependencies["run"];
  scopedEnv?: (familiarId?: string | null) => NodeJS.ProcessEnv;
  launch?: (env: NodeJS.ProcessEnv) => { command: string; fixedArgs: string[] };
  now?: () => number;
};

const FRESH_MS = 60_000;
const TIMEOUT_MS = 10_000;
const MAX_BYTES = 64 * 1024;

const cache = new Map<string, { at: number; groups: AgyQuotaGroup[] }>();
const inFlight = new Map<string, Promise<AgyQuotaGroup[] | null>>();

export function clearAgyQuotaCache(): void {
  cache.clear();
  inFlight.clear();
}

function copy(groups: readonly AgyQuotaGroup[]): AgyQuotaGroup[] {
  return groups.map((group) => ({
    ...group,
    models: [...group.models],
    buckets: group.buckets.map((bucket) => ({ ...bucket })),
  }));
}

/** AGY's quota groups for this familiar's environment, or null. */
export async function readAgyQuota(
  familiarId?: string | null,
  dependencies: AgyQuotaDependencies = {},
): Promise<AgyQuotaGroup[] | null> {
  if (!dependencies.scopedEnv) await warmHarnessSpawnPath();
  let env: NodeJS.ProcessEnv;
  let launch: { command: string; fixedArgs: string[] };
  try {
    env = (dependencies.scopedEnv ?? harnessSpawnEnv)(familiarId);
    launch = (dependencies.launch ?? agyLaunchCommand)(env);
  } catch {
    return null;
  }
  const now = dependencies.now ?? Date.now;
  const key = createHash("sha256").update(`${familiarId ?? ""}\u0000${launch.command}`).digest("hex").slice(0, 32);
  const cached = cache.get(key);
  if (cached && now() - cached.at < FRESH_MS) return copy(cached.groups);

  let pending = inFlight.get(key);
  if (!pending) {
    pending = (async () => {
      const result = await (dependencies.run ?? runAgyCommand)(
        launch.command,
        [...launch.fixedArgs, "usage", "--json"],
        env,
        TIMEOUT_MS,
        MAX_BYTES,
      );
      if (result.code !== 0) return null;
      const groups = parseAgyQuota(result.stdout);
      return groups && groups.length ? groups : null;
    })().catch(() => null).finally(() => {
      if (inFlight.get(key) === pending) inFlight.delete(key);
    });
    inFlight.set(key, pending);
  }
  const groups = await pending;
  if (!groups) return null;
  cache.set(key, { at: now(), groups });
  return copy(groups);
}
