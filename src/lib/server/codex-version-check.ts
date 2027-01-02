/**
 * Decide whether Cave can use the installed Codex directly (#7388).
 *
 * Versions Cave ships an entry for need nothing. For any other stable version,
 * Cave runs `codex-self-check.ts` once for that exact program and remembers the
 * answer. Until a version passes, chats use the Coven transport, so a check can
 * delay a better connection but never a reply.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import {
  CODEX_BOOTSTRAP_SCHEMAS,
  codexProbeEnv,
  codexSelfCheckCandidate,
  discoverCachedCodexRuntime,
  productionCodexSchemaSources,
  type CodexEventSchema,
  type CodexRuntimeReport,
  type CodexSchemaSources,
} from "../codex-compatibility.ts";
import { caveHome } from "../coven-paths.ts";
import { writeJsonAtomic } from "./atomic-write.ts";
import { runCodexSelfCheck, type CodexSelfCheckInput, type CodexSelfCheckResult } from "./codex-self-check.ts";
import { resolveExecutableStatIdentity } from "./executable-identity.ts";

/** Raise this when Cave's parser or the check changes what it can read. */
const CHECK_REVISION = 1;
/** How long one message waits for a check before using the Coven transport. */
const WAIT_MS = 4_000;
const RETRY_FAILED_MS = 24 * 60 * 60_000;
const RETRY_INCONCLUSIVE_MS = 10 * 60_000;
const MAX_ENTRIES = 8;

type Entry = {
  key: string;
  version: string;
  revision: number;
  checkedAt: number;
  passed: boolean;
  resume: boolean;
  warm: boolean;
  /** Why it failed. `live-turn` means a real reply was unreadable. */
  reason?: string;
};

export type CodexVersionCheckDeps = {
  probe?: typeof discoverCachedCodexRuntime;
  sources?: () => Promise<CodexSchemaSources>;
  identity?: typeof resolveExecutableStatIdentity;
  check?: (input: CodexSelfCheckInput) => Promise<CodexSelfCheckResult>;
  storePath?: string;
  now?: () => number;
  waitMs?: number;
};

const running = new Map<string, Promise<Entry | null>>();
const inconclusiveUntil = new Map<string, number>();
/** This process's own answers, for when the file can't be written. */
const unsaved = new Map<string, Entry>();

export function clearCodexVersionChecks(): void {
  running.clear();
  inconclusiveUntil.clear();
  unsaved.clear();
}

/** `COVEN_CAVE_CODEX_SELF_CHECK=0` keeps unknown versions on the Coven transport. */
export function codexSelfCheckEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return !["0", "false", "off", "no"].includes(env.COVEN_CAVE_CODEX_SELF_CHECK?.trim().toLowerCase() ?? "");
}

function defaultStorePath(): string {
  return path.join(/* turbopackIgnore: true */ caveHome(), "runtime-compatibility", "codex-self-check.json");
}

function isEntry(value: unknown): value is Entry {
  const entry = value as Entry | null;
  return !!entry && typeof entry === "object"
    && typeof entry.key === "string"
    && typeof entry.version === "string"
    && entry.revision === CHECK_REVISION
    && Number.isFinite(entry.checkedAt)
    && typeof entry.passed === "boolean"
    && typeof entry.resume === "boolean"
    && typeof entry.warm === "boolean";
}

async function readEntries(storePath: string): Promise<Entry[]> {
  try {
    const document = JSON.parse(await readFile(/* turbopackIgnore: true */ storePath, "utf8")) as { entries?: unknown };
    return Array.isArray(document.entries) ? document.entries.filter(isEntry) : [];
  } catch {
    return [];
  }
}

async function saveEntries(storePath: string, entries: Entry[]): Promise<boolean> {
  const newest = [...entries].sort((left, right) => right.checkedAt - left.checkedAt).slice(0, MAX_ENTRIES);
  try {
    await mkdir(/* turbopackIgnore: true */ path.dirname(storePath), { recursive: true });
    await writeJsonAtomic(storePath, { format: 1, entries: newest });
    return true;
  } catch {
    return false;
  }
}

