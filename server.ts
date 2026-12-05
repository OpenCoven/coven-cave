import { execFile, execFileSync } from "node:child_process";
import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
} from "node:crypto";
import {
  chmodSync,
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { promisify } from "node:util";
import { getHeapStatistics, writeHeapSnapshot } from "node:v8";

import next from "next";
import { WebSocket, WebSocketServer, type RawData } from "ws";
// Event plane first: src/device-access-proxy.test.ts executes the bundled
// device-access region of server.mjs, so nothing may be bundled inside it.
import { CAVE_EVENT_PATH, MAX_EVENT_MESSAGE_BYTES, isEventPlaneEnabled } from "./src/lib/cave-event-plane-protocol.ts";
import {
  EVENT_RING_COUNT_DEFAULT,
  EVENT_RING_COUNT_MAX,
  boundedPositiveInt,
  createEventBroker,
  summarizeEventPlaneDiagnostics,
} from "./src/lib/server/cave-event-broker.ts";
import { ownStartupWorkerShutdown, coordinateStartupWorkerShutdown } from "./src/lib/server/startup-worker-shutdown.ts";
import type { CaveEventPlanePublisher } from "./src/lib/server/cave-event-plane-publisher.ts";
import type { ClientV1DiscoveryPublication } from "./src/lib/server/client-v1/status.ts";
import { createDeviceAccessStore } from "./src/lib/server/device-access/store.ts";
import { createDeviceAccessGateway } from "./src/lib/server/device-access/gateway.ts";
import { deferDeviceAccessStore } from "./src/lib/server/device-access/deferred.ts";
import { managedNodeSpawnEnv } from "./src/lib/server/managed-node-toolchain.ts";
import { warmHarnessSpawnPath } from "./src/lib/harness-spawn-env.ts";
import {
  createRemoteJsonCompression,
  shouldCompressRemoteRequest,
} from "./src/lib/server/remote-json-compression.ts";

const require = createRequire(import.meta.url);
const pty: typeof import("node-pty") = require("node-pty");
const execFileAsync = promisify(execFile);

// Packaged desktop builds (the Tauri sidecar) run this server from inside the
// .app bundle, where next.config.ts is not shipped. The standalone build
// serializes the resolved config into .next/required-server-files.json — hand
// it to Next the same way the generated standalone server.js does, before
// next() resolves config.
if (process.env.COVEN_CAVE_BUNDLE === "1" && !process.env.__NEXT_PRIVATE_STANDALONE_CONFIG) {
  try {
    const requiredServerFiles = JSON.parse(
      readFileSync(new URL(".next/required-server-files.json", import.meta.url), "utf8"),
    ) as { config?: unknown };
    if (requiredServerFiles.config) {
      process.env.__NEXT_PRIVATE_STANDALONE_CONFIG = JSON.stringify(requiredServerFiles.config);
    }
  } catch {
    // Not fatal — fall through to Next's normal config resolution.
  }
}

// Boot re-arm (cave-os73): a tokenless dev boot outside the packaged bundle
// re-arms COVEN_CAVE_ACCESS_TOKEN from the pairing secret that Settings ·
// Phone (or scripts/mobile-tailscale.sh — same state file) provisioned, so
// paired phones survive dev-server restarts and a still-configured Tailscale
// Serve route stays token-gated. Mirrors src/lib/server/mobile-access-
// provision.ts. These existing standalone copies remain pinned by their
// contract tests; new relative server imports are bundled into server.mjs.
// scripts/ports.mjs is the port authority and port-contract.test.mjs detects
// drift in this copy.
const CAVE_DEV_PORT = 3000;
const CAVE_PRODUCTION_PORT = 3020;

function parseCavePort(raw: string | undefined): number | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535 ? parsed : null;
}

/**
 * COVEN_CAVE_PORT wins over PORT so Cave can be pinned without disturbing a
 * PORT that some parent set for its own reasons — pnpm exports its config to
 * children as env vars, and inheriting one by accident is how the port stopped
 * being dependable before. The packaged bundle takes the production port; a
 * `pnpm dev` server takes the dev port, so the two can run side by side.
 */
function cavePort(): number {
  const channelDefault =
    process.env.COVEN_CAVE_BUNDLE === "1" ? CAVE_PRODUCTION_PORT : CAVE_DEV_PORT;
  return (
    parseCavePort(process.env.COVEN_CAVE_PORT) ??
    parseCavePort(process.env.PORT) ??
    channelDefault
  );
}

function persistedMobileAccessSecretFile(): string {
  // Keyed by the port on purpose (it mirrors scripts/mobile-tailscale.sh), which
  // is precisely why the port had to stop moving: a per-launch port meant a
  // per-launch secret directory, so every desktop restart re-paired every phone.
  const port = String(cavePort());
  const stateRoot =
    process.env.COVEN_CAVE_MOBILE_STATE_ROOT?.trim() ||
    join(
      process.env.XDG_STATE_HOME?.trim() || join(homedir(), ".local", "state"),
      "coven-cave",
    );
  const stateDir =
    process.env.COVEN_CAVE_MOBILE_STATE_DIR?.trim() ||
    join(stateRoot, `mobile-tailscale-${port}`);
  return join(stateDir, "access-token");
}

if (
  process.env.COVEN_CAVE_BUNDLE !== "1" &&
  process.env.COVEN_CAVE_E2E !== "1" &&
  !process.env.COVEN_CAVE_ACCESS_TOKEN?.trim()
) {
  try {
    const file = persistedMobileAccessSecretFile();
    const stats = lstatSync(file);
    // The boot re-arm reads a plaintext credential with no ownership check in
    // the versions before this guard, and this server cannot import the async
    // guard (it runs unbundled). Verify synchronously on POSIX: the file must
    // not be a symlink, must be owned by the current user, and must not be
    // writable by group or others. Windows cannot answer synchronously, so the
    // pairing route re-verifies the armed value with the async DACL guard
    // before trusting it (cave-8pd39); here the read proceeds and is announced.
    if (stats.isSymbolicLink()) throw new Error("the persisted mobile access secret must not be a symbolic link");
    if (typeof process.getuid === "function") {
      if (stats.uid !== process.getuid()) throw new Error("the persisted mobile access secret must be owned by the current user");
      if ((stats.mode & 0o022) !== 0) throw new Error("the persisted mobile access secret must not be writable by group or others");
    } else {
      console.warn(
        "[cave] boot re-arm reads the persisted mobile access secret without an ownership check on "
        + process.platform + "; the pairing route re-verifies it with the async guard (cave-8pd39).",
      );
    }
    const persisted = readFileSync(file, "utf8").trim();
    if (persisted) process.env.COVEN_CAVE_ACCESS_TOKEN = persisted;
  } catch {
    // No provisioned (or unverifiable) secret — stay tokenless, exactly as
    // before. A refusal here never crashes boot.
  }
}

// Read lazily, not snapshotted: Settings · Phone can provision and arm the
// pairing secret mid-session (cave-os73), and the PTY upgrade gate must honor
// tokens signed with it without a server restart.
function accessToken(): string {
  return process.env.COVEN_CAVE_ACCESS_TOKEN ?? "";
}
const SIDECAR_TOKEN = process.env.COVEN_CAVE_AUTH_TOKEN ?? "";

const CLIENT_V1_DISCOVERY_FILE = "client-v1-discovery.json";
const CLIENT_V1_DISCOVERY_STARTED_AT = new Date().toISOString();
const CLIENT_V1_AUTHORITY_MODE_ENV =
  "COVEN_CAVE_CLIENT_V1_AUTHORITY_MODE";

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

// Existing standalone ownership copy. path-ownership.ts remains the authority;
// discovery.test.ts pins this script so packaging changes cannot weaken it.
const WINDOWS_SYSTEM_SID = "S-1-5-18";
const WINDOWS_ADMINISTRATORS_SID = "S-1-5-32-544";
const WINDOWS_OWNER_RIGHTS_SID = "S-1-3-4";
const WINDOWS_WRITABLE_RIGHTS_MASK = 0x500d_0156;
const WINDOWS_ACL_PROBE_TIMEOUT_MS = 12_000;
const WINDOWS_ACL_PROBE_MAX_ATTEMPTS = 2;
const WINDOWS_ACL_PUBLICATION_BUDGET_MS = 24_000;

// The unverified-ownership waiver, inlined from path-ownership.ts for the same
// reason as the script below. See that module for why it is shaped this way;
// discovery.test.ts pins every part of it byte-for-byte, because a copy that
// drifts is a copy that opts out on terms the module never agreed to.
const UNVERIFIED_OWNERSHIP_ENV = "COVEN_CAVE_UNVERIFIED_PATH_OWNERSHIP";
const UNVERIFIED_OWNERSHIP_REASON_ENV = "COVEN_CAVE_UNVERIFIED_PATH_OWNERSHIP_REASON";
const UNVERIFIED_OWNERSHIP_TOKEN = "i-accept-unverified-path-ownership";
const UNVERIFIED_OWNERSHIP_MIN_REASON = 12;

type UnverifiedOwnershipWaiver =
  | { granted: true; reason: string }
  | { granted: false; note: string };

function resolveUnverifiedOwnershipWaiver(
  env: Record<string, string | undefined>,
): UnverifiedOwnershipWaiver {
  const requested = env[UNVERIFIED_OWNERSHIP_ENV]?.trim() ?? "";
  if (!requested) {
    return {
      granted: false,
      note:
        `If the DACL genuinely cannot be read on this host — PowerShell in `
        + `Constrained Language Mode, or no powershell.exe under %SystemRoot% — `
        + `set ${UNVERIFIED_OWNERSHIP_ENV}=${UNVERIFIED_OWNERSHIP_TOKEN} and `
        + `${UNVERIFIED_OWNERSHIP_REASON_ENV} to a sentence naming who accepted `
        + `that and why. It waives only an unreadable DACL, never one that was `
        + `read and found shared.`,
    };
  }
  if (requested !== UNVERIFIED_OWNERSHIP_TOKEN) {
    return {
      granted: false,
      note:
        `${UNVERIFIED_OWNERSHIP_ENV} is set, but not to the waiver: the only `
        + `accepted value is the exact string ${UNVERIFIED_OWNERSHIP_TOKEN}. A `
        + `boolean-shaped value ("1", "true", "yes") never waives this check.`,
    };
  }
  const reason = env[UNVERIFIED_OWNERSHIP_REASON_ENV]?.trim() ?? "";
  if (reason.length < UNVERIFIED_OWNERSHIP_MIN_REASON) {
    return {
      granted: false,
      note:
        `${UNVERIFIED_OWNERSHIP_ENV} is set, but ${UNVERIFIED_OWNERSHIP_REASON_ENV} `
        + `must carry at least ${UNVERIFIED_OWNERSHIP_MIN_REASON} characters naming `
        + `who accepted an unverified path and why. The waiver stays closed `
        + `without that attribution.`,
    };
  }
  return { granted: true, reason };
}

