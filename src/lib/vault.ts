/**
 * Cave Vault — resolves environment-owned, encrypted, and provider-backed secrets
 *
 * vault.yaml maps ENV_VAR_NAME to storage metadata or an op:// / dl:// reference.
 *
 * Resolution priority:
 *   1. Already in process.env (e.g. set by .env.local or OS env) → use as-is
 *   2. Writable .env.local legacy fallback → use as-is
 *   3. Local encrypted vault → decrypt into process memory
 *   4. vault.yaml has a ref for this key → resolve through its provider CLI
 *   5. undefined
 *
 * The vault.yaml mapping declares which backend a key uses: when it carries a
 * ref (and is not declared `storage: "encrypted"`), the ref wins — a stale or
 * orphaned entry left behind in the local encrypted store must never shadow it.
 *
 * Resolved values whose keys cannot steer the server runtime are cached in
 * process.env for the lifetime of the process so subsequent calls are instant.
 * The raw secret value is NEVER written to any file — it lives only in process
 * memory.
 */

import { execFile, execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { parse as parseYaml } from "yaml";
import { isInheritedProcessModeEnvKey, isSidecarInternalEnvKey, scrubSidecarInternalEnv } from "./child-spawn-env.ts";
import { caveHome } from "./coven-paths.ts";
import { readEnvLocalAll, readEnvLocalValue } from "./env-file.ts";
import { getLocalEncryptedSecret, hasLocalEncryptedSecret } from "./local-encrypted-vault.ts";
import { vaultStorageForReference, type VaultStorageId } from "./vault-storage.ts";

// ── Types ─────────────────────────────────────────────────────────────────────

/**
 * Who a vault key is injected for at harness-spawn time.
 * - `"shared"` (or absent): every spawn — backward-compatible default.
 * - `string[]`: only harness sessions of the listed familiar ids; an empty
 *   list grants nobody (the Cave server can still resolve the key itself).
 */
export type VaultScope = "shared" | string[];

export type VaultEntry = {
  ref?: string;
  /** A saved user choice, needed when a reference matches a legacy app default. */
  providerAccessConfirmed?: boolean;
  storage?: VaultStorageId;
  description?: string;
  required?: boolean;
  scope?: VaultScope;
};

export type VaultMap = Record<string, VaultEntry>;

// These references shipped in older builds and could be copied into user state
// without consent. Retain the entries, but require a deliberate reference save
// before resolving them. Custom references and explicit map overrides retain
// their existing behavior. This is a setup preference, not an authority grant.
const LEGACY_SHIPPED_REFERENCES = new Set([
  "op://Development/GitHub PAT/username",
  "op://Development/OpenAI API Key 2/credential",
  "op://Development/ElevenLabs API Key/credential",
]);
const LEGACY_REFERENCE_REVIEW_MESSAGE =
  "This reference matches an old Cave default. Review and save your own value or reference to allow access.";

function needsReferenceConfirmation(entry: VaultEntry | undefined): boolean {
  return !!entry?.ref
    && entry.storage !== "encrypted"
    && entry.storage !== "environment"
    && LEGACY_SHIPPED_REFERENCES.has(entry.ref)
    && entry.providerAccessConfirmed !== true
    && !process.env.COVEN_VAULT_FILE?.trim();
}

function unconfirmedReferenceStatus(key: string, entry: VaultEntry): VaultMappingStatus {
  return {
    key, ref: entry.ref ?? null, description: entry.description ?? null,
    storage: refStorage(entry.ref!), required: entry.required ?? false,
    status: "unresolved", hasValue: false, needsConfirmation: true,
    error: LEGACY_REFERENCE_REVIEW_MESSAGE,
  };
}

export type VaultSecretSource = "process-env" | "env-local" | "vault" | null;

type MirroredSecretMetadata = {
  source: Exclude<VaultSecretSource, "process-env" | null>;
  storage: Exclude<VaultStorageId, "environment"> | null;
};

const mirroredSecretMetadata = new Map<string, MirroredSecretMetadata & { digest: string }>();

function secretDigest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function currentMirroredMetadata(key: string, value: string): MirroredSecretMetadata | null {
  const metadata = mirroredSecretMetadata.get(key);
  if (!metadata) return null;
  if (metadata.digest === secretDigest(value)) return metadata;
  mirroredSecretMetadata.delete(key);
  return null;
}

// Vault keys are user/API-controlled. Never let a stored value rewrite the
// server's runtime or executable-discovery environment. Normalize before the
// lookup because Windows environment names are case-insensitive.
const VAULT_PROCESS_ENV_DENYLIST = new Set([
  "NODE_OPTIONS",
  "NPM_CONFIG_NODE_OPTIONS",
  "PATH",
  "SHELL",
  "COVEN_BIN",
  "COVEN_VAULT_FILE",
]);

export function canMirrorVaultKeyToProcessEnv(key: string): boolean {
  return (
    !VAULT_PROCESS_ENV_DENYLIST.has(key.trim().toUpperCase()) &&
    !isSidecarInternalEnvKey(key) &&
    // NODE_ENV and pnpm's lifecycle keys are a process's mode, not a secret.
    // Mirrored, a stored value would switch the server's own mode; restored
    // to a harness, an `environment` entry would read the server's NODE_ENV
    // and undo the spawn-baseline scrub (#5731).
    !isInheritedProcessModeEnvKey(key.trim().toUpperCase())
  );
}

/** Cache a resolved vault value only when the key cannot steer this process. */
export function mirrorVaultSecretToProcessEnv(
  key: string,
  value: string,
  metadata?: MirroredSecretMetadata,
): boolean {
  if (!canMirrorVaultKeyToProcessEnv(key)) return false;
  process.env[key] = value;
  if (metadata) {
    mirroredSecretMetadata.set(key, { ...metadata, digest: secretDigest(value) });
  } else {
    mirroredSecretMetadata.delete(key);
  }
  return true;
}

/** Remove only a value this process previously mirrored from the Vault. */
export function clearMirroredVaultSecretFromProcessEnv(key: string): boolean {
  const current = process.env[key];
  const mirrored = current ? currentMirroredMetadata(key, current) : null;
  mirroredSecretMetadata.delete(key);
  if (!current || !mirrored || mirrored.source !== "vault") return false;
  delete process.env[key];
  return true;
}

/**
 * Normalize a raw `scope` value from vault.yaml. Absent/`"shared"` → shared;
 * a bare familiar name → single-item grant list; malformed shapes fail closed
 * (scoped to nobody) so a typo never widens access.
 */
export function normalizeVaultScope(scope: unknown): VaultScope {
  if (scope == null) return "shared";
  if (typeof scope === "string") {
    const name = scope.trim().toLowerCase();
    return name === "" || name === "shared" ? "shared" : [name];
  }
  if (Array.isArray(scope)) {
    return scope
      .filter((name): name is string => typeof name === "string" && name.trim() !== "")
      .map((name) => name.trim().toLowerCase());
  }
  return [];
}

/** Add one familiar to an already-scoped key without ever widening it. */
export function grantVaultScope(scope: unknown, familiarId: string): VaultScope {
  const current = normalizeVaultScope(scope);
  if (current === "shared") return current;
  const normalizedId = familiarId.trim().toLowerCase();
  if (!normalizedId || current.includes(normalizedId)) return current;
  return [...current, normalizedId];
}

/** Remove only one familiar from a scoped key. Shared keys stay shared. */
export function revokeVaultScope(scope: unknown, familiarId: string): VaultScope {
  const current = normalizeVaultScope(scope);
  if (current === "shared") return current;
  const normalizedId = familiarId.trim().toLowerCase();
  if (!normalizedId) return current;
  return current.filter((id) => id !== normalizedId);
}

/** Whether a vault entry's value may be injected into a spawn for `familiarId`
 *  (no familiar context — probes, runners, the daemon — gets shared keys only). */
export function isVaultKeyGrantedTo(entry: VaultEntry | undefined, familiarId?: string | null): boolean {
  const scope = normalizeVaultScope(entry?.scope);
  if (scope === "shared") return true;
  if (!familiarId?.trim()) return false;
  return scope.includes(familiarId.trim().toLowerCase());
}

export type VaultStatus = "resolved" | "configured" | "encrypted" | "env-only" | "unresolved" | "error" | "no-ref";

export type VaultMappingStatus = {
  key: string;
  ref: string | null;
  storage: VaultStorageId | null;
  description: string | null;
  required: boolean;
  status: VaultStatus;
  hasValue: boolean;  // true if currently resolvable — never exposes the value
  needsConfirmation?: boolean;
  error?: string;
};

export type VaultSecretStatus = Pick<
  VaultMappingStatus,
  "key" | "storage" | "status" | "hasValue" | "error"
> & {
  source: VaultSecretSource;
};

// ── Paths ─────────────────────────────────────────────────────────────────────

function isBundle(): boolean {
  return process.env.COVEN_CAVE_BUNDLE === "1";
}

/**
 * Path to the vault reference-map file (no secrets — only `op://` refs).
 *
 * In packaged desktop builds the process runs with its cwd inside the
 * read-only, code-signed `.app` bundle, so editing the map in the UI (which
 * rewrites this file) must target a writable per-user location. Writing into
 * the bundle breaks its signature seal → Gatekeeper rejects the app and the
 * in-place auto-updater can no longer replace it. In bundle mode the file lives
 * under `caveHome()`. A missing user map is empty: app-shipped mappings are
 * never evidence that this user configured or authorized a secret provider.
 *
 * Resolution (first hit wins): `COVEN_VAULT_FILE` → bundle path → `<cwd>/vault.yaml`.
 */
function vaultYamlPath(): string {
  const override = process.env.COVEN_VAULT_FILE?.trim();
  if (override) return override;
  if (isBundle()) return join(/* turbopackIgnore: true */ caveHome(), "vault.yaml");
  return join(/* turbopackIgnore: true */ process.cwd(), "vault.yaml");
}

// ── Vault loader ──────────────────────────────────────────────────────────────

let _vaultMap: VaultMap | null = null;
let _vaultMapMeta: { path: string; mtimeMs: number; size: number; ino: number } | null = null;

function readVaultMap(strict: boolean): { map: VaultMap; meta: typeof _vaultMapMeta } {
  const vaultYaml = vaultYamlPath();
  if (!existsSync(/* turbopackIgnore: true */ vaultYaml)) return { map: {}, meta: null };
  try {
    const info = statSync(/* turbopackIgnore: true */ vaultYaml);
    const raw = readFileSync(/* turbopackIgnore: true */ vaultYaml, "utf8");
    const parsed = parseYaml(raw) as unknown;
    if (
      parsed == null
      || typeof parsed !== "object"
      || Array.isArray(parsed)
      || Object.values(parsed).some(
        (entry) => !entry || typeof entry !== "object" || Array.isArray(entry),
      )
    ) {
      throw new Error("invalid Vault metadata shape");
    }
    return {
      map: parsed as VaultMap,
      meta: { path: vaultYaml, mtimeMs: info.mtimeMs, size: info.size, ino: info.ino },
    };
  } catch {
    if (strict) {
      throw new Error("Vault metadata is invalid; repair vault.yaml before saving changes");
    }
    return { map: {}, meta: null };
  }
}

export function loadVaultMap(force = false): VaultMap {
  if (_vaultMap && !force) return _vaultMap;
  // When force=true (used by harness spawn env scrubbers to notice external
  // edits), skip re-reading and re-parsing vault.yaml when stat metadata is
  // unchanged and quiescent (>2s old, avoiding same-tick test/WSL write races).
  if (_vaultMap && _vaultMapMeta) {
    const vaultYaml = vaultYamlPath();
    if (vaultYaml === _vaultMapMeta.path) {
      try {
        const info = statSync(/* turbopackIgnore: true */ vaultYaml);
        if (
          info.mtimeMs === _vaultMapMeta.mtimeMs
          && info.size === _vaultMapMeta.size
          && info.ino === _vaultMapMeta.ino
          && Date.now() - info.mtimeMs > 2_000
        ) {
          return _vaultMap;
        }
      } catch {
        // File vanished or unreadable; fall through to refresh.
      }
    }
  }
  const loaded = readVaultMap(false);
  _vaultMap = loaded.map;
  _vaultMapMeta = loaded.meta;
  return _vaultMap;
}

export function loadVaultMapForMutation(): VaultMap {
  const loaded = readVaultMap(true);
  _vaultMap = loaded.map;
  _vaultMapMeta = loaded.meta;
  return _vaultMap;
}

export function saveVaultMap(map: VaultMap): void {
  // Serialise back to YAML manually (keeps comments stripped but structure clean)
  const lines = [
    "# Cave Vault — env var → encrypted secret, external reference, or environment mapping",
    "#",
    "# Format:",
    '#   ENV_VAR_NAME:',
    '#     storage: "encrypted"',
    "#   ANOTHER_ENV_VAR:",
    '#     ref: "op://VaultName/ItemTitle/field"',
    "#   ENVIRONMENT_OWNED_VAR:",
    '#     storage: "environment"',
    '#     description: "human-readable note"',
    "#     required: false",
    "#",
    "# Secrets are NEVER stored here — only storage metadata or secure references.",
    "# Safe to commit; contains no credentials.",
    "",
  ];
  // A comments-only document parses as null, which strict reads correctly
  // reject. Removing the final mapping must persist a valid empty object.
  if (Object.keys(map).length === 0) lines.push("{}", "");
  for (const [key, entry] of Object.entries(map)) {
    lines.push(`${key}:`);
    if (entry.storage === "encrypted") {
      lines.push('  storage: "encrypted"');
    } else if (entry.storage === "environment") {
      lines.push('  storage: "environment"');
    } else if (entry.ref) {
      lines.push(`  ref: "${entry.ref}"`);
      if (entry.providerAccessConfirmed === true) lines.push("  providerAccessConfirmed: true");
    }
    if (entry.description) lines.push(`  description: "${entry.description.replace(/"/g, "'")}"`);
    if (entry.required) lines.push(`  required: true`);
    // Persist non-shared scopes (shared is the default and stays implicit).
    // Grant names are familiar ids — restrict to their charset for YAML safety.
    const scope = normalizeVaultScope(entry.scope);
    if (scope !== "shared") {
      const names = scope.filter((name) => /^[a-z0-9_-]+$/.test(name));
      lines.push(`  scope: [${names.map((name) => `"${name}"`).join(", ")}]`);
    }
    lines.push("");
  }
  const vaultYaml = vaultYamlPath();
  mkdirSync(/* turbopackIgnore: true */ dirname(vaultYaml), { recursive: true });
  const temporary = `${vaultYaml}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    writeFileSync(/* turbopackIgnore: true */ temporary, lines.join("\n"), {
      encoding: "utf8",
      mode: 0o600,
    });
    renameSync(
      /* turbopackIgnore: true */ temporary,
      /* turbopackIgnore: true */ vaultYaml,
    );
  } finally {
    try {
      unlinkSync(/* turbopackIgnore: true */ temporary);
    } catch {
      // Rename removes the temporary path.
    }
  }
  _vaultMap = map; // bust cache
  _vaultMapMeta = null;
  clearVaultRefCache();
}

// ── op resolver ───────────────────────────────────────────────────────────────

const OP_REF_PREFIX = "op://";
const OP_REF_MAX_LENGTH = 2048;
const OP_REF_FORBIDDEN_CHARS = /[\0\r\n`"$\\<>|;&]/;

export function validateOpRef(ref: unknown): string | null {
  if (typeof ref !== "string") return "ref must be a string";
  if (!ref.startsWith(OP_REF_PREFIX)) return "ref must start with op://";
  if (ref.length > OP_REF_MAX_LENGTH) return "ref is too long";
  if (OP_REF_FORBIDDEN_CHARS.test(ref)) return "ref contains invalid characters";

  const path = ref.slice(OP_REF_PREFIX.length);
  const segments = path.split("/");
  if (segments.length < 3 || segments.some((segment) => !segment.trim())) {
    return "ref must include vault, item, and field segments";
  }

  return null;
}

// Apps launched from Finder/Spotlight inherit a minimal PATH
// (/usr/bin:/bin:/usr/sbin:/sbin), so a CLI installed under Homebrew or the
// user's local bin — where `op` (and other resolver CLIs) typically live — is
// not found, and every reference silently resolves to "unresolved" in packaged
// builds even when the CLI is installed and authenticated. Augment PATH with
// the well-known install locations before spawning, so resolution works the
// same in a packaged app as it does when launched from a shell.
function resolverEnv(): NodeJS.ProcessEnv {
  const home = homedir();
  const candidates = [
    "/opt/homebrew/bin",
    "/opt/homebrew/sbin",
    "/usr/local/bin",
    join(/* turbopackIgnore: true */ home, ".local", "bin"),
    join(/* turbopackIgnore: true */ home, "bin"),
  ];
  const current = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  const merged = [...current, ...candidates.filter((dir) => !current.includes(dir))];
  return scrubSidecarInternalEnv({ ...process.env, PATH: merged.join(delimiter) });
}

/** Base timeout for a `<cli> read` call, and the longer allowance for the
 *  single retry after a timeout. The first read after app launch can blow past
 *  the base timeout while the CLI's session daemon spins up (cave-ovps: a cold
 *  `op read` took >8s and reported a healthy ref as "unresolved"; the killed
 *  attempt warms the daemon, so the retry completes fast). Genuine failures
 *  (bad ref, not signed in) exit non-zero quickly and are NOT retried.
 *  Overridable for tests. */
function refReadTimeoutMs(): number {
  const raw = Number(process.env.COVEN_CAVE_REF_READ_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : 8000;
}

function refReadRetryTimeoutMs(): number {
  const raw = Number(process.env.COVEN_CAVE_REF_READ_RETRY_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : 30_000;
}

function refFailureCacheMs(): number {
  const raw = Number(process.env.COVEN_CAVE_REF_FAILURE_CACHE_MS);
  return Number.isFinite(raw) && raw >= 0 ? raw : 5_000;
}

function refSuccessCacheMs(): number {
  const raw = Number(process.env.COVEN_CAVE_REF_SUCCESS_CACHE_MS);
  return Number.isFinite(raw) && raw >= 0 ? raw : 60_000;
}

export type VaultResolutionOptions = {
  deadlineMs?: number;
};

const failedRefUntil = new Map<string, number>();
const resolvedRefCache = new Map<string, { value: string; expiresAt: number }>();

/** Clear in-memory CLI ref caches (called on vault mutations and in tests). */
export function clearVaultRefCache(): void {
  failedRefUntil.clear();
  resolvedRefCache.clear();
}

function getCachedResolvedRef(ref: string): string | null {
  const hit = resolvedRefCache.get(ref);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    resolvedRefCache.delete(ref);
    return null;
  }
  return hit.value;
}

function setCachedResolvedRef(ref: string, value: string): void {
  const ttl = refSuccessCacheMs();
  if (ttl <= 0) return;
  resolvedRefCache.set(ref, { value, expiresAt: Date.now() + ttl });
}

function isTimeoutError(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const err = e as NodeJS.ErrnoException & { killed?: boolean; signal?: NodeJS.Signals | null };
  return err.code === "ETIMEDOUT" || Boolean(err.killed && err.signal === "SIGTERM");
}

function execFileAsync(
  cli: "op" | "dcli",
  args: string[],
  timeout: number,
  env: NodeJS.ProcessEnv,
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      cli,
      args,
      {
        encoding: "utf8",
        timeout: Math.max(1, timeout),
        env,
        windowsHide: true,
      },
      (error, stdout) => {
        if (error) reject(error);
        else resolve(String(stdout ?? "").trim());
      },
    );
  });
}

