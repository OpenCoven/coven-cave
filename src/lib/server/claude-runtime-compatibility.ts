import { spawn } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { caveHome } from "../coven-paths.ts";
import { covenSpawnEnv } from "../coven-bin.ts";
import { pickVersionLine } from "../harness-version.ts";
import {
  CLAUDE_COMPATIBILITY_PROFILES,
  resolveRuntimeCompatibility,
  RuntimeCompatibilityCache,
  type CompatibilityResolution,
  type RuntimeCapability,
  type RuntimeCompatibilityReport,
} from "../runtime-compatibility.ts";
import { writeJsonAtomic } from "./atomic-write.ts";

const PROBE_TTL_MS = 60_000;
const PROBE_MAX_OUTPUT_BYTES = 64 * 1024;
const PROBE_FORCE_KILL_GRACE_MS = 250;
// Metadata probes never need provider credentials, Cave configuration, or
// arbitrary launcher variables. Keep the executable-discovery and OS runtime
// variables required by CLI shims, but do not hand a PATH-resolved binary any
// secrets merely to answer --version/--help.
const PROBE_ENV_KEYS = new Set([
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "WINDIR",
  "COMSPEC",
  "HOME",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "TEMP",
  "TMP",
  "TMPDIR",
]);
// Cache a probe only until either the ordinary probe TTL or the selected
// profile's expiry, whichever arrives first. Otherwise a profile that expires
// during the 60-second TTL could remain enabled after its trust window ends.
type InstalledClaudeRuntime = { compatibility: CompatibilityResolution; version: string | null };
type ClaudeProbeDependencies = { version?: () => Promise<string | null>; help?: () => Promise<string | null>; now?: () => number };
let cached: { value: InstalledClaudeRuntime; validUntil: number } | null = null;
let profileCache = new RuntimeCompatibilityCache();
let profileCacheLoaded = false;
// Once a durable high-water mark exists, a corrupt or older selectable cache
// must not silently fall back to bundled profiles. A newer profile may be a
// security correction for the same CLI range, so selecting the bundle here
// would turn cache loss into a rollback after restart.
let profileCacheTrustFailure = false;
let refreshQueue: Promise<void> = Promise.resolve();

/** Remove credentials and configuration from the direct Claude metadata probe.
 * Exported so the privacy boundary can be regression-tested without spawning a
 * local executable. */
export function claudeProbeEnvironment(env: Record<string, string | undefined>): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(env).filter(([key, value]) => value !== undefined && PROBE_ENV_KEYS.has(key.toUpperCase())),
  );
}

type ProfileCacheDocument = { schemaVersion: 1; profiles: unknown[] };
type ProfileCacheIdentity = { id: string; sequence: number; contentHash: string };
type ProfileCacheWatermark = {
  schemaVersion: 1;
  maxSequence: number;
  /** Identity of the complete accepted snapshot, not merely its high-water mark. */
  profiles: ProfileCacheIdentity[];
};

const BUNDLED_PROFILE_MAX_SEQUENCE = Math.max(...CLAUDE_COMPATIBILITY_PROFILES.map((profile) => profile.sequence));
// This companion record is an append-only high-water mark. It is written
// before the selectable cache: a crash can leave a profile unavailable, but
// can never make an older signed profile selectable after a restart.
let acceptedProfileSequence = BUNDLED_PROFILE_MAX_SEQUENCE;
let acceptedProfileIdentities = profileCacheIdentities(CLAUDE_COMPATIBILITY_PROFILES)!;

function profileCachePath(): string {
  return path.join(/* turbopackIgnore: true */ caveHome(), "runtime-compatibility", "claude.json");
}

function profileCacheWatermarkPath(): string {
  return path.join(/* turbopackIgnore: true */ caveHome(), "runtime-compatibility", "claude-watermark.json");
}