function unverifiableOwnershipRefusal(
  subject: string,
  path: string,
  cause: Error,
  note: string,
): string {
  return `${subject} ownership could not be verified on Windows: ${cause.message}. `
    + `Refusing ${path}; inspect it with: icacls "${path}". ${note}`;
}

function unverifiedOwnershipDisclosure(
  subject: string,
  path: string,
  cause: Error,
  reason: string,
): string {
  return `SECURITY WAIVER — ${subject} is being used UNVERIFIED. Its DACL could not `
    + `be read on this host (${cause.message}), and ${UNVERIFIED_OWNERSHIP_ENV} is `
    + `set, so ${path} is trusted on the operator's word alone: reason given — `
    + `${reason}. Any principal that can write ${path} can mint credentials or `
    + `point a paired client at another server. Unset ${UNVERIFIED_OWNERSHIP_ENV} `
    + `to restore the check.`;
}

function sharedOwnershipRefusal(
  subject: string,
  path: string,
  findings: string[],
  waiver: UnverifiedOwnershipWaiver,
): string {
  return `${subject} is not exclusive to the current user: ${findings.join("; ")}. `
    + `Refusing ${path}; inspect it with: icacls "${path}"`
    + (waiver.granted
      ? `. ${UNVERIFIED_OWNERSHIP_ENV} does not cover a DACL that was read: this `
        + `one was, and it is shared. Repair it with: icacls "${path}" /reset`
      : "");
}

const WINDOWS_ACL_SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::Error.WriteLine('acl-probe:start')
# Cmdlets are off limits in this script. Whichever cmdlet came first (the
# provider item lookup in one release, the object constructor in the next)
# never returned in the stripped probe environment: command discovery is what
# stalls, not the work. Direct .NET member calls, language keywords and
# operators do not wait on it.
$path = $env:COVEN_CAVE_CLIENT_V1_ACL_PATH
$isDirectory = [System.IO.Directory]::Exists($path)
if ($isDirectory) {
  $item = [System.IO.DirectoryInfo]::new($path)
} elseif ([System.IO.File]::Exists($path)) {
  $item = [System.IO.FileInfo]::new($path)
} else {
  throw 'ACL path does not exist.'
}
[Console]::Error.WriteLine('acl-probe:item')
$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$system = [System.Security.Principal.SecurityIdentifier]::new('${WINDOWS_SYSTEM_SID}')
$admins = [System.Security.Principal.SecurityIdentifier]::new('${WINDOWS_ADMINISTRATORS_SID}')
$ownerRights = [System.Security.Principal.SecurityIdentifier]::new('${WINDOWS_OWNER_RIGHTS_SID}')
$writableRights = [uint32]${WINDOWS_WRITABLE_RIGHTS_MASK}
$trusted = @($me.Value, $system.Value, $admins.Value)
[Console]::Error.WriteLine('acl-probe:identity')

function Read-State {
  param($target)
  [Console]::Error.WriteLine('acl-probe:read-state')
  $acl = $target.GetAccessControl('Access,Owner')
  [Console]::Error.WriteLine('acl-probe:acl')
  # Keep account-name lookup out of the security boundary: orphaned or remote
  # principals can make IdentityReference.Translate block on Windows.
  $aces = @()
  foreach ($entry in @($acl.GetAccessRules(
    $true,
    $true,
    [System.Security.Principal.SecurityIdentifier]
  ))) {
    $aces += [pscustomobject]@{
      sid = $entry.IdentityReference.Value
      type = [string]$entry.AccessControlType
      # FileSystemRights is signed; generic rights can set its sign bit.
      # Reinterpret the bits rather than using a checked numeric conversion.
      rights = [BitConverter]::ToUInt32([BitConverter]::GetBytes([int]$entry.FileSystemRights), 0)
    }
  }
  [Console]::Error.WriteLine('acl-probe:rules')
  return [pscustomobject]@{
    owner = $acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value
    protected = [bool]$acl.AreAccessRulesProtected
    aces = $aces
  }
}

function Test-Exclusive {
  param($state)
  if (-not $state.protected) { return $false }
  if ($state.owner -ne $me.Value) { return $false }
  foreach ($ace in $state.aces) {
    if ($ace.type -ne 'Allow') { return $false }
    if ($trusted -contains $ace.sid) { continue }
    if ($ace.sid -eq $ownerRights.Value -and
        (([uint32]$ace.rights -band $writableRights) -eq 0)) { continue }
    return $false
  }
  return $true
}

function Format-JsonString {
  param([string]$value)
  $builder = [System.Text.StringBuilder]::new()
  [void]$builder.Append('"')
  foreach ($char in $value.ToCharArray()) {
    $code = [int]$char
    if ($char -eq '"') { [void]$builder.Append('\\"') }
    elseif ($char -eq '\\') { [void]$builder.Append('\\\\') }
    elseif ($code -lt 32) { [void]$builder.Append(('\\u{0:x4}' -f $code)) }
    else { [void]$builder.Append($char) }
  }
  [void]$builder.Append('"')
  return $builder.ToString()
}

function Format-JsonBool {
  param([bool]$value)
  if ($value) { return 'true' } else { return 'false' }
}

$state = Read-State $item
[Console]::Error.WriteLine('acl-probe:initial-state')
$repaired = $false
$removed = @()
if (-not (Test-Exclusive $state)) {
[Console]::Error.WriteLine('acl-probe:repair')
  foreach ($ace in $state.aces) {
    if ($trusted -contains $ace.sid) { continue }
    if ($ace.sid -eq $ownerRights.Value -and
        (([uint32]$ace.rights -band $writableRights) -eq 0)) { continue }
    if ($removed -notcontains $ace.sid) { $removed += $ace.sid }
  }
  $acl = $item.GetAccessControl('Access')
  if ($state.owner -ne $me.Value) {
    $acl.SetOwner($me)
  }
  $acl.SetAccessRuleProtection($true, $false)
  # Enumerate the explicit post-protection rules in the same SID-native form.
  foreach ($rule in @($acl.GetAccessRules(
    $true,
    $false,
    [System.Security.Principal.SecurityIdentifier]
  ))) {
    if (
      $rule.IdentityReference.Value -eq $ownerRights.Value -and
      [string]$rule.AccessControlType -eq 'Allow' -and
      (([BitConverter]::ToUInt32([BitConverter]::GetBytes([int]$rule.FileSystemRights), 0) -band $writableRights) -eq 0)
    ) {
      continue
    }
    [void]$acl.RemoveAccessRuleSpecific($rule)
  }
  $inheritance = if ($isDirectory) { 'ContainerInherit, ObjectInherit' } else { 'None' }
  foreach ($sid in @($me, $system, $admins)) {
    $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new(
      $sid, 'FullControl', $inheritance, 'None', 'Allow'))
  }
  $item.SetAccessControl($acl)
[Console]::Error.WriteLine('acl-probe:repair-written')
  $repaired = $true
  $state = Read-State $item
}

[Console]::Error.WriteLine('acl-probe:complete')
$aceJson = @()
foreach ($ace in $state.aces) {
  $aceJson += ('{"sid":' + (Format-JsonString $ace.sid) +
    ',"type":' + (Format-JsonString $ace.type) +
    ',"rights":' + ([uint32]$ace.rights).ToString([System.Globalization.CultureInfo]::InvariantCulture) + '}')
}
$removedJson = @()
foreach ($sid in $removed) { $removedJson += (Format-JsonString $sid) }
# Written straight to stdout so nothing travels the output pipeline at all.
[Console]::Out.WriteLine('{"self":' + (Format-JsonString $me.Value) +
  ',"owner":' + (Format-JsonString $state.owner) +
  ',"protected":' + (Format-JsonBool $state.protected) +
  ',"repaired":' + (Format-JsonBool $repaired) +
  ',"removed":[' + ($removedJson -join ',') + ']' +
  ',"aces":[' + ($aceJson -join ',') + ']}')