async function cliReadAsync(
  cli: "op" | "dcli",
  ref: string,
  options: VaultResolutionOptions = {},
): Promise<string | null> {
  const remainingMs = () => options.deadlineMs === undefined
    ? Number.POSITIVE_INFINITY
    : Math.max(0, options.deadlineMs - Date.now());
  if (remainingMs() <= 0) return null;
  const env = resolverEnv();
  const run = (timeout: number) =>
    execFileAsync(cli, ["read", ref], Math.max(1, Math.min(timeout, remainingMs())), env);
  try {
    return (await run(refReadTimeoutMs())) || null;
  } catch (e) {
    if (!isTimeoutError(e) || remainingMs() <= 0) return null;
    try {
      return (await run(refReadRetryTimeoutMs())) || null;
    } catch {
      return null;
    }
  }
}

/** Run `<cli> read <ref>`, retrying once with a longer timeout if the first
 *  attempt was killed by the base timeout. Returns null on failure. */
function cliRead(
  cli: "op" | "dcli",
  ref: string,
  options: VaultResolutionOptions = {},
): string | null {
  const remainingMs = () => options.deadlineMs === undefined
    ? Number.POSITIVE_INFINITY
    : Math.max(0, options.deadlineMs - Date.now());
  const run = (timeout: number) =>
    String(Reflect.apply(execFileSync, undefined, [cli, ["read", ref], {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      timeout: Math.max(1, Math.min(timeout, remainingMs())),
      env: resolverEnv(),
      windowsHide: true,
    }])).trim();

  if (remainingMs() <= 0) return null;
  try {
    return run(refReadTimeoutMs()) || null;
  } catch (e) {
    if (!isTimeoutError(e) || remainingMs() <= 0) return null;
    try {
      return run(refReadRetryTimeoutMs()) || null;
    } catch {
      return null;
    }
  }
}

