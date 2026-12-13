import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  chmodSync,
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";

import type { ClientV1DiscoveryPublication } from "./client-v1/status.ts";
import {
  exclusivityFindings,
  resolveUnverifiedOwnershipWaiver,
  sanitizedWindowsAclProbeTimeout,
  sharedOwnershipRefusal,
  unverifiableOwnershipRefusal,
  unverifiedOwnershipDisclosure,
  UNVERIFIED_OWNERSHIP_ENV,
  UNVERIFIED_OWNERSHIP_REASON_ENV,
  UNVERIFIED_OWNERSHIP_TOKEN,
  WINDOWS_ACL_PROBE_MAX_ATTEMPTS,
  WINDOWS_ACL_PROBE_TIMEOUT_MS,
  WINDOWS_ACL_SCRIPT,
  windowsAclProbeTimedOut,
  windowsAclProbeTimeoutStage,
} from "./client-v1/path-ownership.ts";

const CLIENT_V1_DISCOVERY_FILE = "client-v1-discovery.json";
const CLIENT_V1_DISCOVERY_STARTED_AT = new Date().toISOString();
const CLIENT_V1_AUTHORITY_MODE_ENV = "COVEN_CAVE_CLIENT_V1_AUTHORITY_MODE";

type StandaloneClientV1AuthorityMode = "off" | "advertise" | "enforce";

type StandaloneClientV1AuthorityBootstrap = {
  mode: "advertise" | "enforce";
  suite: import("@hpke/core").CipherSuite;
  keyPair: CryptoKeyPair;
  publicKey: Uint8Array;
  keyId: Uint8Array;
  runtimeNonce: Uint8Array;
};

type StandaloneClientV1AuthorityBootstrapState =
  | StandaloneClientV1AuthorityBootstrap
  | {
    mode: "advertise" | "enforce";
    unavailable: true;
  };

function parseStandaloneClientV1AuthorityMode(
  raw: string | undefined,
): StandaloneClientV1AuthorityMode {
  const value = raw?.trim() || "off";
  if (value === "off" || value === "advertise" || value === "enforce") {
    return value;
  }
  throw new Error(
    `${CLIENT_V1_AUTHORITY_MODE_ENV} must be off, advertise, or enforce.`,
  );
}

function standaloneClientV1HpkeKeyId(publicKey: Uint8Array): Uint8Array {
  if (publicKey.byteLength !== 32) {
    throw new Error("Client v1 authority public key length is invalid.");
  }
  return new Uint8Array(
    createHash("sha256")
      .update("OpenCoven/client-v1/hpke-bound-v1/key-id\0", "utf8")
      .update(publicKey)
      .digest(),
  );
}

async function createStandaloneClientV1AuthorityBootstrap(
  mode: "advertise" | "enforce",
): Promise<StandaloneClientV1AuthorityBootstrap> {
  const [
    { Aes256Gcm, CipherSuite, HkdfSha256 },
    { DhkemX25519HkdfSha256 },
  ] = await Promise.all([
    import("@hpke/core"),
    import("@hpke/dhkem-x25519"),
  ]);
  const suite = new CipherSuite({
    kem: new DhkemX25519HkdfSha256(),
    kdf: new HkdfSha256(),
    aead: new Aes256Gcm(),
  });
  const keyPair = await suite.kem.generateKeyPair();
  const publicKey = new Uint8Array(
    await suite.kem.serializePublicKey(keyPair.publicKey),
  );
  return {
    mode,
    suite,
    keyPair,
    publicKey,
    keyId: standaloneClientV1HpkeKeyId(publicKey),
    runtimeNonce: randomBytes(32),
  };
}

const CLIENT_V1_AUTHORITY_MODE =
  parseStandaloneClientV1AuthorityMode(
    process.env.COVEN_CAVE_CLIENT_V1_AUTHORITY_MODE,
  );
let clientV1AuthorityInitializationError: Error | null = null;
let CLIENT_V1_AUTHORITY_BOOTSTRAP:
  | StandaloneClientV1AuthorityBootstrapState
  | undefined;