`;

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
    cause && typeof cause === "object" ? windowsAclProbeTimeoutStages.get(cause) : undefined;
  if (timeoutStage) standaloneDiscoveryAclProbeTimeoutStages.set(error, timeoutStage);
  return error;
}

function standaloneWindowsAclProbeTimedOut(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const failure = error as { code?: unknown; killed?: unknown; signal?: unknown };
  return failure.code === "ETIMEDOUT"
    || (failure.killed === true && failure.signal === "SIGTERM");
}

const WINDOWS_ACL_PROBE_STAGES = new Set([
  "start",
  "item",
  "identity",
  "read-state",
  "acl",
  "rules",
  "initial-state",
  "repair",
  "repair-written",
  "complete",
]);
const windowsAclProbeTimeoutStages = new WeakMap<object, string>();

function sanitizedWindowsAclProbeTimeout(error: unknown): NodeJS.ErrnoException {
  const stderr =
    error && typeof error === "object" && "stderr" in error
      ? Buffer.isBuffer(error.stderr)
        ? error.stderr.toString("utf8")
        : typeof error.stderr === "string"
          ? error.stderr
          : ""
      : "";
  let stage = "launch";
  for (const match of stderr.matchAll(/^acl-probe:([a-z-]+)\r?$/gmu)) {
    if (WINDOWS_ACL_PROBE_STAGES.has(match[1]!)) stage = match[1]!;
  }
  const sanitized = Object.assign(new Error(`Windows ACL probe timed out at ${stage}.`), {
    code: "ETIMEDOUT",
    killed: true,
    signal: "SIGTERM",
  });
  windowsAclProbeTimeoutStages.set(sanitized, stage);
  return sanitized;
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
        const timedOut = standaloneWindowsAclProbeTimedOut(error);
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

  const trusted = new Set([report.self, WINDOWS_SYSTEM_SID, WINDOWS_ADMINISTRATORS_SID]);
  const findings: string[] = [];
  if (report.owner !== report.self) {
    findings.push(`owned by ${report.owner}, not ${report.self}`);
  }
  if (!report.protected) findings.push("its DACL still inherits from the parent");
  const foreign = report.aces
    .filter((ace) =>
      ace.type !== "Allow"
      || (
        !trusted.has(ace.sid)
        && !(
          ace.sid === WINDOWS_OWNER_RIGHTS_SID
          && Number.isInteger(ace.rights)
          && ((ace.rights as number) & WINDOWS_WRITABLE_RIGHTS_MASK) === 0
        )
      )
    )
    .map((ace) => `${ace.type}:${ace.sid}`);
  if (foreign.length > 0) {
    findings.push(`access granted to ${[...new Set(foreign)].join(", ")}`);
  }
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

// Local-peer stamp (cave-vn2r): only this file sees the raw TCP socket, so
// only it can prove a request truly came from this machine. Requests whose
// peer is loopback AND that carry no forwarding markers get LOCAL_PEER_HEADER
// stamped with a per-boot random secret; proxy.ts exempts exact matches from
// the mobile access-token gate. The secret is minted fresh every boot and
// deliberately OVERWRITES any inherited env value, so nothing outside this
// process can pre-arrange a passing stamp. Mirrors LOCAL_PEER_HEADER in
// src/proxy-helpers.ts (this file cannot import from src/).
const LOCAL_PEER_HEADER = "x-coven-cave-local-peer";
const LOCAL_PEER_SECRET = randomUUID();
process.env.COVEN_CAVE_LOCAL_PEER_SECRET = LOCAL_PEER_SECRET;
// `tailscale serve` (the paired-phone path) forwards over loopback but always
// adds forwarding headers — their presence means the true peer is remote.
const FORWARDING_HEADERS = [
  "forwarded",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "via",
] as const;

const ACCESS_COOKIE = "coven_cave_access";
const LEGACY_ACCESS_COOKIE = "coven_access_token";
const PRESENCE_COOKIE = "coven_passkey_presence";
const ACCESS_QUERY_PARAM = "coven_access_token";
const SIDECAR_QUERY_PARAM = "covenCaveToken";

type PtySession = {
  pty: import("node-pty").IPty;
  /** Currently-attached socket; null while detached (client dropped). */
  ws: WebSocket | null;
  /** Bounded ring of recent output, replayed on (re)attach so a returning
   *  client repaints the screen instead of staring at a blank pane. */
  scrollback: Buffer[];
  scrollbackBytes: number;
  /** Absolute byte cursor at the front of the retained scrollback ring. */
  scrollbackStart: number;
  /** Absolute cursor immediately after the newest PTY byte. */
  streamEnd: number;
  /** Coalesced output waiting for one bounded WebSocket frame. */
  pendingOutput: Buffer[];
  pendingOutputBytes: number;
  flushTimer: NodeJS.Timeout | null;
  /** Pending kill while detached — cleared when a client reattaches. */
  detachTimer: NodeJS.Timeout | null;
};

const sessions = new Map<string, PtySession>();
const PACKAGED_CHILD_SHUTDOWN_BUDGET_MS = 1_200;

function terminatePtySessions(): void {
  for (const session of sessions.values()) {
    try {
      session.pty.kill();
    } catch {
      // The PTY may already have exited.
    }
  }
  sessions.clear();
}

// Packaged sidecars receive stdin as a private pipe whose write end is owned
// only by the Tauri GUI (a Unix pipe plus process group, or the handle the
// Windows gated launcher inherits into Node). EOF therefore identifies the
// exact parent lifetime without polling a reusable PID, and a deliberate quit
// closes the same pipe so normal and abrupt teardown share one path. Startup
// workers drain beside direct-run teardown inside that one lease: the deadline
// reports unfinished work and never cancels or replays it. The native parent
// keeps its kernel fallback (Unix kill after two seconds, Windows Job
// termination after a shorter drain window), so this budget stays beneath it.
const PACKAGED_WINDOWS_CHILD_SHUTDOWN_BUDGET_MS = 400;
async function terminatePackagedSidecarTree(): Promise<void> {
  const budgetMs = process.platform === "win32"
    ? PACKAGED_WINDOWS_CHILD_SHUTDOWN_BUDGET_MS
    : PACKAGED_CHILD_SHUTDOWN_BUDGET_MS;
  // PTYs may own sessions/groups outside the server group. Stop them before
  // awaiting any JavaScript cleanup, and repeat in finally so an exception or
  // hung persistence path can never skip this OS boundary.
  terminatePtySessions();
  let exitCode = 0;
  // The HTTP listener dies with the process on this path; only the workers
  // need an observed drain here.
  const workerDrain = coordinateStartupWorkerShutdown(() => Promise.resolve(), { deadlineMs: budgetMs })
    .then(result => {
      const unfinished = Object.values(result.workers).some(outcome => outcome.status !== "drained");
      if (unfinished) {
        exitCode = 1;
        console.warn("[startup-workers] Worker drain did not finish inside the native parent lease:", result);
      }
    });
  try {
    const terminateDirectRuns = globalThis.__covenCaveTerminateCopilotFlowRuns;
    if (terminateDirectRuns) {
      await Promise.race([
        terminateDirectRuns(),
        new Promise<never>((_resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error("direct Copilot shutdown exceeded its native parent lease")),
            budgetMs,
          );
          timer.unref?.();
        }),
      ]);
    }
  } catch (error) {
    // Direct runs are each owned by a native supervisor whose stdin closes when
    // this server dies. Report the failed graceful proof, then let that exact
    // EOF/Job boundary finish cleanup instead of waiting past Tauri's lease.
    exitCode = 1;
    console.error("[cave] direct Copilot process-tree shutdown could not be proved", error);
  } finally {
    await workerDrain;
    cleanupStandaloneClientV1Discovery();
    terminatePtySessions();
    if (process.platform === "win32") {
      // The Job Object owns descendants; a plain exit lets the native parent
      // observe the drained child before its own fallback fires.
      process.exit(exitCode);
      return;
    }
    try {
      process.kill(-process.pid, "SIGKILL");
    } catch {
      process.exit(1);
    }
  }
}

if (process.env.COVEN_CAVE_PARENT_WATCHDOG === "stdin-eof") {
  let parentShutdownStarted = false;
  const onParentShutdown = () => {
    if (parentShutdownStarted) return;
    parentShutdownStarted = true;
    void terminatePackagedSidecarTree();
  };
  process.stdin.once("end", onParentShutdown);
  process.stdin.once("error", onParentShutdown);
  process.stdin.resume();
}

// Recent-output ring replayed to a (re)attaching client so it repaints the
// screen instead of staring at a blank pane. Matches the Rust desktop PTY's
// 256KB ring (src-tauri/src/pty.rs).
const SCROLLBACK_LIMIT_BYTES = 256 * 1024;
// PTYs often emit a write-sized chunk for every line. Coalesce a short burst
// before framing it, but cap the userland queue and every individual frame.
const PTY_FRAME_COALESCE_MS = 8;
const PTY_FRAME_MAX_BYTES = 16 * 1024;
// `ws` otherwise retains arbitrary output for a client whose TCP receive
// window stopped advancing. This is deliberately larger than one legacy
// scrollback replay, so a healthy reattach is never evicted for the replay.
const PTY_WS_BUFFERED_AMOUNT_LIMIT = 512 * 1024;
const PTY_SLOW_CONSUMER_CLOSE_CODE = 1013;
const PTY_SLOW_CONSUMER_CLOSE_REASON = "slow terminal consumer; reconnect";
// How long a shell survives after its socket drops before being reaped. A
// terminal pane remounts whenever the Comux layout restructures (split,
// drag-reorganize, tab switch) or the page reloads; killing the shell the
// instant the old socket closes turned every one of those into a dead/blank
// pane with a brand-new shell. Detach instead of kill, and let the timer reap
// only genuinely-abandoned shells. The default is sized for the iOS app too:
// backgrounding the phone kills its socket, and a 60s window meant stepping
// away for two minutes came back to a dead shell — 5 minutes keeps a quick
// app-switch/lock survivable while still bounding abandoned shells.
const DETACH_GRACE_MS = (() => {
  const env = Number.parseInt(process.env.COVEN_CAVE_PTY_DETACH_GRACE_MS ?? "", 10);
  return Number.isFinite(env) && env > 0 ? env : 300_000;
})();

function appendScrollback(session: PtySession, data: Buffer): void {
  const nextEnd = session.streamEnd + data.length;
  // Retain the tail even if one node-pty callback is larger than the entire
  // ring. The old `length > 1` loop kept that one large callback forever.
  if (data.length >= SCROLLBACK_LIMIT_BYTES) {
    // `subarray` alone would retain the oversized callback's entire backing
    // allocation. Copy the bounded tail so retained memory matches the ring.
    session.scrollback = [Buffer.from(data.subarray(data.length - SCROLLBACK_LIMIT_BYTES))];
    session.scrollbackBytes = SCROLLBACK_LIMIT_BYTES;
    session.scrollbackStart = nextEnd - SCROLLBACK_LIMIT_BYTES;
    session.streamEnd = nextEnd;
    return;
  }

  session.scrollback.push(data);
  session.scrollbackBytes += data.length;
  session.streamEnd = nextEnd;
  while (
    session.scrollbackBytes > SCROLLBACK_LIMIT_BYTES &&
    session.scrollback.length > 1
  ) {
    const dropped = session.scrollback.shift();
    if (dropped) {
      session.scrollbackBytes -= dropped.length;
      session.scrollbackStart += dropped.length;
    }
  }
}

/** Return retained output beginning at an absolute stream cursor. */
function scrollbackFrom(session: PtySession, cursor: number): Buffer[] {
  const output: Buffer[] = [];
  let remaining = cursor - session.scrollbackStart;
  for (const chunk of session.scrollback) {
    if (remaining >= chunk.length) {
      remaining -= chunk.length;
      continue;
    }
    output.push(remaining > 0 ? chunk.subarray(remaining) : chunk);
    remaining = 0;
  }
  return output;
}

function parseCookies(header: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!header) return map;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (!key) continue;
    try {
      map.set(key, decodeURIComponent(rest.join("=")));
    } catch {
      // Leave malformed percent-encoded values out of the map.
    }
  }
  return map;
}

function getTokensFromCookie(header: string | undefined): string[] {
  const cookies = parseCookies(header);
  const tokens: string[] = [];
  for (const name of [ACCESS_COOKIE, LEGACY_ACCESS_COOKIE]) {
    const value = cookies.get(name);
    if (value !== undefined) tokens.push(value);
  }
  return tokens;
}

function getCookie(header: string | undefined, name: string): string | null {
  return parseCookies(header).get(name) ?? null;
}

function timingSafeEqualString(a: string, b: string): boolean {
  const aBytes = Buffer.from(a);
  const bBytes = Buffer.from(b);
  if (aBytes.length !== bBytes.length) return false;

  let diff = 0;
  for (let i = 0; i < aBytes.length; i += 1) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

function isExpectedAccessToken(value: string | undefined | null): boolean {
  const secret = accessToken();
  if (!secret || !value) return false;
  if (timingSafeEqualString(value, secret)) return true;
  return isValidSignedAccessToken(value, secret);
}

function isExpectedSidecarToken(value: string | undefined | null): boolean {
  return Boolean(SIDECAR_TOKEN && value && timingSafeEqualString(value, SIDECAR_TOKEN));
}

function isExpectedPtyToken(value: string | undefined | null): boolean {
  return isExpectedAccessToken(value) || isExpectedSidecarToken(value);
}

// Mirrors src/lib/mobile-access-token.ts (server.mjs is transpiled standalone,
// so it can't import from src/): `v1.<expiresAtMs>.<nonce>.<sig>` where
// sig = base64url(HMAC-SHA256(secret, "v1.<expiresAtMs>.<nonce>")). Paired
// phones and QR-paired browsers hold these SIGNED tokens — not the raw secret
// — so the PTY upgrade must honour them or every paired terminal 401s.
function isValidSignedAccessToken(value: string, secret: string): boolean {
  const parts = value.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return false;
  const expiresAt = Number(parts[1]);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return false;
  if (!parts[2] || !parts[3]) return false;
  const expected = createHmac("sha256", secret)
    .update(`v1.${parts[1]}.${parts[2]}`)
    .digest("base64url");
  return timingSafeEqualString(parts[3], expected);
}

// Mirrors src/lib/passkey-presence.ts. server.mjs is emitted without bundling,
// so this entrypoint cannot import from src/ at runtime.
function hasValidPasskeyPresence(req: IncomingMessage, tailnetNodeId: string | null): boolean {
  if (!tailnetNodeId) return false;
  const secret = process.env.COVEN_CAVE_PASSKEY_SESSION_SECRET;
  const token = getCookie(req.headers.cookie, PRESENCE_COOKIE);
  if (!secret || !token) return false;

  const parts = token.split(".");
  if (parts.length !== 6 || parts[0] !== "v1") return false;
  const expiresAt = Number(parts[1]);
  const field = /^[A-Za-z0-9_-]+$/;
  if (
    !Number.isFinite(expiresAt) ||
    expiresAt <= 0 ||
    !field.test(parts[2]) ||
    !field.test(parts[3]) ||
    !parts[4] ||
    !parts[5]
  ) {
    return false;
  }
  const body = parts.slice(0, 5).join(".");
  const expected = createHmac("sha256", secret).update(body).digest("base64url");
  return (
    timingSafeEqualString(parts[5], expected) &&
    expiresAt > Date.now() &&
    parts[2] === tailnetNodeId
  );
}

function bearerToken(req: IncomingMessage): string | null {
  const auth = req.headers.authorization ?? "";
  return auth.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : null;
}

function isLoopbackHost(host: string | null | undefined): boolean {
  if (!host) return false;
  const hostname = host.startsWith("[") ? host.slice(1, host.indexOf("]")) : host.split(":")[0];
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
}

function isLoopbackAddress(value: string | undefined): boolean {
  if (!value) return false;
  if (value === "::1" || value === "127.0.0.1") return true;
  if (value.startsWith("::ffff:")) return value.slice("::ffff:".length) === "127.0.0.1";
  return false;
}

/**
 * True for a Tailscale CGNAT address: 100.64.0.0/10 (v4) or the fd7a:115c:a1e0::/48
 * ULA range (v6). Mirrors isTailscaleIpHost in src/proxy-helpers.ts.
 */
function isTailscaleAddress(value: string): boolean {
  const address = value.startsWith("::ffff:") ? value.slice("::ffff:".length) : value;
  if (address.includes(".")) {
    const parts = address.split(".").map((part) => Number(part));
    return (
      parts.length === 4 &&
      parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255) &&
      parts[0] === 100 &&
      parts[1] >= 64 &&
      parts[1] <= 127
    );
  }
  return address.toLowerCase().startsWith("fd7a:115c:a1e0:");
}

/**
 * Normalizes an x-forwarded-for hop into a bare address: strips IPv6 brackets
 * and any `:port` suffix, and unwraps IPv4-mapped IPv6.
 */
function normalizeForwardedAddress(value: string): string {
  let address = value.trim();
  if (address.startsWith("[")) {
    const close = address.indexOf("]");
    if (close > 0) return address.slice(1, close).toLowerCase();
  }
  // A bare IPv6 literal contains multiple colons and carries no port here; only
  // strip a trailing :port from IPv4 (or bracket-less host:port) forms.
  if ((address.match(/:/g) ?? []).length === 1) address = address.split(":")[0];
  if (address.startsWith("::ffff:")) address = address.slice("::ffff:".length);
  return address.toLowerCase();
}

// Tailnet identity gate (cave-zm6pn). Remote (phone) access is authorized by
// per-device Tailscale identity rather than a shared bearer secret. Only stable
// node IDs named in COVEN_CAVE_TAILNET_ALLOWED_NODES are admitted; an empty
// allowlist disables the feature entirely (fail closed — no allowlist, no
// tailnet access).
//
// Why x-forwarded-for is trustworthy HERE specifically: the TCP peer must
// already be loopback, because `tailscale serve` terminates TLS and forwards to
// 127.0.0.1. A local process able to forge this header could instead connect
// directly to loopback, which grants strictly MORE authority (full local-peer
// trust via isDirectLoopbackRequest). So reading it adds no new exposure while
// upgrading remote auth from a shared secret to WireGuard-backed device
// identity.
const TAILNET_PEER_HEADER = "x-coven-cave-tailnet-peer";
const TAILNET_PEER_SECRET = randomUUID();
process.env.COVEN_CAVE_TAILNET_PEER_SECRET = TAILNET_PEER_SECRET;
const TAILNET_STATUS_REFRESH_MS = 30_000;

// Passkey presence (cave-brksh). A verified WebAuthn assertion proves a human
// authenticated on the device just now; this per-boot secret is what carries
// that fact from the assert route to the proxy on subsequent requests. Minted
// here for the same reason as the two secrets above — the value never leaves
// the process, and a restart invalidating every outstanding presence token is
// the desired behavior rather than a limitation.
process.env.COVEN_CAVE_PASSKEY_SESSION_SECRET = randomUUID();

function allowedTailnetNodeIds(): Set<string> {
  const raw = process.env.COVEN_CAVE_TAILNET_ALLOWED_NODES ?? "";
  return new Set(
    raw
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0),
  );
}

/**
 * address -> stable node ID, for allowlisted peers only. Refreshed off a
 * `tailscale status --json` poll rather than resolved per request: the request
 * handler below is synchronous and a per-request subprocess would add tens of
 * milliseconds to every request. A stale entry can only ever name a node that
 * was allowlisted anyway, and the refresh interval bounds how long a revoked
 * device keeps working.
 */
let tailnetPeerAddresses = new Map<string, string>();
let tailnetRefreshInFlight = false;

async function refreshTailnetPeers(): Promise<void> {
  const allowed = allowedTailnetNodeIds();
  if (allowed.size === 0) {
    tailnetPeerAddresses = new Map();
    return;
  }
  if (tailnetRefreshInFlight) return;
  tailnetRefreshInFlight = true;
  try {
    const { stdout } = await execFileAsync(
      process.env.COVEN_CAVE_TAILSCALE_BIN ?? "tailscale",
      ["status", "--json"],
      { timeout: 10_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
    );
    const status = JSON.parse(stdout) as {
      Peer?: Record<string, { ID?: string; TailscaleIPs?: string[] }>;
    };
    const next = new Map<string, string>();
    for (const peer of Object.values(status.Peer ?? {})) {
      const nodeId = peer.ID;
      if (!nodeId || !allowed.has(nodeId)) continue;
      for (const ip of peer.TailscaleIPs ?? []) {
        next.set(normalizeForwardedAddress(ip), nodeId);
      }
    }
    tailnetPeerAddresses = next;
  } catch (err) {
    // Fail closed: an unreadable tailnet status must never leave a previously
    // built allowlist standing, or a revoked device would keep its access for
    // as long as `tailscale` stayed broken.
    tailnetPeerAddresses = new Map();
    console.warn("[cave] tailnet peer refresh failed:", (err as Error)?.message ?? err);
  } finally {
    tailnetRefreshInFlight = false;
  }
}

/**
 * The allowlisted stable node ID behind a Tailscale-Serve-forwarded request, or
 * null. Requires a loopback TCP peer (Serve always forwards over loopback) and
 * a forwarded-for hop that is both a Tailscale CGNAT address and currently
 * mapped to an allowlisted node.
 */
function resolveTailnetPeer(req: IncomingMessage): string | null {
  if (tailnetPeerAddresses.size === 0) return null;
  if (!isLoopbackAddress(req.socket.remoteAddress)) return null;
  const forwarded = req.headers["x-forwarded-for"];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(",")[0];
  if (!first) return null;
  const address = normalizeForwardedAddress(first);
  if (!isTailscaleAddress(address)) return null;
  return tailnetPeerAddresses.get(address) ?? null;
}

/**
 * A request that provably originated on this machine: the TCP peer is
 * loopback (non-spoofable — read off the socket), no proxy forwarded it
 * (Tailscale Serve delivers remote phones over loopback but always adds
 * forwarding headers the remote client cannot strip), and the Host is a
 * loopback authority (a Serve route that forwards the ts.net Host fails this
 * even if its forwarding headers were ever absent). Deliberately redundant:
 * both the forwarding-marker and Host checks must fail for a forwarded
 * request to be misclassified as local.
 */
function isDirectLoopbackRequest(req: IncomingMessage): boolean {
  if (!isLoopbackAddress(req.socket.remoteAddress)) return false;
  for (const header of FORWARDING_HEADERS) {
    if (req.headers[header] !== undefined) return false;
  }
  return isLoopbackHost(req.headers.host);
}

function sameOrigin(value: string | undefined, expectedOrigin: string): boolean {
  if (!value) return true;
  try {
    const url = new URL(value);
    if (url.origin === expectedOrigin) return true;

    const expected = new URL(expectedOrigin);
    // Scheme-agnostic host match: `tailscale serve` terminates TLS upstream,
    // so a browser page served over https://<host>.ts.net opens its terminal
    // socket with Origin https://… while the expectation string here is built
    // as http://<Host>. The host (incl. port) equality is the actual
    // cross-site defence — a hostile page cannot declare this host as its
    // Origin — so the scheme difference must not 403 the upgrade.
    if (url.host === expected.host) return true;
    return (
      url.protocol === expected.protocol &&
      url.port === expected.port &&
      isLoopbackHost(url.host) &&
      isLoopbackHost(expected.host)
    );
  } catch {
    return false;
  }
}

function isAllowedUpgradeSource(req: IncomingMessage, tokenAuthenticated = false): boolean {
  const host = req.headers.host;
  // The peer must always be loopback: `tailscale serve` terminates TLS and
  // forwards to 127.0.0.1, so a legitimate tailnet client still arrives over
  // loopback. A non-loopback peer is a direct LAN/WAN connection — never trust.
  if (!isLoopbackAddress(req.socket.remoteAddress)) return false;
  if (!isLoopbackHost(host)) {
    // A meaningful same-origin/host gate needs a Host header; fail closed on
    // malformed upgrade requests instead of letting them ride a relaxation.
    if (!host) return false;
    // The only way a non-loopback Host is legitimate is a token-authenticated
    // upgrade (paired iOS app / handoff browser holding a signed access token)
    // arriving via `tailscale serve`, which forwards the request's
    // `<host>.ts.net` Host, NOT 127.0.0.1: the credential proves the caller,
    // exactly like proxy.ts's isAllowedApiHost(mobileAccessAuthenticated)
    // relaxation on REST. Without this, a paired phone's terminal 403s at the
    // host gate while every REST call works (the "terminal tab never
    // connects" bug). The sameOrigin gate below still blocks cross-site
    // browser upgrades. Tailnet membership alone is NOT authorization:
    // credential-less upgrades remain loopback-host only.
    if (tokenAuthenticated) return sameOrigin(req.headers.origin, `http://${host}`);
    return false;
  }
  return sameOrigin(req.headers.origin, `http://${host}`);
}

function firstQueryValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** `-1` is a capability probe: cursor-aware clients use it on their first
 * attach, then send the last delivered absolute byte cursor on reconnect.
 * Absence remains the legacy full-replay protocol. */
function parsePtyReplayCursor(value: string | string[] | undefined): number | undefined | null {
  const raw = firstQueryValue(value);
  if (raw === undefined) return undefined;
  if (raw === "-1") return -1;
  if (!/^(?:0|[1-9]\d*)$/.test(raw)) return null;
  const cursor = Number(raw);
  return Number.isSafeInteger(cursor) ? cursor : null;
}

type UpgradeQuery = Record<string, string | string[] | undefined>;

const UPGRADE_URL_BASE = "http://localhost";
const MAX_UPGRADE_QUERY_SEGMENTS = 1_000;
const ABSOLUTE_FORM_RE = /^[a-z][a-z\d+.-]*:\/\//i;

function boundedUpgradeQuery(suffix: string): string {
  if (!suffix.startsWith("?")) return "";

  const fragmentStart = suffix.indexOf("#", 1);
  const rawQuery = suffix.slice(1, fragmentStart === -1 ? undefined : fragmentStart);
  let segmentCount = 1;
  for (let index = 0; index < rawQuery.length; index += 1) {
    if (rawQuery[index] !== "&") continue;
    if (segmentCount >= MAX_UPGRADE_QUERY_SEGMENTS) return rawQuery.slice(0, index);
    segmentCount += 1;
  }
  return rawQuery;
}