/** Call `op read` to fetch a secret reference. Returns null on failure. */
function opRead(ref: string, options?: VaultResolutionOptions): string | null {
  if (validateOpRef(ref)) return null;
  return cliRead("op", ref, options);
}

// ── dashlane (dcli) resolver ────────────────────────────────────────────────
// Dashlane's CLI mirrors 1Password's model: a scheme-prefixed reference read
// through a local, authenticated CLI. `dcli read dl://<id-or-title>/<field>`.
// Which backend a mapping uses is carried entirely by the ref scheme, so the
// resolver/status paths dispatch on the prefix — no extra persisted metadata.
const DL_REF_PREFIX = "dl://";

export function validateDashlaneRef(ref: unknown): string | null {
  if (typeof ref !== "string") return "ref must be a string";
  if (!ref.startsWith(DL_REF_PREFIX)) return "ref must start with dl://";
  if (ref.length > OP_REF_MAX_LENGTH) return "ref is too long";
  if (OP_REF_FORBIDDEN_CHARS.test(ref)) return "ref contains invalid characters";

  const path = ref.slice(DL_REF_PREFIX.length).split("?")[0];
  const segments = path.split("/");
  if (segments.length < 2 || segments.some((segment) => !segment.trim())) {
    return "ref must include a secret id/title and a field, e.g. dl://GitHub PAT/username";
  }

  return null;
}