function profileCacheIdentities(profiles: readonly unknown[]): ProfileCacheIdentity[] | null {
  if (profiles.length === 0) return null;
  const identities: ProfileCacheIdentity[] = [];
  for (const profile of profiles) {
    if (!profile || typeof profile !== "object" || Array.isArray(profile)) return null;
    const { id, sequence, contentHash } = profile as {
      id?: unknown;
      sequence?: unknown;
      contentHash?: unknown;
    };
    if (
      typeof id !== "string" ||
      !id ||
      typeof sequence !== "number" ||
      !Number.isSafeInteger(sequence) ||
      sequence < 1 ||
      typeof contentHash !== "string" ||
      !contentHash
    ) return null;
    identities.push({ id, sequence, contentHash });
  }
  return identities.sort((a, b) => a.sequence - b.sequence || a.id.localeCompare(b.id));
}

function sameProfileCacheIdentities(
  first: readonly ProfileCacheIdentity[],
  second: readonly ProfileCacheIdentity[],
): boolean {
  return first.length === second.length && first.every((profile, index) =>
    profile.id === second[index]?.id &&
    profile.sequence === second[index]?.sequence &&
    profile.contentHash === second[index]?.contentHash,
  );
}

function isProfileCacheWatermark(value: unknown): value is ProfileCacheWatermark {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const watermark = value as ProfileCacheWatermark;
  const identities = profileCacheIdentities(watermark.profiles ?? []);
  return watermark.schemaVersion === 1 &&
    Number.isSafeInteger(watermark.maxSequence) &&
    watermark.maxSequence >= BUNDLED_PROFILE_MAX_SEQUENCE &&
    identities !== null &&
    Math.max(...identities.map((profile) => profile.sequence)) === watermark.maxSequence;
}

/** Load a previous accepted profile set before probing. A corrupt, stale, or
 * rollback cache is ignored; the bundled last-known-good profiles remain. */
export async function loadClaudeCompatibilityCache(
  dependencies: {
    read?: (path: string) => Promise<string>;
    path?: string;
    readWatermark?: (path: string) => Promise<string>;
    watermarkPath?: string;
  } = {},
): Promise<void> {
  if (profileCacheLoaded && !dependencies.read) return;
  let durableWatermark: ProfileCacheWatermark | null = null;
  try {
    const readWatermark = dependencies.readWatermark
      ?? (dependencies.read ? undefined : (target: string) => readFile(target, "utf8"));
    if (readWatermark) {
      try {
        const watermark = JSON.parse(await readWatermark(dependencies.watermarkPath ?? profileCacheWatermarkPath())) as unknown;
        // A malformed durable high-water mark is a trust failure, not an
        // invitation to reload a potentially rolled-back cache snapshot.
        if (!isProfileCacheWatermark(watermark)) {
          profileCacheTrustFailure = true;
          return;
        }
        durableWatermark = watermark;
        acceptedProfileSequence = Math.max(acceptedProfileSequence, watermark.maxSequence);
        acceptedProfileIdentities = watermark.profiles;
      } catch (error) {
        // No watermark exists on a first run. Keep the signed bundled profile
        // sequence as the immutable genesis floor.
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          profileCacheTrustFailure = true;
          return;
        }
      }
    }
    const raw = await (dependencies.read ?? ((target) => readFile(target, "utf8")))(dependencies.path ?? profileCachePath());
    const document = JSON.parse(raw) as ProfileCacheDocument;
    const identities = document?.schemaVersion === 1 && Array.isArray(document.profiles)
      ? profileCacheIdentities(document.profiles)
      : null;
    // With a durable watermark, the selectable snapshot must agree with that
    // exact high-water mark. A cache ahead of the watermark is also suspect:
    // if it were accepted, later deletion of that cache would let a lower
    // signed snapshot become selectable from the stale watermark.
    if (identities !== null && durableWatermark &&
      Math.max(...identities.map((profile) => profile.sequence)) === acceptedProfileSequence &&
      sameProfileCacheIdentities(identities, durableWatermark.profiles)
    ) {
      if (!profileCache.refresh(document.profiles) && durableWatermark) {
        profileCacheTrustFailure = true;
      }
    } else if (
      identities !== null &&
      !durableWatermark &&
      sameProfileCacheIdentities(identities, acceptedProfileIdentities)
    ) {
      // A first-run cache may mirror the shipped bundle before there is a
      // durable watermark. Do not let any other cache snapshot establish its
      // own trust anchor merely by being present on disk.
      profileCache.refresh(document.profiles);
    } else if (durableWatermark || identities !== null) {
      profileCacheTrustFailure = true;
    }
  } catch {
    // Offline first run and a rejected cache both safely retain the bundle.
    // Once a durable high-water mark exists, however, retaining the bundle
    // would be a rollback to a profile known to be older than accepted state.
    if (durableWatermark) profileCacheTrustFailure = true;
  }
  if (!dependencies.read) profileCacheLoaded = true;
}