if (CLIENT_V1_AUTHORITY_MODE !== "off") {
  try {
    CLIENT_V1_AUTHORITY_BOOTSTRAP =
      await createStandaloneClientV1AuthorityBootstrap(
        CLIENT_V1_AUTHORITY_MODE,
      );
  } catch {
    clientV1AuthorityInitializationError = new Error(
      "Client v1 HPKE authority initialization failed.",
    );
    CLIENT_V1_AUTHORITY_BOOTSTRAP = {
      mode: CLIENT_V1_AUTHORITY_MODE,
      unavailable: true,
    };
  }
}

globalThis.__covenCaveClientV1AuthorityBootstrap =
  CLIENT_V1_AUTHORITY_BOOTSTRAP;

const CLIENT_V1_DISCOVERY_NONCE =
  CLIENT_V1_AUTHORITY_BOOTSTRAP
  && !("unavailable" in CLIENT_V1_AUTHORITY_BOOTSTRAP)
    ? Buffer.from(
        CLIENT_V1_AUTHORITY_BOOTSTRAP.runtimeNonce,
      ).toString("base64url")
    : randomUUID();
let clientV1DiscoveryPublished = false;
let clientV1DiscoveryEndpoint = "";

function standaloneCaveHome(): string {
  const covenHome = process.env.COVEN_HOME || join(homedir(), ".coven");
  return resolve(process.env.COVEN_CAVE_HOME || join(covenHome, "cave"));
}

function clientV1DiscoveryFile(): string {
  return join(standaloneCaveHome(), CLIENT_V1_DISCOVERY_FILE);
}

const WINDOWS_ACL_PUBLICATION_BUDGET_MS = 24_000;

const standaloneVerifiedWindowsPaths = new Set<string>();
// Paths admitted UNVERIFIED under the operator's waiver. Separate from the set
// above because nothing here was verified — and cached for the same reason the
// module caches it: on a host where the probe can never answer, re-driving it
// would fork a doomed subprocess per request and repeat a disclosure nobody
// would then read.
const standaloneWaivedWindowsPaths = new Set<string>();

type StandaloneDiscoveryPublicationFailure =
  | "root-owner-unverified"
  | "root-owner-shared"
  | "target-owner-unverified"
  | "target-owner-shared"
  | "root-not-directory"
  | "root-symlink"
  | "target-not-file"
  | "endpoint-invalid"
  | "authority-init"
  | "target-owned-by-live-instance";

// Keep diagnostic attribution separate from raw exception text and causes.
const standaloneDiscoveryPublicationFailures =
  new WeakMap<object, StandaloneDiscoveryPublicationFailure>();
const standaloneDiscoveryAclProbeTimeoutStages = new WeakMap<object, string>();

function discoveryPublicationFailure(
  category: StandaloneDiscoveryPublicationFailure,
  error: Error,
): Error {
  standaloneDiscoveryPublicationFailures.set(error, category);
  const cause = error.cause;
  const timeoutStage =
    cause && typeof cause === "object" ? windowsAclProbeTimeoutStage(cause) : undefined;
  if (timeoutStage) standaloneDiscoveryAclProbeTimeoutStages.set(error, timeoutStage);
  return error;
}