/** Call `dcli read` to fetch a Dashlane secret reference. Returns null on failure. */
function dcliRead(ref: string, options?: VaultResolutionOptions): string | null {
  if (validateDashlaneRef(ref)) return null;
  return cliRead("dcli", ref, options);
}

/** The storage backend a reference resolves through, implied by its scheme. */
export function refStorage(ref: string): "1password" | "dashlane" {
  return vaultStorageForReference(ref);
}

/** Validate a secret reference, dispatching by scheme (op:// vs dl://). */
export function validateRef(ref: unknown): string | null {
  return typeof ref === "string" && ref.startsWith(DL_REF_PREFIX)
    ? validateDashlaneRef(ref)
    : validateOpRef(ref);
}

/** Resolve a secret reference via the appropriate CLI, dispatching by scheme. */
function readRef(ref: string, options?: VaultResolutionOptions): string | null {
  const cached = getCachedResolvedRef(ref);
  if (cached !== null) return cached;
  if ((failedRefUntil.get(ref) ?? 0) > Date.now()) return null;
  const value = ref.startsWith(DL_REF_PREFIX)
    ? dcliRead(ref, options)
    : opRead(ref, options);
  if (value) {
    failedRefUntil.delete(ref);
    setCachedResolvedRef(ref, value);
  } else {
    failedRefUntil.set(ref, Date.now() + refFailureCacheMs());
  }
  return value;
}