/** Accept a registry-validated profile set and persist it atomically. This is
 * intentionally an input boundary: future registry transports call this after
 * signature/provenance verification, never before. */
export async function refreshClaudeCompatibilityProfiles(
  profiles: readonly unknown[],
  dependencies: {
    write?: (path: string, value: ProfileCacheDocument) => Promise<void>;
    path?: string;
    writeWatermark?: (path: string, value: ProfileCacheWatermark) => Promise<void>;
    watermarkPath?: string;
    read?: (path: string) => Promise<string>;
    readWatermark?: (path: string) => Promise<string>;
  } = {},
): Promise<boolean> {
  // A refresh can be the first compatibility operation after startup. Load the
  // durable high-water mark before evaluating its candidate set; otherwise a
  // stale process could overwrite a newer on-disk watermark with an older,
  // still-valid signed snapshot.
  if (!profileCacheLoaded) {
    await loadClaudeCompatibilityCache({
      read: dependencies.read,
      path: dependencies.path,
      readWatermark: dependencies.readWatermark,
      watermarkPath: dependencies.watermarkPath,
    });
  }
  let accepted = false;
  const refresh = async () => {
    // Do not publish the freshly accepted set until its replacement file is
    // durable. A failed write must leave both the in-memory resolver and the
    // on-disk last-known-good snapshot unchanged.
    const next = new RuntimeCompatibilityCache(profileCache.current());
    if (!next.refresh(profiles)) return;
    const document = { schemaVersion: 1 as const, profiles: [...next.current()] };
    const identities = profileCacheIdentities(document.profiles);
    if (!identities) return;
    const maximum = Math.max(...identities.map((profile) => profile.sequence));
    if (maximum < acceptedProfileSequence) return;
    // Persist the monotonic trust anchor first. If the process stops before
    // the profile file is promoted, the same signed snapshot may be retried,
    // but an older cache can never become selectable after restart.
    const identityChanged = !sameProfileCacheIdentities(identities, acceptedProfileIdentities);
    if (maximum > acceptedProfileSequence || identityChanged) {
      const watermark = { schemaVersion: 1 as const, maxSequence: maximum, profiles: identities };
      let durableWatermarkWritten = false;
      if (dependencies.writeWatermark) {
        await dependencies.writeWatermark(dependencies.watermarkPath ?? profileCacheWatermarkPath(), watermark);
        durableWatermarkWritten = true;
      } else if (!dependencies.write) {
        const target = dependencies.watermarkPath ?? profileCacheWatermarkPath();
        await mkdir(path.dirname(target), { recursive: true });
        await writeJsonAtomic(target, watermark);
        durableWatermarkWritten = true;
      }
      // Keep the current process on the same high-water mark as disk even if
      // the following profile promotion fails. Retrying the same signed set
      // is allowed; accepting a lower one is not.
      acceptedProfileSequence = maximum;
      // The durable rollback barrier is now ahead of the selectable cache.
      // Fail closed during this promotion (and permanently if it throws):
      // continuing to resolve from `profileCache` here would select a profile
      // known to be older than the durable high-water mark until restart.
      if (durableWatermarkWritten) {
        profileCacheTrustFailure = true;
        cached = null;
      }
    }
    if (dependencies.write) {
      await dependencies.write(dependencies.path ?? profileCachePath(), document);
    } else {
      const target = dependencies.path ?? profileCachePath();
      await mkdir(path.dirname(target), { recursive: true });
      await writeJsonAtomic(target, document);
    }
    profileCache = next;
    profileCacheTrustFailure = false;
    acceptedProfileSequence = Math.max(acceptedProfileSequence, maximum);
    acceptedProfileIdentities = identities;
    // The probe cache contains a completed resolution rather than just raw
    // probe output. It may have selected a fallback for a profile that this
    // refresh just added, so it cannot survive a successful publication.
    cached = null;
    accepted = true;
  };
  const pending = refreshQueue.then(refresh, refresh);
  refreshQueue = pending.then(() => undefined, () => undefined);
  await pending;
  return accepted;
}