function assertStandaloneWindowsExclusive(
  path: string,
  label: "root" | "target",
  deadline = performance.now() + WINDOWS_ACL_PUBLICATION_BUDGET_MS,
): void {
  if (standaloneVerifiedWindowsPaths.has(path)) return;
  if (standaloneWaivedWindowsPaths.has(path)) return;
  const subject = `Client v1 discovery ${label}`;
  const probeStartedAt = performance.now();
  const waiver = resolveUnverifiedOwnershipWaiver(process.env);
  const systemRoot = process.env.SystemRoot || process.env.windir || "C:\\Windows";
  // The smallest environment PowerShell needs, never this server's own: it
  // holds COVEN_CAVE_ACCESS_TOKEN and COVEN_CAVE_AUTH_TOKEN, and a subprocess
  // that only has to read a DACL has no business receiving them. Same rule
  // sanitizedEnv() enforces for PTY shells. The path under test travels here
  // too, so no quoting rule stands between a path containing a quote and the
  // identity being checked.
  const probeEnv: NodeJS.ProcessEnv = {
    COVEN_CAVE_CLIENT_V1_ACL_PATH: path,
    // Next augments ProcessEnv to require this. It carries no secret.
    NODE_ENV: process.env.NODE_ENV,
    SystemRoot: systemRoot,
    windir: systemRoot,
    PATH: join(systemRoot, "System32"),
    PATHEXT: process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD",
    TEMP: process.env.TEMP || process.env.TMP || join(systemRoot, "Temp"),
    TMP: process.env.TMP || process.env.TEMP || join(systemRoot, "Temp"),
  };
  let report: {
    self: string;
    owner: string;
    protected: boolean;
    repaired: boolean;
    removed: string[];
    aces: { sid: string; type: string; rights: number }[];
  };
  try {
    let rawReport: string | undefined;
    for (let attempt = 0; attempt < WINDOWS_ACL_PROBE_MAX_ATTEMPTS; attempt += 1) {
      try {
        const remaining = Math.floor(deadline - performance.now());
        if (remaining <= 0) {
          throw Object.assign(new Error("the ACL publication probe budget was exhausted"), {
            code: "ETIMEDOUT",
          });
        }
        rawReport = execFileSync(
          join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
          [
            "-NoProfile",
            "-NonInteractive",
            "-NoLogo",
            "-InputFormat",
            "None",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            WINDOWS_ACL_SCRIPT,
          ],
          {
            env: probeEnv,
            encoding: "utf8",
            windowsHide: true,
            timeout: Math.min(WINDOWS_ACL_PROBE_TIMEOUT_MS, remaining),
            maxBuffer: 1024 * 1024,
          },
        );
        break;
      } catch (error) {
        const timedOut = windowsAclProbeTimedOut(error);
        if (attempt + 1 >= WINDOWS_ACL_PROBE_MAX_ATTEMPTS || !timedOut) {
          if (timedOut) throw sanitizedWindowsAclProbeTimeout(error);
          throw error;
        }
      }
    }
    if (rawReport === undefined) {
      throw new Error("the ACL probe attempt bound was exhausted");
    }
    report = JSON.parse(rawReport);
    // `aces` carries the whole access decision, so a shape this cannot read has
    // to be an error rather than a default: an absent or non-array `aces` reads
    // downstream as "no principal has access" and would therefore admit the
    // path. Same contract as parseClientV1WindowsAclReport in the module.
    if (
      !report
      || typeof report !== "object"
      || typeof report.self !== "string"
      || !report.self
      || typeof report.owner !== "string"
      || !report.owner
      || typeof report.protected !== "boolean"
      || typeof report.repaired !== "boolean"
      || !Array.isArray(report.aces)
      || !Array.isArray(report.removed)
      || report.aces.some((ace) =>
        !ace
        || typeof ace !== "object"
        || !Number.isInteger(ace.rights)
        || ace.rights < 0
        || ace.rights > 0xffff_ffff
      )
    ) {
      throw new Error("the ACL probe returned a malformed report");
    }
  } catch (cause) {
    // The ONE condition the waiver covers: the host cannot answer the
    // question. Everything below this point had an answer.
    if (!waiver.granted) {
      throw discoveryPublicationFailure(`${label}-owner-unverified`, new Error(
        unverifiableOwnershipRefusal(subject, path, cause as Error, waiver.note),
        { cause },
      ));
    }
    standaloneWaivedWindowsPaths.add(path);
    console.warn(
      unverifiedOwnershipDisclosure(subject, path, cause as Error, waiver.reason),
    );
    return;
  }

  const findings = exclusivityFindings(report);
  if (findings.length > 0) {
    // Keep refusal diagnostics bounded; raw paths, principals and ACLs stay out.
    console.warn(`[windows-acl-state] ${JSON.stringify({
      at: new Date().toISOString(),
      discoveryPath: label,
      durationMs: Math.max(0, Math.round(performance.now() - probeStartedAt)),
      repairAttempted: report.repaired,
      protected: report.protected,
      ownerMatches: report.owner === report.self,
      aceCount: report.aces.length,
      removedPrincipalCount: report.removed.length,
    })}`);
    throw discoveryPublicationFailure(
      `${label}-owner-shared`,
      new Error(sharedOwnershipRefusal(subject, path, findings, waiver)),
    );
  }
  if (report.repaired) {
    console.warn(
      `${subject} had no enforced access control on Windows; `
      + `restricted ${path} to the current user and revoked `
      + `${report.removed.length > 0 ? report.removed.join(", ") : "inherited entries"}.`,
    );
  }
  standaloneVerifiedWindowsPaths.add(path);
}