/** Async non-blocking variant of readRef for request hot paths (chat send). */
async function readRefAsync(ref: string, options?: VaultResolutionOptions): Promise<string | null> {
  const cached = getCachedResolvedRef(ref);
  if (cached !== null) return cached;
  if ((failedRefUntil.get(ref) ?? 0) > Date.now()) return null;
  const invalid = ref.startsWith(DL_REF_PREFIX) ? validateDashlaneRef(ref) : validateOpRef(ref);
  if (invalid) return null;
  const cli = ref.startsWith(DL_REF_PREFIX) ? "dcli" : "op";
  const value = await cliReadAsync(cli, ref, options);
  if (value) {
    failedRefUntil.delete(ref);
    setCachedResolvedRef(ref, value);
  } else {
    failedRefUntil.set(ref, Date.now() + refFailureCacheMs());
  }
  return value;
}

/** Resolve a mapped secret without reading or changing process.env. */
export function resolveVaultManagedSecret(
  key: string,
  entry = loadVaultMap()[key],
  options?: VaultResolutionOptions,
): string | undefined {
  if (!entry) return undefined;
  if (entry.storage === "environment") return undefined;
  if (needsReferenceConfirmation(entry)) return undefined;

  // The map's declared backend wins: a ref mapping is never shadowed by a
  // stale/orphaned entry in the local encrypted store.
  if (entry.storage === "encrypted") {
    return getLocalEncryptedSecret(key)?.trim() || undefined;
  }
  return entry.ref ? readRef(entry.ref, options) || undefined : undefined;
}