function parseUpgradeTarget(rawUrl: string): { pathname: string; query: UpgradeQuery } {
  const pathEnd = rawUrl.search(/[?#]/);
  const rawPath = pathEnd === -1 ? rawUrl : rawUrl.slice(0, pathEnd);
  const suffix = pathEnd === -1 ? "" : rawUrl.slice(pathEnd);
  const normalizedPath = rawPath.replaceAll("\\", "/");
  const absoluteForm = ABSOLUTE_FORM_RE.exec(normalizedPath);

  // Prefix relative and origin-form targets with `/.` so WHATWG parsing cannot
  // reinterpret a leading `//` as an authority. The raw request remains
  // untouched when a valid non-PTY upgrade is forwarded to Next.
  const rootedPath = normalizedPath.startsWith("/") ? normalizedPath : `/${normalizedPath}`;
  const parsedUrl = absoluteForm
    ? new URL(normalizedPath)
    : new URL(`/.${rootedPath}`, UPGRADE_URL_BASE);

  // Bound the raw `&`-separated segments before URLSearchParams sees them.
  // querystring.parse() counts empty segments toward maxKeys, while iterating
  // URLSearchParams alone would skip them and parse the entire query first.
  parsedUrl.search = `?${boundedUpgradeQuery(suffix)}`;

  // WHATWG URL canonicalizes dot segments. Route against the pre-canonical
  // path so unusual request targets cannot broaden into /api/pty-ws. For a
  // standard absolute-form target, strip only its scheme and authority.
  let pathname = normalizedPath;
  if (absoluteForm) {
    const pathStart = normalizedPath.indexOf("/", absoluteForm[0].length);
    pathname = pathStart === -1 ? "/" : normalizedPath.slice(pathStart);
  }

  // node:querystring, used by url.parse(..., true), returns a null-prototype
  // object and processes at most 1,000 segments by default. Preserve both
  // details while retaining first-value and duplicate ordering semantics.
  const query: UpgradeQuery = Object.create(null);
  for (const [key, value] of parsedUrl.searchParams) {
    const current = query[key];
    if (current === undefined) query[key] = value;
    else if (Array.isArray(current)) current.push(value);
    else query[key] = [current, value];
  }

  return { pathname, query };
}

function isPtyAuthRequired(): boolean {
  return Boolean(accessToken() || SIDECAR_TOKEN);
}

function shouldRejectUnauthenticatedPtyUpgrade({
  sidecarTokenConfigured = false,
  accessTokenConfigured = false,
  tokenAuthenticated = false,
  directLoopback = false,
} = {}) {
  if (tokenAuthenticated || directLoopback) return false;
  return sidecarTokenConfigured || accessTokenConfigured;
}

/**
 * Authorize an /api/events-ws upgrade (#5830). It shares the PTY upgrade's
 * source, origin and credential checks, so a remote or forwarded client needs
 * the paired access or sidecar credential. It deliberately omits the PTY's
 * remote passkey-presence gate: the event socket exposes only invalidation
 * metadata, never a shell, and paired apps must refresh without a passkey
 * prompt. Failures return a bare status and disclose nothing about the broker.
 */
function authorizeEventUpgrade(req: IncomingMessage, query: UpgradeQuery): 200 | 401 | 403 {
  const tokenAuthenticated = isPtyAuthRequired() ? isAuthorized(req, query) : false;
  if (!isAllowedUpgradeSource(req, tokenAuthenticated)) return 403;
  if (shouldRejectUnauthenticatedPtyUpgrade({
    sidecarTokenConfigured: Boolean(SIDECAR_TOKEN),
    accessTokenConfigured: Boolean(accessToken()),
    tokenAuthenticated,
    directLoopback: isDirectLoopbackRequest(req),
  })) return 401;
  return 200;
}

function isAuthorized(req: IncomingMessage, query: Record<string, string | string[] | undefined>): boolean {
  if (!isPtyAuthRequired()) return false;

  const queryToken = firstQueryValue(query[ACCESS_QUERY_PARAM]);
  const sidecarQueryToken = firstQueryValue(query[SIDECAR_QUERY_PARAM]);
  const candidates = [bearerToken(req), queryToken, sidecarQueryToken, ...getTokensFromCookie(req.headers.cookie)];
  return candidates.some(isExpectedPtyToken);
}

function defaultShell(): string {
  if (process.platform === "darwin") return "/bin/zsh";
  if (process.platform === "win32") {
    return "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
  }
  return process.env.SHELL ?? "/bin/bash";
}

function defaultShellArgs(): string[] {
  if (process.platform === "win32") return ["-NoLogo"];
  return ["-l"];
}

function augmentedPath(): string {
  const inherited = process.env.PATH ?? "";
  const sep = process.platform === "win32" ? ";" : ":";
  const extras =
    process.platform === "win32"
      ? [
          "C:\\Windows\\System32",
          "C:\\Windows",
          "C:\\Program Files\\Git\\cmd",
          "C:\\Program Files\\nodejs",
        ]
      : [
          "/opt/homebrew/bin",
          "/opt/homebrew/sbin",
          "/usr/local/bin",
          "/usr/local/sbin",
          "/usr/bin",
          "/bin",
          "/usr/sbin",
          "/sbin",
        ];

  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of inherited.split(sep).concat(extras)) {
    if (!part || seen.has(part)) continue;
    seen.add(part);
    out.push(part);
  }
  return out.join(sep);
}

function validateCwd(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const stat = statSync(raw);
  if (!stat.isDirectory()) {
    throw new Error("projectRoot must be a directory");
  }
  return raw;
}

// The server is usually launched by pnpm (dev) or as a bundled sidecar, and
// pnpm exports its whole config to children as npm_config_* env vars. A
// shell that inherits them gets "npm warn Unknown env config …" on every
// npm command, and npm/pnpm/yarn invoked there read pnpm's settings as if
// the user had set them. Strip the package-manager lifecycle namespace —
// and the server's own NODE_ENV — before handing the env to a user shell.
// Mirrors scrubInheritedProcessModeEnv in src/lib/child-spawn-env.ts, which
// applies the same list to the harness/daemon spawn baseline (#5731); a test
// there pins the two lists equal.
const PTY_ENV_DROPPED = new Set(["NODE_ENV", "INIT_CWD", "PNPM_SCRIPT_SRC_DIR"]);
// Sidecar-internal namespaces (cave-o01k): the packaged app's serialized Next
// config breaks builds run from the terminal, and the sidecar auth tokens are
// secrets that would 401-gate a dev server inheriting them. Mirrors
// scrubSidecarInternalEnv in src/lib/coven-bin.ts (this file stays
// import-free of src/ so the packaged sidecar can run it standalone).
const PTY_ENV_DROPPED_PREFIXES = ["COVEN_CAVE_", "__NEXT_PRIVATE_"];

function sanitizedEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (/^npm_/i.test(key)) continue;
    if (PTY_ENV_DROPPED.has(key)) continue;
    if (PTY_ENV_DROPPED_PREFIXES.some((prefix) => key.startsWith(prefix))) continue;
    env[key] = value;
  }
  return env;
}