function requireStandaloneOwner(
  path: string,
  metadata: NonNullable<ReturnType<typeof lstatSync>>,
  label: "root" | "target",
  windowsAclProbeDeadline?: number,
): void {
  // The uid comparison alone was inert on win32 — `process.getuid` is undefined
  // there and `lstat` reports uid 0 for every path — so the discovery record
  // that points a client at this server had no enforced owner at all. Anything
  // that can answer neither question is refused rather than waved through.
  if (typeof process.getuid === "function") {
    if (metadata.uid !== process.getuid()) {
      throw discoveryPublicationFailure(
        `${label}-owner-shared`,
        new Error(`Client v1 discovery ${label} must be owned by the current user.`),
      );
    }
    return;
  }
  if (process.platform !== "win32") {
    throw discoveryPublicationFailure(`${label}-owner-unverified`, new Error(
      `Client v1 discovery ${label} ownership cannot be verified on ${process.platform}: `
      + `this platform exposes neither a uid nor a Windows ACL, so ${path} is refused.`,
    ));
  }
  assertStandaloneWindowsExclusive(path, label, windowsAclProbeDeadline);
}

function assertStandaloneDiscoveryTarget(path: string, windowsAclProbeDeadline?: number): void {
  try {
    const metadata = lstatSync(path);
    if (!metadata.isFile() || metadata.isSymbolicLink()) {
      throw discoveryPublicationFailure(
        "target-not-file",
        new Error(`Client v1 discovery target must be a regular file: ${path}.`),
      );
    }
    requireStandaloneOwner(path, metadata, "target", windowsAclProbeDeadline);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}

function standaloneDiscoveryOrigin(endpoint: unknown): string | null {
  if (typeof endpoint !== "string") return null;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  const loopback = url.hostname === "127.0.0.1"
    || url.hostname === "localhost"
    || url.hostname === "[::1]";
  if (
    url.protocol !== "http:"
    || !loopback
    || !url.port
    || Number(url.port) === 0
    || url.username
    || url.password
    || url.pathname !== "/"
    || url.search
    || url.hash
    || /%(?:2f|5c)/i.test(endpoint)
  ) {
    return null;
  }
  return url.origin;
}

function publishStandaloneClientV1DiscoveryRecord(endpoint: string): void {
  clientV1DiscoveryEndpoint = endpoint;
  const windowsAclProbeDeadline = performance.now() + WINDOWS_ACL_PUBLICATION_BUDGET_MS;
  const root = join(clientV1DiscoveryFile(), "..");
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const rootMetadata = lstatSync(root);
  if (rootMetadata.isSymbolicLink() || !rootMetadata.isDirectory()) {
    throw discoveryPublicationFailure(
      rootMetadata.isSymbolicLink() ? "root-symlink" : "root-not-directory",
      new Error("Client v1 discovery root must be a real directory."),
    );
  }
  requireStandaloneOwner(root, rootMetadata, "root", windowsAclProbeDeadline);
  const physicalRoot = realpathSync(root);
  if (physicalRoot !== root) {
    throw discoveryPublicationFailure(
      "root-symlink",
      new Error("Client v1 discovery root must not resolve through a symlink."),
    );
  }
  chmodSync(root, 0o700);

  if (!standaloneDiscoveryOrigin(endpoint)) {
    throw discoveryPublicationFailure(
      "endpoint-invalid",
      new Error("Client v1 discovery endpoint must be a path-free loopback HTTP URL."),
    );
  }

  const path = clientV1DiscoveryFile();
  assertStandaloneDiscoveryTarget(path, windowsAclProbeDeadline);
  // The discovery file is a single slot per Cave home. Every server sharing
  // the home — the packaged app, a `pnpm dev`, a second session's dev server,
  // a daemon-less release smoke — used to overwrite whatever was there and
  // then, on exit, delete its own record; the last one out left every
  // survivor undiscoverable while it still believed it had published (#5517).
  // A record owned by a live foreign process is therefore refused, not
  // replaced. A stale record (dead pid, unreadable, malformed) is replaceable.
  const occupant = readLiveForeignDiscoveryOccupant(path);
  if (occupant) {
    throw discoveryPublicationFailure(
      "target-owned-by-live-instance",
      new Error(
        `Another Cave process (pid ${occupant.pid}) owns discovery for this Cave home. `
        + (occupant.endpoint
          ? `Paired clients find ${occupant.endpoint}.`
          : "Its record contains no valid loopback endpoint."),
      ),
    );
  }
  let record:
    | {
      version: 1;
      endpoint: string;
      pid: number;
      nonce: string;
      startedAt: string;
    }
    | {
      version: 2;
      endpoint: string;
      pid: number;
      nonce: string;
      startedAt: string;
      authority: {
        mechanism: "hpke-bound-v1";
        mode: "advertise" | "enforce";
        keyId: string;
        publicKey: string;
        suite: { kemId: 32; kdfId: 1; aeadId: 2 };
      };
    };
  if (CLIENT_V1_AUTHORITY_MODE === "off") {
    record = {
      version: 1,
      endpoint,
      pid: process.pid,
      nonce: CLIENT_V1_DISCOVERY_NONCE,
      startedAt: CLIENT_V1_DISCOVERY_STARTED_AT,
    };
  } else {
    if (CLIENT_V1_AUTHORITY_BOOTSTRAP === undefined) {
      throw discoveryPublicationFailure(
        "authority-init",
        new Error("Client v1 HPKE authority initialization failed."),
      );
    }
    if ("unavailable" in CLIENT_V1_AUTHORITY_BOOTSTRAP) {
      throw discoveryPublicationFailure(
        "authority-init",
        clientV1AuthorityInitializationError
          ?? new Error("Client v1 HPKE authority initialization failed."),
      );
    }
    const bootstrap = CLIENT_V1_AUTHORITY_BOOTSTRAP;
    record = {
      version: 2,
      endpoint,
      pid: process.pid,
      nonce: CLIENT_V1_DISCOVERY_NONCE,
      startedAt: CLIENT_V1_DISCOVERY_STARTED_AT,
      authority: {
        mechanism: "hpke-bound-v1",
        mode: bootstrap.mode,
        keyId: Buffer.from(bootstrap.keyId).toString("base64url"),
        publicKey: Buffer.from(bootstrap.publicKey).toString("base64url"),
        suite: { kemId: 32, kdfId: 1, aeadId: 2 },
      },
    };
  }
  const temporaryPath = `${path}.${process.pid}.${randomUUID()}.tmp`;
  let fd: number | null = null;
  let ownsTemporaryPath = false;
  try {
    fd = openSync(temporaryPath, "wx", 0o600);
    ownsTemporaryPath = true;
    writeFileSync(fd, `${JSON.stringify(record, null, 2)}\n`, "utf8");
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    assertStandaloneDiscoveryTarget(path, windowsAclProbeDeadline);
    renameSync(temporaryPath, path);
    ownsTemporaryPath = false;
    chmodSync(path, 0o600);
    clientV1DiscoveryPublished = true;
    registerClientV1DiscoveryPublication(endpoint, null);
  } catch (error) {
    if (fd !== null) closeSync(fd);
    if (ownsTemporaryPath) rmSync(temporaryPath, { force: true });
    throw error;
  }
}

function processIsLive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but belongs to someone else; still live.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * The live process, other than this one, whose record currently occupies the
 * discovery slot — or null when the slot is free, stale, unreadable, or ours.
 */
function readLiveForeignDiscoveryOccupant(
  path: string,
): { pid: number; endpoint: string | null } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const { pid, nonce, endpoint } = parsed as {
    pid?: unknown;
    nonce?: unknown;
    endpoint?: unknown;
  };
  if (nonce === CLIENT_V1_DISCOVERY_NONCE) return null;
  if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0) return null;
  if (pid === process.pid || !processIsLive(pid)) return null;
  return { pid, endpoint: standaloneDiscoveryOrigin(endpoint) };
}