/** Non-blocking async variant of resolveVaultManagedSecret (never blocks Node event loop). */
export async function resolveVaultManagedSecretAsync(
  key: string,
  entry = loadVaultMap()[key],
  options?: VaultResolutionOptions,
): Promise<string | undefined> {
  if (!entry) return undefined;
  if (entry.storage === "environment") return undefined;
  if (needsReferenceConfirmation(entry)) return undefined;
  if (entry.storage === "encrypted") {
    return getLocalEncryptedSecret(key)?.trim() || undefined;
  }
  return entry.ref ? (await readRefAsync(entry.ref, options)) || undefined : undefined;
}

/** Non-blocking async variant of resolveCachedVaultManagedSecret. */
export async function resolveCachedVaultManagedSecretAsync(
  key: string,
  entry = loadVaultMap()[key],
  options?: VaultResolutionOptions,
): Promise<string | undefined> {
  if (!entry || entry.storage === "environment") return undefined;
  if (needsReferenceConfirmation(entry)) return undefined;
  const rawCurrent = process.env[key];
  const current = rawCurrent?.trim();
  if (
    current
    && rawCurrent
    && currentMirroredMetadata(key, rawCurrent)?.source === "vault"
  ) {
    return current;
  }

  const value = await resolveVaultManagedSecretAsync(key, entry, options);
  if (!value || current) return value;
  const storage = entry.storage === "encrypted"
    ? "encrypted"
    : entry.ref
      ? refStorage(entry.ref)
      : null;
  if (storage) {
    mirrorVaultSecretToProcessEnv(key, value, { source: "vault", storage });
  }
  return value;
}

/** Resolve one declared Vault backend and reuse only values cached by the Vault. */
export function resolveCachedVaultManagedSecret(
  key: string,
  entry = loadVaultMap()[key],
  options?: VaultResolutionOptions,
): string | undefined {
  if (!entry || entry.storage === "environment") return undefined;
  if (needsReferenceConfirmation(entry)) return undefined;
  const rawCurrent = process.env[key];
  const current = rawCurrent?.trim();
  if (
    current
    && rawCurrent
    && currentMirroredMetadata(key, rawCurrent)?.source === "vault"
  ) {
    return current;
  }

  const value = resolveVaultManagedSecret(key, entry, options);
  if (!value || current) return value;
  const storage = entry.storage === "encrypted"
    ? "encrypted"
    : entry.ref
      ? refStorage(entry.ref)
      : null;
  if (storage) {
    mirrorVaultSecretToProcessEnv(key, value, { source: "vault", storage });
  }
  return value;
}

type ResolvedSecret = {
  value: string;
  source: Exclude<VaultSecretSource, null>;
  storage: VaultMappingStatus["storage"];
};

/** Resolve one key with the same precedence used by every secret consumer. */
function resolveSecretWithSource(key: string, map = loadVaultMap()): ResolvedSecret | undefined {
  const entry = map[key];
  const rawProcessValue = process.env[key];
  const fromProcess = rawProcessValue?.trim();
  const mirrored = rawProcessValue ? currentMirroredMetadata(key, rawProcessValue) : null;
  if (fromProcess && !(mirrored?.source === "vault" && needsReferenceConfirmation(entry))) {
    return {
      value: fromProcess,
      source: mirrored?.source ?? "process-env",
      storage: mirrored?.storage ?? null,
    };
  }

  // Persisted in the writable .env.local (the in-app GitHub PAT form writes
  // here). In packaged builds this lives outside the read-only bundle, where
  // Next no longer auto-loads it into process.env at boot — read it directly
  // and cache for the process lifetime.
  const fromFile = readEnvLocalValue(key);
  if (fromFile) {
    const metadata = { source: "env-local", storage: null } as const;
    mirrorVaultSecretToProcessEnv(key, fromFile, metadata);
    return { value: fromFile, ...metadata };
  }

  if (entry?.storage === "environment") return undefined;
  const value = entry
    ? resolveVaultManagedSecret(key, entry)
    : hasLocalEncryptedSecret(key) ? getLocalEncryptedSecret(key)?.trim() : undefined;
  if (!value) return undefined;

  const storage = entry?.storage === "encrypted" || (
    !entry?.ref
    && hasLocalEncryptedSecret(key)
  )
    ? "encrypted"
    : entry?.ref
      ? refStorage(entry.ref)
      : null;
  const metadata = { source: "vault", storage } as const;
  mirrorVaultSecretToProcessEnv(key, value, metadata);
  return { value, ...metadata };
}

/**
 * Resolve an env var by key.
 * Checks process.env first, then .env.local, then the declared Vault backend.
 * Caches safe keys in process.env on success.
 * Never logs or persists the value to disk.
 */
export function resolveSecret(key: string): string | undefined {
  return resolveSecretWithSource(key)?.value;
}

/**
 * Resolve one explicit key and return only non-secret status metadata.
 * Callers own the key allowlist; this function never enumerates other mappings.
 */