function sendPtyData(ws: WebSocket, data: Buffer): boolean {
  if (ws.readyState !== WebSocket.OPEN) return false;
  const frame = Buffer.allocUnsafe(1 + data.length);
  frame[0] = 0x01;
  data.copy(frame, 1);
  try {
    ws.send(frame);
    return true;
  } catch {
    return false;
  }
}

/** Cursor control frames are opt-in (`ptyReplayCursor` query parameter), so
 * legacy clients continue to receive the original 0x01 + terminal bytes wire
 * format unchanged. The cursor is a safe integer stored as Float64 LE; that
 * covers many petabytes while working in every supported WebView. */
function sendPtyReplayCursor(ws: WebSocket, cursor: number, reset: boolean): boolean {
  if (ws.readyState !== WebSocket.OPEN) return false;
  const frame = Buffer.allocUnsafe(10);
  frame[0] = 0x06;
  frame.writeDoubleLE(cursor, 1);
  frame[9] = reset ? 1 : 0;
  try {
    ws.send(frame);
    return true;
  } catch {
    return false;
  }
}

function clearPendingPtyOutput(session: PtySession): void {
  if (session.flushTimer) {
    clearTimeout(session.flushTimer);
    session.flushTimer = null;
  }
  session.pendingOutput = [];
  session.pendingOutputBytes = 0;
}

function armPtyDetach(threadId: string, session: PtySession): void {
  if (session.detachTimer) clearTimeout(session.detachTimer);
  session.detachTimer = setTimeout(() => {
    const current = sessions.get(threadId);
    if (current !== session || current.ws) return;
    sessions.delete(threadId);
    try {
      session.pty.kill();
    } catch {
      // Already gone.
    }
  }, DETACH_GRACE_MS);
}

function detachPtyConsumer(threadId: string, session: PtySession, ws: WebSocket): void {
  if (session.ws !== ws) return;
  session.ws = null;
  clearPendingPtyOutput(session);
  armPtyDetach(threadId, session);
}

function evictSlowPtyConsumer(threadId: string, session: PtySession, ws: WebSocket): void {
  if (session.ws !== ws) return;
  // Closing only the transport is intentional: output remains in the bounded
  // ring and the live PTY gets the normal reconnect grace window.
  detachPtyConsumer(threadId, session, ws);
  try {
    ws.close(PTY_SLOW_CONSUMER_CLOSE_CODE, PTY_SLOW_CONSUMER_CLOSE_REASON);
  } catch {
    // The close handler is only cleanup; the session is already detached.
  }
}

function flushPtyOutput(threadId: string, session: PtySession): void {
  session.flushTimer = null;
  const ws = session.ws;
  if (!ws || session.pendingOutputBytes === 0) return;

  const chunks = session.pendingOutput;
  clearPendingPtyOutput(session);
  const payload = Buffer.concat(chunks);
  if (ws.readyState !== WebSocket.OPEN || session.ws !== ws) return;
  if (ws.bufferedAmount + payload.length + 1 > PTY_WS_BUFFERED_AMOUNT_LIMIT) {
    evictSlowPtyConsumer(threadId, session, ws);
    return;
  }
  if (!sendPtyData(ws, payload)) {
    detachPtyConsumer(threadId, session, ws);
  }
}

function queuePtyOutput(threadId: string, session: PtySession, data: Buffer): void {
  if (!session.ws || data.length === 0) return;
  let offset = 0;
  while (offset < data.length && session.ws) {
    const room = PTY_FRAME_MAX_BYTES - session.pendingOutputBytes;
    const take = Math.min(room, data.length - offset);
    const chunk = data.subarray(offset, offset + take);
    // Full frames flush synchronously. A short final slice survives until the
    // coalescing timer, so give it a bounded backing allocation instead of
    // pinning an arbitrarily large node-pty callback through a Buffer view.
    if (session.pendingOutputBytes + take === PTY_FRAME_MAX_BYTES) {
      session.pendingOutput.push(chunk);
    } else {
      const boundedChunk = Buffer.allocUnsafeSlow(chunk.length);
      chunk.copy(boundedChunk);
      session.pendingOutput.push(boundedChunk);
    }
    session.pendingOutputBytes += take;
    offset += take;
    if (session.pendingOutputBytes === PTY_FRAME_MAX_BYTES) {
      flushPtyOutput(threadId, session);
    }
  }
  if (session.ws && session.pendingOutputBytes > 0 && !session.flushTimer) {
    session.flushTimer = setTimeout(
      () => flushPtyOutput(threadId, session),
      PTY_FRAME_COALESCE_MS,
    );
  }
}

/** Queue either the missed suffix (cursor clients) or the bounded complete
 * ring (legacy clients). Sending the cursor control frame first means every
 * following 0x01 payload advances the client cursor byte-for-byte. */
function replayPtyOutput(
  threadId: string,
  session: PtySession,
  replayCursor: number | undefined,
): void {
  if (!session.ws || session.scrollbackBytes === 0) {
    if (session.ws && replayCursor !== undefined) {
      sendPtyReplayCursor(
        session.ws,
        session.streamEnd,
        replayCursor !== -1 && replayCursor !== session.streamEnd,
      );
    }
    return;
  }

  if (replayCursor === undefined) {
    for (const chunk of session.scrollback) queuePtyOutput(threadId, session, chunk);
    return;
  }

  const validCursor =
    replayCursor >= session.scrollbackStart && replayCursor <= session.streamEnd;
  const start = validCursor && replayCursor !== -1 ? replayCursor : session.scrollbackStart;
  const reset = replayCursor !== -1 && !validCursor;
  const ws = session.ws;
  if (
    !ws ||
    ws.bufferedAmount + 10 > PTY_WS_BUFFERED_AMOUNT_LIMIT ||
    !sendPtyReplayCursor(ws, start, reset)
  ) {
    if (ws) evictSlowPtyConsumer(threadId, session, ws);
    return;
  }
  for (const chunk of scrollbackFrom(session, start)) queuePtyOutput(threadId, session, chunk);
}

function sendPtyExit(ws: WebSocket, exitCode: number): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  const frame = Buffer.allocUnsafe(5);
  frame[0] = 0x02;
  frame.writeInt32LE(exitCode, 1);
  ws.send(frame);
}

function spawnPty(
  threadId: string,
  ws: WebSocket,
  cols: number,
  rows: number,
  cwd: string | undefined,
  replayCursor: number | undefined,
): void {
  const shellPath = augmentedPath();
  // Auth terminals must resolve the same managed CLI and Node as local chat.
  const authPath = threadId.startsWith("cave.auth.")
    ? managedNodeSpawnEnv({ ...process.env, PATH: shellPath })?.PATH
    : undefined;
  const shell = pty.spawn(defaultShell(), defaultShellArgs(), {
    name: "xterm-256color",
    cols: cols > 0 ? cols : 120,
    rows: rows > 0 ? rows : 40,
    cwd: cwd ?? process.env.HOME ?? process.cwd(),
    env: {
      ...sanitizedEnv(),
      PATH: authPath ?? shellPath,
      TERM: "xterm-256color",
      COLORTERM: "truecolor",
      COVENCAVE: "1",
      LANG: process.env.LANG ?? "en_US.UTF-8",
      LC_ALL: process.env.LC_ALL ?? "en_US.UTF-8",
    },
  });

  const session: PtySession = {
    pty: shell,
    ws: null,
    scrollback: [],
    scrollbackBytes: 0,
    scrollbackStart: 0,
    streamEnd: 0,
    pendingOutput: [],
    pendingOutputBytes: 0,
    flushTimer: null,
    detachTimer: null,
  };
  sessions.set(threadId, session);

  shell.onData((data: string) => {
    // Keep the ring filling even while detached so a client that reattaches
    // (split/reorg remount, reload, sleep/wake) sees what happened while it
    // was away. Route live output to the CURRENTLY-attached socket, not the
    // spawn-time one — adoptSession swaps session.ws on reattach.
    const bytes = Buffer.from(data, "utf8");
    appendScrollback(session, bytes);
    queuePtyOutput(threadId, session, bytes);
  });
  shell.onExit(({ exitCode }: { exitCode?: number | null }) => {
    const current = sessions.get(threadId);
    // Ensure all bytes observed before onExit stay ahead of the exit frame.
    if (session.ws) flushPtyOutput(threadId, session);
    if (current?.pty === shell) {
      if (current.detachTimer) clearTimeout(current.detachTimer);
      clearPendingPtyOutput(current);
      sessions.delete(threadId);
    }
    if (session.ws) {
      sendPtyExit(session.ws, exitCode ?? 0);
      session.ws.close(1000, "pty exit");
    }
  });

  adoptSession(threadId, session, ws, cols, rows, replayCursor);
}

function rawDataToBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

function onWsMessage(threadId: string, data: RawData): void {
  const session = sessions.get(threadId);
  if (!session) return;

  const frame = rawDataToBuffer(data);
  const tag = frame[0];
  if (tag === 0x03) {
    session.pty.write(frame.subarray(1).toString("utf8"));
  } else if (tag === 0x04 && frame.length >= 5) {
    const cols = frame.readUInt16LE(1);
    const rows = frame.readUInt16LE(3);
    if (cols > 0 && rows > 0) {
      session.pty.resize(cols, rows);
    }
  } else if (tag === 0x05) {
    // Explicit tab-close (client sent a kill frame): reap the shell NOW rather
    // than detaching with a grace window. Without this, a WS-transport tab close
    // just drops the socket, which the close handler treats as a transient
    // detach — leaking the shell (and its foreground job) for DETACH_GRACE_MS.
    if (session.detachTimer) clearTimeout(session.detachTimer);
    clearPendingPtyOutput(session);
    sessions.delete(threadId);
    try {
      session.pty.kill();
    } catch {
      // Already gone.
    }
  }
}

/** Attach a (re)connecting client to an already-running PTY: the previous
 *  socket (if any) is told it was replaced, the pending detach-kill is
 *  cancelled, and the scrollback ring is replayed so the client repaints. */