/**
 * Publication outcome for the Settings status route (status.ts), which runs
 * in this process but through Next's own module graph: a module-level flag
 * here is invisible there, so the registry lives on globalThis next to the
 * authority bootstrap. The publisher registers success and
 * reportClientV1DiscoveryUnavailable registers failure, so every caller of
 * either — listener readiness and republish alike — is covered without
 * touching the listen block. `republish` covers exactly one case — this process
 * published, and another instance sharing the home has since removed the
 * record — and goes back through the publisher, which still refuses to
 * replace a live foreign record.
 */
// Same rule as reportClientV1DiscoveryUnavailable: an unknown error is never
// coerced. Only a genuine Error's own message is read, and even that
// defensively, so a hostile thrown value cannot break the status registry.
function describePublicationError(error: unknown): string {
  if (error instanceof Error) {
    try {
      const message = error.message;
      if (typeof message === "string" && message.length > 0) return message;
    } catch {
      // fall through to the fixed text
    }
  }
  return "no diagnostic text was recorded";
}

function registerClientV1DiscoveryPublication(endpoint: string, error: unknown): void {
  const failure = error === null
    ? undefined
    : {
      category: typeof error === "object" && error !== null
        ? standaloneDiscoveryPublicationFailures.get(error) ?? "disabled-other"
        : "disabled-other",
      message: describePublicationError(error),
    };
  const publication: ClientV1DiscoveryPublication = {
    path: clientV1DiscoveryFile(),
    endpoint,
    nonce: CLIENT_V1_DISCOVERY_NONCE,
    published: clientV1DiscoveryPublished,
    failure,
    republish: () => republishStandaloneClientV1DiscoveryRecord(endpoint),
  };
  globalThis.__covenCaveClientV1Discovery = publication;
}