/** Test-only reset that models a new server process with no in-memory cache. */
export function resetClaudeCompatibilityCacheForTest(): void {
  cached = null;
  profileCache = new RuntimeCompatibilityCache();
  profileCacheLoaded = false;
  profileCacheTrustFailure = false;
  refreshQueue = Promise.resolve();
  acceptedProfileSequence = BUNDLED_PROFILE_MAX_SEQUENCE;
  acceptedProfileIdentities = profileCacheIdentities(CLAUDE_COMPATIBILITY_PROFILES)!;
}

function runClaude(args: string[]): Promise<string | null> {
  try {
    // A Windows npm .cmd shim requires the shell bridge. Probe arguments
    // come from this module, and the environment contains no credentials.
    const child = spawn("claude", args, {
      env: claudeProbeEnvironment(covenSpawnEnv()) as NodeJS.ProcessEnv,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      shell: process.platform === "win32",
    });
    return collectClaudeProbeOutput(child, {
      timeoutMs: 2_500,
      maxOutputBytes: PROBE_MAX_OUTPUT_BYTES,
      forceKillGraceMs: PROBE_FORCE_KILL_GRACE_MS,
    });
  } catch {
    return Promise.resolve(null);
  }
}

export function collectClaudeProbeOutput(
  child: ReturnType<typeof spawn>,
  { timeoutMs, maxOutputBytes, forceKillGraceMs, unrefForceKillTimer = false }: {
    timeoutMs: number;
    maxOutputBytes: number;
    forceKillGraceMs: number;
    unrefForceKillTimer?: boolean;
  },
): Promise<string | null> {
  return new Promise((resolve) => {
    let output = "";
    let outputBytes = 0;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let forceKillTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(value);
    };
    const terminate = () => {
      try {
        child.kill("SIGTERM");
      } catch {
        // A process that already exited needs no further cleanup.
        return;
      }
      // A broken local shim can ignore SIGTERM. Do not leave an untrusted
      // probe process behind after the request has already timed out.
      forceKillTimer ??= setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          /* process already exited */
        }
      }, forceKillGraceMs);
      if (unrefForceKillTimer) forceKillTimer.unref?.();
    };
    const capture = (chunk: unknown) => {
      if (settled) return;
      const text = String(chunk);
      outputBytes += Buffer.byteLength(text);
      if (outputBytes > maxOutputBytes) {
        terminate();
        finish(null);
        return;
      }
      output += text;
    };
    timer = setTimeout(() => {
      terminate();
      // A broken shim can ignore SIGTERM or leave a descendant holding its
      // pipes open. The compatibility probe must not hold a chat request
      // indefinitely waiting for a `close` event after its bounded deadline.
      finish(null);
    }, timeoutMs);
    child.stdout?.on("data", capture);
    child.stderr?.on("data", capture);
    child.on("error", () => {
      finish(null);
    });
    child.on("close", (code) => {
      if (forceKillTimer) clearTimeout(forceKillTimer);
      // Some failed invocations print their installed version before reporting
      // an error. Treat every non-zero exit as a failed probe so that banner
      // text can never select a tool-envelope profile.
      finish(code === 0 ? output : null);
    });
  });
}

function claudeAdvertisesStreamJson(help: string): boolean {
  // Do not look for the two tokens anywhere in the help text: an unsupported
  // CLI can mention a removed `stream-json` protocol in prose while separately
  // offering an `--output-format` option that no longer accepts it. Restrict
  // the match to the output-format option paragraph, which Claude's help keeps
  // indented more narrowly than its wrapped description lines.
  const outputFormatParagraph = /^(?: {0,8})(?:-\w,\s*)?--output-format\b[\s\S]*?(?=^(?: {0,8})(?:-\w,\s*)?--[a-z][\w-]*\b|$(?![\s\S]))/im.exec(help)?.[0];
  return /\bstream-json\b/i.test(outputFormatParagraph ?? "");
}