export function getSecretStatus(key: string): VaultSecretStatus {
  const map = loadVaultMap(true);
  const entry = map[key];
  try {
    const resolved = resolveSecretWithSource(key, map);
    if (resolved) {
      return {
        key,
        status: resolved.storage === "encrypted"
          ? "encrypted"
          : resolved.source === "vault"
            ? "resolved"
            : "env-only",
        hasValue: true,
        storage: resolved.storage,
        source: resolved.source,
      };
    }
  } catch (error) {
    return {
      key,
      status: "error",
      hasValue: false,
      storage: entry?.storage === "encrypted" || (
        entry?.storage !== "environment"
        && !entry?.ref
        && hasLocalEncryptedSecret(key)
      )
        ? "encrypted"
        : entry?.ref
          ? refStorage(entry.ref)
          : null,
      source: "vault",
      error: error instanceof Error ? error.message : "unknown error",
    };
  }

  if (entry && needsReferenceConfirmation(entry)) {
    return {
      key, status: "unresolved", hasValue: false, storage: refStorage(entry.ref!),
      source: "vault", error: LEGACY_REFERENCE_REVIEW_MESSAGE,
    };
  }
  const storage = entry?.storage === "encrypted" || (
    entry?.storage !== "environment"
    && !entry?.ref
    && hasLocalEncryptedSecret(key)
  )
    ? "encrypted"
    : entry?.ref
      ? refStorage(entry.ref)
      : null;
  if (storage) {
    return {
      key,
      status: "unresolved",
      hasValue: false,
      storage,
      source: "vault",
    };
  }
  return {
    key,
    status: "no-ref",
    hasValue: false,
    storage: null,
    source: null,
  };
}

/** Check if a key is resolvable without returning the value.
 *
 * This is a materializing check: it may decrypt local secrets, run `op read`,
 * and cache the resolved secret in process.env. Do not call it from read-only
 * status endpoints that only need configuration metadata.
 */
export function canResolve(key: string): boolean {
  return !!resolveSecret(key);
}

/** Check whether a key appears configured without reading or caching its value. */
export function hasConfiguredSecretMetadata(key: string): boolean {
  const map = loadVaultMap();
  const entry = map[key];
  const rawProcessValue = process.env[key];
  const mirrored = rawProcessValue ? currentMirroredMetadata(key, rawProcessValue) : null;
  if (rawProcessValue?.trim() && !(mirrored?.source === "vault" && needsReferenceConfirmation(entry))) return true;
  if (readEnvLocalValue(key) !== undefined) return true;

  if (needsReferenceConfirmation(entry)) return false;
  if (entry?.storage === "environment") return true;
  if (entry?.storage === "encrypted" || hasLocalEncryptedSecret(key)) return true;
  return !!entry?.ref;
}

// ── Status reporter (for /api/vault UI) ──────────────────────────────────────

export function getVaultMetadataStatuses(): VaultMappingStatus[] {
  const map = loadVaultMap(true); // always fresh for status checks
  const envLocal = readEnvLocalAll(); // read once for all entries
  return Object.entries(map).map(([key, entry]) => {
    const rawProcessValue = process.env[key];
    const processValue = rawProcessValue?.trim();
    const mirrored = rawProcessValue
      ? currentMirroredMetadata(key, rawProcessValue)
      : null;
    const externallyOwnedEnv =
      key in envLocal
      || (!!processValue && mirrored?.source !== "vault");
    // A ref mapping reports its ref backend even if an orphaned encrypted
    // entry lingers in the local store (cave-6iee).
    const encryptedMapping = entry.storage === "encrypted";
    const legacyEncryptedCandidate =
      entry.storage !== "environment"
      && !entry.ref
      && entry.storage !== "encrypted";

    if (externallyOwnedEnv) {
      return {
        key, ref: entry.ref ?? null, description: entry.description ?? null,
        storage: entry.storage ?? (entry.ref ? refStorage(entry.ref) : null),
        required: entry.required ?? false,
        status: "env-only" as VaultStatus, hasValue: true,
      };
    }

    if (needsReferenceConfirmation(entry)) return unconfirmedReferenceStatus(key, entry);

    if (encryptedMapping || legacyEncryptedCandidate) {
      try {
        if (!hasLocalEncryptedSecret(key)) {
          if (encryptedMapping) {
            return {
              key, ref: entry.ref ?? null, description: entry.description ?? null,
              storage: "encrypted",
              required: entry.required ?? false,
              status: "unresolved" as VaultStatus, hasValue: false,
              error: "encrypted local secret is missing",
            };
          }
        } else {
          return {
            key, ref: entry.ref ?? null, description: entry.description ?? null,
            storage: "encrypted",
            required: entry.required ?? false,
            status: "encrypted" as VaultStatus, hasValue: true,
          };
        }
      } catch (error) {
        return {
          key, ref: entry.ref ?? null, description: entry.description ?? null,
          storage: "encrypted",
          required: entry.required ?? false,
          status: "error" as VaultStatus, hasValue: false,
          error: error instanceof Error ? error.message : "local encrypted vault is unavailable",
        };
      }
    }

    if (entry.ref) {
      if (processValue && mirrored?.source === "vault") {
        return {
          key, ref: entry.ref, description: entry.description ?? null,
          storage: refStorage(entry.ref),
          required: entry.required ?? false,
          status: "resolved" as VaultStatus, hasValue: true,
        };
      }
      return {
        key, ref: entry.ref, description: entry.description ?? null,
        storage: refStorage(entry.ref),
        required: entry.required ?? false,
        status: "configured" as VaultStatus, hasValue: false,
      };
    }

    return {
      key, ref: null, description: entry.description ?? null,
      storage: entry.storage ?? null,
      required: entry.required ?? false,
      status: entry.storage === "environment" ? "unresolved" as VaultStatus : "no-ref" as VaultStatus,
      hasValue: false,
      error: entry.storage === "environment"
        ? "not present in the process environment or .env.local"
        : undefined,
    };
  });
}