function republishStandaloneClientV1DiscoveryRecord(endpoint: string): boolean {
  if (!clientV1DiscoveryPublished) return false;
  try {
    lstatSync(clientV1DiscoveryFile());
    // A record appeared between the caller's read and this call; it may be a
    // foreign instance's. Claim nothing — the next status read classifies it.
    return false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return false;
  }
  try {
    publishStandaloneClientV1DiscoveryRecord(endpoint);
    console.warn(
      "[cave] client-v1 discovery record had been removed by another Cave instance"
      + " sharing this home; republished.",
    );
    return true;
  } catch (error) {
    reportClientV1DiscoveryUnavailable(error);
    return false;
  }
}

function removeStandaloneClientV1DiscoveryRecord(nonce: string): boolean {
  const path = clientV1DiscoveryFile();
  let before: ReturnType<typeof lstatSync>;
  let parsed: unknown;
  try {
    before = lstatSync(path);
    if (!before.isFile() || before.isSymbolicLink()) return false;
    requireStandaloneOwner(path, before, "target");
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    if (error instanceof SyntaxError) return false;
    throw error;
  }
  if (
    !parsed
    || typeof parsed !== "object"
    || Array.isArray(parsed)
    || (parsed as { nonce?: unknown }).nonce !== nonce
  ) {
    return false;
  }
  const current = lstatSync(path);
  if (
    !current.isFile()
    || current.isSymbolicLink()
    || current.dev !== before.dev
    || current.ino !== before.ino
  ) {
    return false;
  }
  unlinkSync(path);
  clientV1DiscoveryPublished = false;
  return true;
}