/** Probe only documented local CLI metadata. Output is reduced to a version and
 * allowlisted capability names before it reaches compatibility selection. */
export async function resolveInstalledClaudeCompatibility(
  dependencies: ClaudeProbeDependencies = {},
): Promise<CompatibilityResolution> {
  return (await resolveInstalledClaudeRuntime(dependencies)).compatibility;
}

/** Keep the exact probed version beside its compatibility decision. A profile
 * range is not the installed version, including on the degraded text path. */
export async function resolveInstalledClaudeRuntime(
  dependencies: ClaudeProbeDependencies = {},
): Promise<InstalledClaudeRuntime> {
  const now = dependencies.now?.() ?? Date.now();
  if (!dependencies.version && !dependencies.help && cached && now < cached.validUntil) return cached.value;
  await loadClaudeCompatibilityCache();
  const [versionOutput, helpOutput] = await Promise.all([
    (dependencies.version ?? (() => runClaude(["--version"])))(),
    (dependencies.help ?? (() => runClaude(["--help"])))(),
  ]);
  const version = versionOutput ? pickVersionLine(versionOutput) : null;
  const capabilities: RuntimeCapability[] = [];
  const help = helpOutput ?? "";
  if (claudeAdvertisesStreamJson(help)) capabilities.push("stream-json");
  // Profile selection proves the versioned message-envelope contract. The CLI
  // help has no independent documented tool-envelope capability, so do not
  // fabricate one from the generic stream-json flag.
  if (/pre_tool_use|post_tool_use/i.test(help)) capabilities.push("tool-hooks");
  // A version alone is not enough to assert the stream capability: when
  // `--help` failed or timed out we cannot distinguish an unsupported binary
  // from one that simply was not probed. Keep that failure on the conservative
  // text-only path and give the user the truthful probe diagnostic instead of
  // claiming the installation lacks a capability we never observed.
  const report: RuntimeCompatibilityReport = {
    runtime: "claude",
    version,
    capabilities,
    probe: version && helpOutput !== null ? "ok" : "failed",
  };
  const resolution = profileCacheTrustFailure
    ? { kind: "fallback", reason: "invalid-profile" } as const
    : resolveRuntimeCompatibility(report, profileCache.current(), new Date(now));
  const installed = {
    compatibility: resolution,
    version: version?.match(/(?:^|\s)(v?\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.-]+)?)(?=\s|$)/)?.[1] ?? null,
  };
  if (!dependencies.version && !dependencies.help) {
    const profileExpiresAt = resolution.kind === "compatible" && !resolution.stale
      ? Date.parse(resolution.profile.expiresAt)
      : Number.POSITIVE_INFINITY;
    cached = {
      value: installed,
      validUntil: Math.min(now + PROBE_TTL_MS, profileExpiresAt),
    };
  }
  return installed;
}

export function claudeCompatibilityDiagnostic(resolution: CompatibilityResolution): string | null {
  if (resolution.kind === "compatible") {
    return resolution.stale
      ? "The cached Claude Code tool-activity profile has expired; stream-json tool bubbles are disabled until a trusted profile refresh succeeds, but local hook evidence will still be shown when available."
      : null;
  }
  switch (resolution.reason) {
    case "probe-failed":
      return "Claude Code compatibility could not be verified; stream-json tool bubbles are disabled, but local hook evidence will still be shown when available. Run `claude --version` and `claude --help`, then try again.";
    case "unsupported-version":
      return "This Claude Code version has no trusted stream-json tool profile yet; chat text and local hook evidence will still be shown when available.";
    case "missing-capability":
      return "This Claude Code installation does not advertise the stream capability needed for stream-json tool bubbles; chat text and local hook evidence will still be shown when available.";
    default:
      return "Claude Code stream-json tool profiles are unavailable or invalid; chat text and local hook evidence will still be shown when available.";
  }
}