export function getVaultStatuses(): VaultMappingStatus[] {
  const map = loadVaultMap(true); // always fresh for status checks
  return Object.entries(map).map(([key, entry]) => {
    const rawProcessValue = process.env[key];
    const processValue = rawProcessValue?.trim();
    const mirrored = rawProcessValue
      ? currentMirroredMetadata(key, rawProcessValue)
      : null;
    const blockedCache = mirrored?.source === "vault" && needsReferenceConfirmation(entry);
    const fromEnvFile = processValue && !blockedCache ? undefined : readEnvLocalValue(key);
    if (fromEnvFile) {
      mirrorVaultSecretToProcessEnv(key, fromEnvFile, { source: "env-local", storage: null });
    }

    const storage = entry.storage === "encrypted" || (
      entry.storage !== "environment"
      && !entry.ref
      && hasLocalEncryptedSecret(key)
    )
      ? "encrypted"
      : entry.ref
        ? refStorage(entry.ref)
        : entry.storage ?? null;
    const envOwned = !!fromEnvFile || (!!processValue && mirrored?.source !== "vault");
    if (envOwned) {
      return {
        key, ref: entry.ref ?? null, description: entry.description ?? null,
        storage,
        required: entry.required ?? false,
        status: "env-only" as VaultStatus, hasValue: true,
      };
    }

    if (needsReferenceConfirmation(entry)) return unconfirmedReferenceStatus(key, entry);

    if (processValue && mirrored?.source === "vault") {
      return {
        key, ref: entry.ref ?? null, description: entry.description ?? null,
        storage,
        required: entry.required ?? false,
        status: storage === "encrypted" ? "encrypted" as VaultStatus : "resolved" as VaultStatus,
        hasValue: true,
      };
    }

    // Same backend-priority rule as resolveSecret: an orphaned encrypted
    // entry must not make a ref mapping report (or resolve) as "encrypted".
    if (
      entry.storage === "encrypted"
      || (
        entry.storage !== "environment"
        && !entry.ref
        && hasLocalEncryptedSecret(key)
      )
    ) {
      try {
        const value = getLocalEncryptedSecret(key);
        if (value) {
          mirrorVaultSecretToProcessEnv(key, value, { source: "vault", storage: "encrypted" });
          return {
            key, ref: entry.ref ?? null, description: entry.description ?? null,
            storage: "encrypted",
            required: entry.required ?? false,
            status: "encrypted" as VaultStatus, hasValue: true,
          };
        }
        return {
          key, ref: entry.ref ?? null, description: entry.description ?? null,
          storage: "encrypted",
          required: entry.required ?? false,
          status: "unresolved" as VaultStatus, hasValue: false,
          error: "encrypted local secret is missing",
        };
      } catch (e) {
        return {
          key, ref: entry.ref ?? null, description: entry.description ?? null,
          storage: "encrypted",
          required: entry.required ?? false,
          status: "error" as VaultStatus, hasValue: false,
          error: e instanceof Error ? e.message : "unknown error",
        };
      }
    }

    if (!entry.ref) {
      return {
        key, ref: null, description: entry.description ?? null,
        storage: entry.storage ?? null,
        required: entry.required ?? false,
        status: entry.storage === "environment" ? "unresolved" as VaultStatus : "no-ref" as VaultStatus,
        hasValue: false,
        error: entry.storage === "environment"
          ? "not present in the process environment or .env.local"
          : undefined,
      };
    }

    try {
      const value = readRef(entry.ref);
      if (value) {
        mirrorVaultSecretToProcessEnv(key, value, { source: "vault", storage: refStorage(entry.ref) });
        return {
          key, ref: entry.ref, description: entry.description ?? null,
          storage: refStorage(entry.ref),
          required: entry.required ?? false,
          status: "resolved" as VaultStatus, hasValue: true,
        };
      }
      return {
        key, ref: entry.ref, description: entry.description ?? null,
        storage: refStorage(entry.ref),
        required: entry.required ?? false,
        status: "unresolved" as VaultStatus, hasValue: false,
        error: refStorage(entry.ref) === "dashlane"
          ? "dcli read returned empty — check ref or Dashlane auth (dcli sync)"
          : "op read returned empty — check ref or 1Password auth",
      };
    } catch (e) {
      return {
        key, ref: entry.ref, description: entry.description ?? null,
        storage: refStorage(entry.ref),
        required: entry.required ?? false,
        status: "error" as VaultStatus, hasValue: false,
        error: e instanceof Error ? e.message : "unknown error",
      };
    }
  });
}