function adoptSession(
  threadId: string,
  session: PtySession,
  ws: WebSocket,
  cols: number,
  rows: number,
  replayCursor: number | undefined,
): void {
  if (session.detachTimer) {
    clearTimeout(session.detachTimer);
    session.detachTimer = null;
  }
  const previous = session.ws;
  clearPendingPtyOutput(session);
  session.ws = ws;
  if (previous && previous !== ws) {
    try {
      previous.close(1000, "replaced");
    } catch {
      // Already closed.
    }
  }
  if (cols > 0 && rows > 0) {
    try {
      session.pty.resize(cols, rows);
    } catch {
      // Exited between adopt and resize; onExit handles the rest.
    }
  }
  replayPtyOutput(threadId, session, replayCursor);
}

function handlePtyConnection(
  ws: WebSocket,
  threadId: string,
  cols: number,
  rows: number,
  cwd?: string,
  replayCursor?: number,
): void {
  // Same threadId while the shell is alive (tab switch, page reload, network
  // blip, second window) → adopt the running PTY instead of killing it.
  // Killing here was the old behavior, and it cost the user their shell on
  // every reconnect.
  const existing = sessions.get(threadId);
  if (existing) {
    adoptSession(threadId, existing, ws, cols, rows, replayCursor);
  } else {
    spawnPty(threadId, ws, cols, rows, cwd, replayCursor);
  }

  ws.on("message", (data: RawData) => onWsMessage(threadId, data));
  ws.on("close", () => {
    const session = sessions.get(threadId);
    // A newer socket already adopted this shell (adoptSession swapped ws and
    // closed us as "replaced") — nothing to reap.
    if (!session || session.ws !== ws) return;
    // Detach, don't kill: give the client a grace window to come back
    // (layout restructure remount, reload, sleep/wake). The ring keeps
    // collecting output; the timer reaps only truly-abandoned shells.
    detachPtyConsumer(threadId, session, ws);
  });
}

function loopbackHostname(raw = process.env.HOSTNAME) {
  if (raw === "127.0.0.1" || raw === "localhost" || raw === "::1") {
    return raw;
  }
  return "127.0.0.1";
}

function loopbackHttpEndpoint(hostname: string, port: number): string {
  const urlHostname = hostname === "::1" ? `[${hostname}]` : hostname;
  return `http://${urlHostname}:${port}`;
}

const dev = process.env.NODE_ENV !== "production";
const hostname = loopbackHostname();
const port = cavePort();

ownStartupWorkerShutdown();
const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();
// src/instrumentation.ts starts background services explicitly; routes load on demand.

const wss = new WebSocketServer({ noServer: true });
const remotePtyClients = new Set<WebSocket>();

// ── Event plane (#5830) ───────────────────────────────────────────────────────
// Invalidations only, over /api/events-ws: "this snapshot may be stale". Off
// unless COVEN_CAVE_EVENT_PLANE_ENABLED=1; with the switch off there is no
// broker, the upgrade is refused, and publishing is a quiet no-op. Next routes
// reach the broker through this globalThis bridge because Next bundles them
// apart from this server.
const eventBroker = isEventPlaneEnabled(process.env)
  ? createEventBroker({
    ringCountLimit: boundedPositiveInt(
      process.env.COVEN_CAVE_EVENT_RING_COUNT,
      EVENT_RING_COUNT_DEFAULT,
      EVENT_RING_COUNT_MAX,
    ),
  })
  : null;
const eventPlanePublisher: CaveEventPlanePublisher = {
  enabled: eventBroker !== null,
  markResourceChanged: (topic, entityIds) => eventBroker?.publish(topic, entityIds),
};
globalThis.__covenCaveEventPlanePublisher = eventPlanePublisher;
// Aggregate counters only, for /api/daemon/diagnostics (#5862).
globalThis.__covenCaveEventPlaneDiagnostics = () => summarizeEventPlaneDiagnostics(eventBroker?.diagnostics() ?? null);
// ws refuses anything past maxPayload with its own 1009 close; frames between
// the protocol bound and this get the protocol's 4402 from the broker.
const eventWss = new WebSocketServer({ noServer: true, maxPayload: MAX_EVENT_MESSAGE_BYTES * 4 });
const remoteEventClients = new Set<WebSocket>();