function cleanupStandaloneClientV1Discovery(): void {
  if (!clientV1DiscoveryPublished) return;
  // This runs first inside the SIGINT/SIGTERM handler, so a throw here escapes
  // the signal handler and kills the process before `terminatePtySessions()`
  // and `server.close()` — stranding PTY children and leaving behind the very
  // record this function exists to remove. The owner guard could not throw on
  // win32 before it learned to read a DACL; now it can, and it does so by
  // spawning a subprocess at the exact moment the OS is tearing the session
  // down. Refusing to unlink a record we cannot verify is still correct — but
  // it is a reason to skip the unlink, never a reason to abort the shutdown.
  try {
    removeStandaloneClientV1DiscoveryRecord(CLIENT_V1_DISCOVERY_NONCE);
  } catch (error) {
    console.error("[cave] failed to remove client-v1 discovery record", error);
  }
}

/**
 * Turn off client v1 — loudly — instead of refusing to boot (cave-37fxr).
 *
 * Publishing was fail-closed to `server.close(() => process.exit(1))`, which
 * is right about the record and wrong about the process. The guard learned to
 * read a Windows DACL in #4852, which made it able to throw on win32 for the
 * first time, and on a host where the DACL cannot be read at all — PowerShell
 * in Constrained Language Mode, or no `powershell.exe` under `%SystemRoot%`,
 * both measured — that throw is permanent and there is no remedy reachable
 * from inside an app that will not start.
 *
 * Withholding the record is the correct fail-closed response and it costs
 * exactly one surface: the discovery file is what a paired client reads to
 * find this server. Nothing else here — the terminal, chat, the board — has
 * anything to do with client v1 or with that path. So the degraded state is
 * "discovery unavailable, web UI up", and the crash is replaced by a banner
 * loud enough to be the thing that gets noticed. `clientV1DiscoveryPublished`
 * stays false, so shutdown will not try to unlink a record this process does
 * not own.
 */
function reportClientV1DiscoveryUnavailable(error: unknown): void {
  clientV1DiscoveryPublished = false;
  registerClientV1DiscoveryPublication(clientV1DiscoveryEndpoint, error);
  const category = typeof error === "object" && error !== null
    ? standaloneDiscoveryPublicationFailures.get(error) ?? "disabled-other"
    : "disabled-other";
  console.error("[cave] ─────────────── CLIENT V1 DISCOVERY UNAVAILABLE ───────────────");
  console.error(`[cave] client-v1 discovery publication refused: ${category}`);
  const timeoutStage = typeof error === "object" && error !== null
    ? standaloneDiscoveryAclProbeTimeoutStages.get(error)
    : undefined;
  if (timeoutStage) {
    console.error(`[cave] Windows ACL probe timed out at stage: ${timeoutStage}`);
  }
  console.error("[cave] This server is unavailable through client v1 discovery. Its web UI remains available.");
  if (category === "target-owned-by-live-instance") {
    // Only this internally tagged error carries the bounded pid and validated origin.
    console.error(`[cave] ${describePublicationError(error)}`);
    if (process.platform === "win32") {
      console.error("[cave] Give this server a separate COVEN_CAVE_HOME and restart it.");
    } else {
      const port = new URL(clientV1DiscoveryEndpoint).port;
      const home = standaloneCaveHome().toLowerCase().endsWith(`/cave-${port}`)
        ? `cave-${port}-dev`
        : `cave-${port}`;
      console.error("[cave] To run both, stop this server and run this command from its Cave checkout:");
      console.error(`COVEN_CAVE_HOME="\${COVEN_HOME:-$HOME/.coven}/${home}" COVEN_CAVE_PORT=${port} node --experimental-strip-types server.ts`);
    }
  } else if (process.platform === "win32"
    && (category === "root-owner-unverified" || category === "target-owner-unverified")) {
    console.error(
      `[cave] Repair the path and restart. If this host cannot read a DACL at all, `
      + `${UNVERIFIED_OWNERSHIP_ENV}=${UNVERIFIED_OWNERSHIP_TOKEN} with ${UNVERIFIED_OWNERSHIP_REASON_ENV} set `
      + "admits an unreadable one. A shared DACL still requires repair.",
    );
  } else {
    console.error("[cave] Check Settings → Client access for the refusal detail before restarting.");
  }
  console.error("[cave] ────────────────────────────────────────────────────");
}

export {
  cleanupStandaloneClientV1Discovery,
  publishStandaloneClientV1DiscoveryRecord,
  reportClientV1DiscoveryUnavailable,
};