async function check(
  key: string,
  input: CodexSelfCheckInput,
  version: string,
  deps: Required<Pick<CodexVersionCheckDeps, "check" | "storePath" | "now">>,
): Promise<Entry | null> {
  const result = await deps.check(input);
  if (result.outcome === "inconclusive") {
    inconclusiveUntil.set(key, deps.now() + RETRY_INCONCLUSIVE_MS);
    console.warn(`[codex] Cave couldn't check Codex ${version} (${result.reason}); using the Coven transport and trying again later`);
    return null;
  }
  const passed = result.outcome === "passed";
  const entry: Entry = {
    key,
    version,
    revision: CHECK_REVISION,
    checkedAt: deps.now(),
    passed,
    resume: passed && result.resume,
    warm: passed && result.warm,
    ...(result.outcome === "failed" ? { reason: result.reason } : {}),
  };
  if (!passed) console.warn(`[codex] Cave can't read Codex ${version} yet (${entry.reason}); using the Coven transport`);
  const others = (await readEntries(deps.storePath)).filter((other) => other.key !== key);
  if (await saveEntries(deps.storePath, [entry, ...others])) unsaved.delete(key);
  else unsaved.set(key, entry);
  return entry;
}

async function within<T>(work: Promise<T>, waitMs: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), waitMs); })]);
  } finally {
    clearTimeout(timer);
  }
}

/** The installed Codex, and the parsers Cave may use for it. */
export async function discoverUsableCodexRuntime(
  launch: { command: string; fixedArgs: readonly string[]; env: NodeJS.ProcessEnv },
  overrides: CodexVersionCheckDeps = {},
): Promise<{ report: CodexRuntimeReport; sources: CodexSchemaSources }> {
  const env = codexProbeEnv(launch.env);
  const [report, sources] = await Promise.all([
    (overrides.probe ?? discoverCachedCodexRuntime)({ command: launch.command, fixedArgs: launch.fixedArgs }, undefined, env),
    (overrides.sources ?? productionCodexSchemaSources)()
      .catch((): CodexSchemaSources => [{ source: "builtin", schemas: CODEX_BOOTSTRAP_SCHEMAS }]),
  ]);
  const candidate = codexSelfCheckEnabled() ? codexSelfCheckCandidate(report, sources) : null;
  if (!candidate || !report.version) return { report, sources };
  const identity = await (overrides.identity ?? resolveExecutableStatIdentity)(launch.command, env, launch.fixedArgs);
  if (!identity) return { report, sources };
  const key = createHash("sha256").update(`${report.version}\0${identity}`).digest("hex");
  const entry = await entryFor(key, launch, env, report, candidate, overrides);
  if (!entry?.passed) return { report, sources };
  return {
    report: {
      ...report,
      capabilities: {
        ...report.capabilities,
        resumeJson: report.capabilities.resumeJson === true && entry.resume,
        appServer: entry.warm,
      },
    },
    sources: [...sources, { source: "self-check", schemas: [candidate] }],
  };
}

async function entryFor(
  key: string,
  launch: { command: string; fixedArgs: readonly string[] },
  env: NodeJS.ProcessEnv,
  report: CodexRuntimeReport,
  schema: CodexEventSchema,
  overrides: CodexVersionCheckDeps,
): Promise<Entry | null> {
  const now = overrides.now ?? Date.now;
  const storePath = overrides.storePath ?? defaultStorePath();
  let work = running.get(key);
  if (!work) {
    const known = unsaved.get(key) ?? (await readEntries(storePath)).find((entry) => entry.key === key);
    const settled = known && (known.passed || known.reason === "live-turn" || now() - known.checkedAt < RETRY_FAILED_MS);
    if (settled) return known;
    if ((inconclusiveUntil.get(key) ?? 0) > now()) return null;
    // Another message may have started the check while the file was being read.
    work = running.get(key);
    if (!work) {
      work = check(
        key,
        { command: launch.command, fixedArgs: launch.fixedArgs, env, capabilities: report.capabilities, schema },
        report.version!,
        { check: overrides.check ?? runCodexSelfCheck, storePath, now },
      ).catch(() => null).finally(() => running.delete(key));
      running.set(key, work);
    }
  }
  return within(work, overrides.waitMs ?? WAIT_MS);
}

/**
 * A real turn ended with no reply and events Cave couldn't read, so the check
 * missed something. Stop using this version directly until Codex or Cave changes.
 */
export async function distrustCodexVersion(version: string, storePath = defaultStorePath()): Promise<void> {
  const distrust = (entry: Entry): Entry => entry.version === version && entry.passed
    ? { ...entry, passed: false, resume: false, warm: false, reason: "live-turn" }
    : entry;
  const entries = (await readEntries(storePath)).map(distrust);
  const saved = await saveEntries(storePath, entries);
  for (const entry of saved ? [...unsaved.values()] : [...unsaved.values(), ...entries]) unsaved.set(entry.key, distrust(entry));
}