function refuseEventUpgrade(socket: { write(chunk: string): unknown; destroy(): void }, status: 401 | 403 | 404): void {
  const line = status === 401 ? "401 Unauthorized" : status === 403 ? "403 Forbidden" : "404 Not Found";
  socket.write(`HTTP/1.1 ${line}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

/**
 * Authorize first, so a refused client learns nothing about the plane, then
 * refuse a disabled plane, then hand the socket to the broker. Remote clients
 * are tracked so a device-access policy change ends their sessions, as it
 * does for remote terminals.
 */
function handleEventUpgrade(
  req: IncomingMessage,
  socket: Parameters<WebSocketServer["handleUpgrade"]>[1],
  head: Buffer,
  query: UpgradeQuery,
): void {
  const status = authorizeEventUpgrade(req, query);
  if (status !== 200) {
    refuseEventUpgrade(socket, status);
    return;
  }
  const broker = eventBroker;
  if (!broker) {
    refuseEventUpgrade(socket, 404);
    return;
  }
  eventWss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
    const handlers = broker.attach(ws);
    const remote = !isDirectLoopbackRequest(req);
    const releaseRemote = remote ? deviceAccess.holdRemoteConnection() : null;
    if (remote) remoteEventClients.add(ws);
    const closed = () => {
      remoteEventClients.delete(ws);
      releaseRemote?.();
      handlers.closed();
    };
    ws.on("message", (data: RawData, isBinary: boolean) => handlers.message(data, isBinary));
    ws.on("pong", () => handlers.pong());
    ws.once("close", closed);
    ws.once("error", closed);
  });
}
const deviceAccessSecret = randomUUID();
process.env.COVEN_CAVE_DEVICE_ACCESS_SECRET = deviceAccessSecret;
// NOT awaited. Hardening the device-access store spawns a PowerShell ACL probe
// per file on Windows, and when those stall the server never reaches listen() —
// the packaged-server probe then reports "did not answer within 90000 ms"
// (cave-9jt60). Device pairing is one feature; it does not get to decide
// whether the server exists. It fails closed on its own instead.
// Discovery hardens the parent Cave directory. Windows inheritance propagation
// can undo a concurrent child DACL repair, so finish that attempt first.
const discoveryInitialization = Promise.withResolvers<void>();
const deferredDeviceAccess = deferDeviceAccessStore(async () => {
  await discoveryInitialization.promise;
  return createDeviceAccessStore();
});
const deviceAccessStore = deferredDeviceAccess.store;
const deviceAccess = createDeviceAccessGateway({
  store: deviceAccessStore,
  isDirectLoopback: isDirectLoopbackRequest,
  sidecarToken: SIDECAR_TOKEN,
  packaged: process.env.COVEN_CAVE_BUNDLE === "1",
  stampSecret: deviceAccessSecret,
  onAuthenticated(req, device) {
    req.headers[TAILNET_PEER_HEADER] = `${TAILNET_PEER_SECRET}:${device.peer.nodeId}`;
  },
  onPolicyChanged() {
    for (const client of remotePtyClients) client.terminate();
    for (const client of remoteEventClients) client.terminate();
  },
});

let closeHttpForShutdown: (() => Promise<void>) | undefined;
let httpShutdownStarted = false;
function shutdownHttpServer(): void {
  if (httpShutdownStarted) return;
  httpShutdownStarted = true;
  cleanupStandaloneClientV1Discovery();
  terminatePtySessions();
  eventBroker?.shutdown();
  void coordinateStartupWorkerShutdown(closeHttpForShutdown ?? (() => Promise.resolve())).then(result => {
    const complete = [result.http, ...Object.values(result.workers)].every(outcome => outcome.status === "drained");
    if (!complete) console.warn("[startup-workers] Incomplete shutdown:", result);
    process.exit(complete ? 0 : 1);
  }, error => {
    console.error("[startup-workers] Shutdown failed:", error);
    process.exit(1);
  });
}

process.on("SIGINT", shutdownHttpServer);
process.on("SIGTERM", shutdownHttpServer);

await app.prepare();
const nextUpgradeHandler = app.getUpgradeHandler();

// Next's own bundled middleware (the one its router-server applies for
// `compress`), which this custom server otherwise bypasses (#5576).
const remoteJsonCompression = createRemoteJsonCompression(require("next/dist/compiled/compression"));

const server = createServer((req, res) => {
  // Both stamps are trustworthy only because any client-supplied copy dies
  // here, before Next (and proxy.ts) ever see the request.
  delete req.headers[LOCAL_PEER_HEADER];
  delete req.headers[TAILNET_PEER_HEADER];
  const directLoopback = isDirectLoopbackRequest(req);
  if (directLoopback) {
    req.headers[LOCAL_PEER_HEADER] = LOCAL_PEER_SECRET;
  }
  const tailnetNodeId = resolveTailnetPeer(req);
  if (tailnetNodeId) {
    req.headers[TAILNET_PEER_HEADER] = `${TAILNET_PEER_SECRET}:${tailnetNodeId}`;
  }
  const dispatch = () => {
    void deviceAccess.handle(req, res).then((handled) => {
      if (!handled) return handle(req, res);
    }).catch((error: unknown) => {
      console.error("[device-access] Request handling failed:", error);
      res.destroy(error instanceof Error ? error : undefined);
    });
  };
  if (shouldCompressRemoteRequest(req, directLoopback)) remoteJsonCompression(req, res, dispatch);
  else dispatch();
});

server.on("close", () => {
  void deviceAccess.close().then(() => deviceAccessStore.close()).catch((error: unknown) => {
    console.error("[device-access] Shutdown failed:", error);
  });
});

server.on("upgrade", async (req, socket, head) => {
  try {
    if (await deviceAccess.blocksUpgrade(req)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      socket.destroy();
      return;
    }
  } catch (error) {
    console.error("[device-access] Upgrade refused:", error);
    socket.destroy();
    return;
  }
  let pathname: string;
  let query: UpgradeQuery;
  try {
    ({ pathname, query } = parseUpgradeTarget(req.url ?? "/"));
  } catch {
    socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    socket.destroy();
    return;
  }

  if (pathname === CAVE_EVENT_PATH) {
    handleEventUpgrade(req, socket, head, query);
    return;
  }

  if (pathname !== "/api/pty-ws") {
    void nextUpgradeHandler(req, socket, head).catch((err) => {
      console.error(`Failed to handle websocket upgrade for ${req.url ?? "unknown url"}`, err);
      socket.destroy();
    });
    return;
  }

  // Verify credentials before the host gate: a valid signed access token
  // (paired iOS terminal / handoff browser over `tailscale serve`, which
  // forwards the `<host>.ts.net` Host) legitimately arrives with a
  // non-loopback Host and must pass the source gate on the strength of its
  // token — mirroring proxy.ts's isAllowedApiHost relaxation on REST.
  // Forwarding headers are not credentials at this boundary: a local process
  // can forge them, so allowlisted tailnet identity alone must never authorize
  // spawning or adopting a shell. The resolved tailnet node id is still needed
  // below to verify the passkey presence token's tailnet-device binding.
  const tailnetNodeId = resolveTailnetPeer(req);
  const tokenAuthenticated = isPtyAuthRequired() ? isAuthorized(req, query) : false;

  if (!isAllowedUpgradeSource(req, tokenAuthenticated)) {
    socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    socket.destroy();
    return;
  }

  // Direct, unforwarded loopback is the browser's no-prompt PTY path. Remote
  // and forwarded clients still need a configured credential before they can
  // spawn or adopt a shell.
  if (shouldRejectUnauthenticatedPtyUpgrade({
    sidecarTokenConfigured: Boolean(SIDECAR_TOKEN),
    accessTokenConfigured: Boolean(accessToken()),
    tokenAuthenticated,
    directLoopback: isDirectLoopbackRequest(req),
  })) {
    socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    socket.destroy();
    return;
  }

  // Unlike ordinary API requests, this upgrade is handled here rather than by
  // Next middleware. Apply the same remote passkey gate before granting shell
  // access; direct loopback remains exempt just as it is in proxy.ts.
  if (
    process.env.COVEN_CAVE_PASSKEY_REQUIRED === "1" &&
    !isDirectLoopbackRequest(req) &&
    !hasValidPasskeyPresence(req, tailnetNodeId)
  ) {
    socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    socket.destroy();
    return;
  }

  const threadId = String(query.threadId ?? "");
  if (!threadId) {
    socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    socket.destroy();
    return;
  }

  const replayCursor = parsePtyReplayCursor(query.ptyReplayCursor);
  if (replayCursor === null) {
    socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    socket.destroy();
    return;
  }

  let cwd: string | undefined;
  try {
    cwd = validateCwd(query.projectRoot ? String(query.projectRoot) : undefined);
  } catch {
    socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    socket.destroy();
    return;
  }

  const cols = Number.parseInt(String(query.cols ?? "120"), 10);
  const rows = Number.parseInt(String(query.rows ?? "40"), 10);

  wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
    if (!isDirectLoopbackRequest(req)) {
      remotePtyClients.add(ws);
      const releaseRemote = deviceAccess.holdRemoteConnection();
      ws.once("close", () => { remotePtyClients.delete(ws); releaseRemote(); });
    }
    handlePtyConnection(ws, threadId, cols, rows, cwd, replayCursor);
  });
});

closeHttpForShutdown = () => new Promise<void>((resolve, reject) => {
  if (!server.listening) { resolve(); return; }
  server.close(error => { if (error) reject(error); else resolve(); });
});

// Keep idle HTTP/1.1 connections open longer than clients hold them for
// reuse. Node's 5s default races connection pooling in URLSession (the iOS
// app) and `tailscale serve`'s upstream proxying — the server closes an idle
// socket just as the client reuses it, surfacing as sporadic "network
// connection lost" errors. headersTimeout must exceed keepAliveTimeout so a
// reused socket isn't reaped while request headers are mid-flight.
server.keepAliveTimeout = 75_000;
server.headersTimeout = 80_000;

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

if (!httpShutdownStarted) server.listen(port, hostname, () => {
  try {
    publishStandaloneClientV1DiscoveryRecord(loopbackHttpEndpoint(hostname, port));
  } catch (error) {
    reportClientV1DiscoveryUnavailable(error);
  } finally {
    // A refused discovery record disables client v1, but pairing still gets
    // its own independent, fail-closed ownership verification.
    discoveryInitialization.resolve();
  }
  logStartupHeapCeiling();
  console.log(`> Ready on ${loopbackHttpEndpoint(hostname, port)}`);
  // Discover the spawn PATH (the user's login shell) off the event loop now,
  // not on whichever request first needs it (#5448). Synchronous callers
  // (harness routes, onboarding install, SSH checks, model discovery) then read
  // the shared cache instead of blocking every request for the shell's
  // startup. Not awaited: startup is unchanged, and a request that arrives
  // first joins this same in-flight warm-up.
  void warmHarnessSpawnPath();
});



// Prime the tailnet allowlist immediately, then keep it fresh. unref() so the
// poll never holds the process open on its own.
if (allowedTailnetNodeIds().size > 0) {
  void refreshTailnetPeers();
  setInterval(() => void refreshTailnetPeers(), TAILNET_STATUS_REFRESH_MS).unref();
}

server.once("error", (err: NodeJS.ErrnoException) => {
  cleanupStandaloneClientV1Discovery();
  // The launcher keeps a bounded tail of this output and shows it verbatim when
  // the sidecar dies before it is ready (src-tauri/src/sidecar_startup.rs).
  // Printing the Error object alone put a stack and a properties dump —
  // `errno: -4091, syscall: 'listen'` — on the desktop startup screen, in front
  // of someone whose only real problem was that another copy already held the
  // port. Lead with one legible line; the object still follows it for the log.
  if (err.code === "EADDRINUSE") {
    console.error(
      `> Port ${port} on ${hostname} is already in use (EADDRINUSE); CovenCave cannot serve here.`,
    );
  }
  console.error(err);
  process.exit(1);
});

// ── Heap telemetry (cave-ksjt) ────────────────────────────────────────────────
// Long-lived servers (the packaged sidecar and dev runs alike) have died with
// "Ineffective mark-compacts near heap limit" after hours of uptime, leaving
// no evidence of WHAT filled the heap. This monitor makes the next episode
// diagnosable: it logs a structured warning once heap usage crosses a high
// watermark, and writes ONE heap snapshot per episode as the process
// approaches the limit — before the OOM kill destroys the evidence.
//
// Mirrors src/lib/coven-paths.ts covenHome()/caveHome() for the snapshot
// destination (server.ts is transpiled standalone and cannot import src/).

const HEAP_MONITOR_ENABLED = process.env.COVEN_CAVE_HEAP_MONITOR !== "0";
const HEAP_MONITOR_INTERVAL_MS = (() => {
  const env = Number.parseInt(process.env.COVEN_CAVE_HEAP_MONITOR_INTERVAL_MS ?? "", 10);
  return Number.isFinite(env) && env > 0 ? env : 300_000; // 5 minutes
})();
/** Log a structured warning at ≥85% of the V8 heap limit. */
const HEAP_WARN_RATIO = 0.85;
/** Write the per-episode heap snapshot at ≥95% — about to OOM, capture now. */
const HEAP_SNAPSHOT_RATIO = 0.95;
/** Snapshots kept in the diagnostics dir (oldest pruned first). */
const HEAP_SNAPSHOT_KEEP = 2;
/** Disambiguates snapshots written within the same millisecond. */
let heapSnapshotSeq = 0;

function heapDiagnosticsDir(): string {
  const covenHome = process.env.COVEN_HOME || join(homedir(), ".coven");
  const caveHome = process.env.COVEN_CAVE_HOME || join(covenHome, "cave");
  return join(caveHome, "diagnostics");
}

const mb = (bytes: number): string => `${Math.round(bytes / (1024 * 1024))}MB`;

/** Log the effective V8 heap ceiling once, alongside the ready/port line. */
function logStartupHeapCeiling(): void {
  console.log(`[heap-ceiling] heapLimit=${mb(getHeapStatistics().heap_size_limit)}`);
}

/** Prune oldest heap snapshots so the diagnostics dir never grows unbounded. */
function pruneHeapSnapshots(dir: string): void {
  const snapshots = readdirSync(dir)
    .filter((name) => name.startsWith("cave-heap-") && name.endsWith(".heapsnapshot"))
    .sort(); // names embed an ISO-like timestamp, so lexical order = age order
  while (snapshots.length > HEAP_SNAPSHOT_KEEP) {
    const oldest = snapshots.shift()!;
    try {
      unlinkSync(join(dir, oldest));
    } catch {
      // Already gone — fine.
    }
  }
}

function startHeapMonitor(): void {
  if (!HEAP_MONITOR_ENABLED) return;
  // Latches once per high-heap episode; re-arms after usage recovers below
  // the warn watermark so a later, separate episode captures its own snapshot.
  let snapshotWritten = false;

  const tick = (): void => {
    const heap = getHeapStatistics();
    const ratio = heap.used_heap_size / heap.heap_size_limit;
    if (ratio < HEAP_WARN_RATIO) {
      snapshotWritten = false;
      return;
    }

    const usage = process.memoryUsage();
    console.warn(
      `[heap-monitor] heapUsed=${mb(heap.used_heap_size)} heapLimit=${mb(heap.heap_size_limit)} ` +
        `(${Math.round(ratio * 100)}%) rss=${mb(usage.rss)} external=${mb(usage.external)} ` +
        `ptySessions=${sessions.size} uptimeMin=${Math.round(process.uptime() / 60)}`,
    );

    if (ratio < HEAP_SNAPSHOT_RATIO || snapshotWritten) return;
    // writeHeapSnapshot is synchronous and stop-the-world (seconds at GB
    // scale) — acceptable exactly once, when the alternative is dying with
    // no evidence minutes later.
    try {
      const dir = heapDiagnosticsDir();
      mkdirSync(dir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const seq = String((heapSnapshotSeq += 1)).padStart(3, "0");
      const file = join(dir, `cave-heap-${stamp}-pid${process.pid}-${seq}.heapsnapshot`);
      writeHeapSnapshot(file);
      snapshotWritten = true;
      pruneHeapSnapshots(dir);
      console.warn(`[heap-monitor] wrote heap snapshot ${file}`);
    } catch (err) {
      // Diagnostics must never take the server down with it.
      snapshotWritten = true; // don't retry a failing write every tick
      console.warn(`[heap-monitor] failed to write heap snapshot`, err);
    }
  };

  // unref: telemetry must never keep the process alive on shutdown.
  setInterval(tick, HEAP_MONITOR_INTERVAL_MS).unref();
}

startHeapMonitor();
