import { execFile, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  MANAGED_NODE_VERSION,
  nodeArchiveFor,
  type PrerequisiteArchitecture,
  type PrerequisitePlatform,
} from "../onboarding-prerequisites.ts";
import { extractSafeTarGz, extractSafeZip } from "./managed-node-archive.ts";
import { probeOwnedDirectoryWrite } from "./owned-directory-write.ts";
import { scrubInheritedProcessModeEnv, scrubSidecarInternalEnv } from "../child-spawn-env.ts";

const execFileAsync = promisify(execFile);
const INSTALL_TIMEOUT_MS = 5 * 60_000;
const NODE_PROBE_TIMEOUT_MS = 1_500;
const NPM_PROBE_TIMEOUT_MS = 15_000;

const TRANSIENT_RENAME_ERRORS = new Set(["EACCES", "EBUSY", "EPERM"]);

/**
 * Rename with a short, bounded retry for Windows transient errors. Antivirus
 * or another process can briefly hold a handle on the freshly extracted runtime
 * directory, which Node surfaces as EPERM/EBUSY (or EACCES) on the first
 * rename. A failed rename leaves the source intact, so retrying the same move
 * is safe; persistent failures still propagate after the window. This mirrors
 * the transient-rename retry in `atomic-write.ts`.
 */
async function renameWithTransientRetry(
  move: (source: string, target: string) => Promise<void>,
  source: string,
  target: string,
): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await move(source, target);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      if (!TRANSIENT_RENAME_ERRORS.has(code) || attempt >= 6) throw error;
      const delayMs = Math.min(50, 2 ** (attempt + 1));
      await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

export type ManagedNodePaths = {
  platform: ManagedNodePlatform;
  root: string;
  stagingRoot: string;
  installDir: string;
  node: string;
  npmCli: string;
  npmPrefix: string;
  npmBin: string;
};

export type ManagedNodeInstallFailure =
  | "application_data_not_writable"
  | "filesystem_failed"
  | "download_failed"
  | "integrity_check_failed"
  | "archive_failed"
  | "install_timeout"
  | "verification_failed"
  | "unsupported_platform"
  | "unknown_failure";

export type ManagedToolchainWriteProbe = {
  exists: boolean | null;
  writeProbe: "passed" | "failed";
};

type ManagedNodePlatform = "win32" | "darwin" | "linux";

export type ManagedNodeProbe =
  | {
      status: "ready";
      version: string;
      paths: ManagedNodePaths;
    }
  | { status: "missing"; paths: ManagedNodePaths }
  | { status: "incompatible"; version: string; paths: ManagedNodePaths }
  | {
      status: "unusable";
      detail: string;
      paths: ManagedNodePaths;
      failure?: ManagedNodeInstallFailure;
      applicationData?: ManagedToolchainWriteProbe;
    };

type ManagedNodeReadyProbe = Extract<ManagedNodeProbe, { status: "ready" }>;

export type ManagedNodeInstallResult =
  | {
      ok: true;
      outcome: "already_ready" | "installed";
      probe: ManagedNodeReadyProbe;
    }
  | {
      ok: false;
      failure: ManagedNodeInstallFailure;
      detail: string;
      paths: ManagedNodePaths;
      applicationData?: ManagedToolchainWriteProbe;
    };

function cancelledManagedNodeInstall(paths: ManagedNodePaths): ManagedNodeInstallResult {
  return {
    ok: false,
    failure: "unknown_failure",
    detail: "Managed Node installation was cancelled.",
    paths,
  };
}

function throwIfManagedNodeInstallCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error("Managed Node installation was cancelled.");
}

type ManagedNodeInstallPhase =
  | "filesystem"
  | "download"
  | "integrity"
  | "archive"
  | "verification";

type ManagedNodeProbeExec = (
  file: string,
  args: readonly string[],
  options: { env: NodeJS.ProcessEnv; timeout: number; windowsHide: true; shell: false; maxBuffer: number; killSignal: "SIGKILL"; signal?: AbortSignal },
) => Promise<{ stdout: string; stderr: string }> & { child?: ChildProcess };

function isProbeTimeout(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const processError = error as { code?: unknown; killed?: unknown };
  return processError.killed === true || processError.code === "ETIMEDOUT";
}

async function runManagedNodeProbe(
  run: ManagedNodeProbeExec,
  label: "Node.js" | "npm",
  file: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  timeout: number,
  signal?: AbortSignal,
): Promise<{ stdout: string; stderr: string }> {
  const expires = performance.now() + timeout;
  let cancelChild: (() => void) | undefined;
  try {
    signal?.throwIfAborted();
    // execFile bounds each stream while collecting; also bound the combined
    // decoded result before a version can be accepted. No tree-retirement
    // guarantee follows from execFile's timeout or maxBuffer refusal.
    const pending = run(file, args, { env, timeout, windowsHide: true, shell: false, maxBuffer: 64 * 1024, killSignal: "SIGKILL", ...(signal ? { signal } : {}) });
    // execFile can forward abort to spawn without forwarding killSignal. Its
    // public promise.child lets this existing probe request hard root refusal.
    // Null exit fields and a successful kill still do not prove tree ownership.
    const child = pending.child;
    if (signal && child) {
      cancelChild = () => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        try { child.kill("SIGKILL"); } catch { /* cancellation remains refusal, not cleanup proof */ }
      };
      signal.addEventListener("abort", cancelChild, { once: true });
      if (signal.aborted) cancelChild();
    }
    const result = await pending;
    signal?.throwIfAborted();
    if (performance.now() >= expires) {
      throw Object.assign(new Error("Managed probe deadline elapsed"), { code: "ETIMEDOUT" });
    }
    if (Buffer.byteLength(result.stdout) + Buffer.byteLength(result.stderr) > 64 * 1024) {
      throw new Error(`Managed ${label} probe output exceeded its 65536-byte limit.`);
    }
    return result;
  } catch (error) {
    signal?.throwIfAborted();
    if (!isProbeTimeout(error)) throw error;
    throw new Error(
      `Managed ${label} probe timed out after ${timeout}ms. Retry setup; on Windows, antivirus scanning may delay the first launch.`,
    );
  } finally {
    if (cancelChild) signal?.removeEventListener("abort", cancelChild);
  }
}

function supportedPlatform(platform: NodeJS.Platform): platform is ManagedNodePlatform {
  return platform === "win32" || platform === "darwin" || platform === "linux";
}

function supportedArchitecture(architecture: string): architecture is PrerequisiteArchitecture {
  return architecture === "x64" || architecture === "arm64";
}

function pathApi(platform: PrerequisitePlatform): typeof path {
  return platform === "win32" ? path.win32 : path.posix;
}

export function managedNodeRoot(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home = homedir(),
): string {
  const paths = platform === "win32" ? path.win32 : path.posix;
  if (platform === "win32") {
    return paths.join(env.LOCALAPPDATA || paths.join(home, "AppData", "Local"), "OpenCoven", "CovenCave", "toolchains");
  }
  if (platform === "darwin") return paths.join(home, "Library", "Application Support", "OpenCoven", "CovenCave", "toolchains");
  return paths.join(env.XDG_DATA_HOME || paths.join(home, ".local", "share"), "opencoven", "coven-cave", "toolchains");
}

export function managedNodePaths(
  platform: NodeJS.Platform = process.platform,
  architecture: string = process.arch,
  env: NodeJS.ProcessEnv = process.env,
  home = homedir(),
): ManagedNodePaths | null {
  if (!supportedPlatform(platform) || !supportedArchitecture(architecture)) return null;
  const pathOps = pathApi(platform);
  const root = managedNodeRoot(platform, env, home);
  const installDir = pathOps.join(root, "node", `v${MANAGED_NODE_VERSION}`, `${platform}-${architecture}`);
  const npmPrefix = pathOps.join(root, "npm");
  // Node's official Windows zip has node.exe and node_modules at its root;
  // POSIX archives use bin/ and lib/. Keep this explicit instead of trying to
  // execute npm.cmd (which would reintroduce a batch shell dependency).
  const node = platform === "win32"
    ? pathOps.join(installDir, "node.exe")
    : pathOps.join(installDir, "bin", "node");
  const npmCli = platform === "win32"
    ? pathOps.join(installDir, "node_modules", "npm", "bin", "npm-cli.js")
    : pathOps.join(installDir, "lib", "node_modules", "npm", "bin", "npm-cli.js");
  return {
    platform,
    root,
    stagingRoot: pathOps.join(root, "staging"),
    installDir,
    node,
    npmCli,
    npmPrefix,
    npmBin: platform === "win32" ? npmPrefix : pathOps.join(npmPrefix, "bin"),
  };
}

export function managedNodeSpawnEnv(
  base: NodeJS.ProcessEnv,
  paths = managedNodePaths(),
): NodeJS.ProcessEnv | null {
  if (!paths) return null;
  const pathOps = pathApi(paths.platform);
  const nodeBin = pathOps.dirname(paths.node);
  const basePath =
    base.PATH ??
    (paths.platform === "win32"
      ? Object.entries(base).find(([key]) => key.toUpperCase() === "PATH")?.[1]
      : undefined);
  const parts = [paths.npmBin, nodeBin, basePath].filter(Boolean);
  const env = { ...base };
  if (paths.platform === "win32") {
    for (const key of Object.keys(env)) {
      if (key.toUpperCase() === "PATH") delete env[key];
    }
  }
  return {
    ...env,
    PATH: parts.join(paths.platform === "win32" ? ";" : ":"),
    NPM_CONFIG_PREFIX: paths.npmPrefix,
    npm_config_prefix: paths.npmPrefix,
  };
}

export function managedNpmLaunch(paths = managedNodePaths()): { command: string; args: string[] } | null {
  if (!paths || !existsSync(/* turbopackIgnore: true */ paths.node) || !existsSync(/* turbopackIgnore: true */ paths.npmCli)) return null;
  return { command: paths.node, args: [paths.npmCli] };
}

export async function probeManagedNodeToolchain(
  options: {
    platform?: NodeJS.Platform;
    architecture?: string;
    env?: NodeJS.ProcessEnv;
    home?: string;
    exec?: ManagedNodeProbeExec;
    signal?: AbortSignal;
  } = {},
): Promise<ManagedNodeProbe> {
  const signal = options.signal;
  const paths = managedNodePaths(options.platform, options.architecture, options.env, options.home);
  if (signal?.aborted) return { status: "unusable", detail: "Managed Node probe was cancelled.", paths: paths ?? unmanagedPaths() };
  if (!paths || !existsSync(/* turbopackIgnore: true */ paths.node) || !existsSync(/* turbopackIgnore: true */ paths.npmCli)) return { status: "missing", paths: paths ?? unmanagedPaths() };
  const baseEnv = options.env ?? process.env;
  if (paths.platform === "win32") {
    // The general builder collapses PATH aliases. Refuse conflicting raw
    // values before that normalization can hide ambiguous probe inputs.
    const pathValues = new Set(Object.keys(baseEnv)
      .filter((key) => key.toUpperCase() === "PATH")
      .map((key) => baseEnv[key]).filter((value) => typeof value === "string"));
    if (pathValues.size > 1) return { status: "unusable", detail: "Managed Node probe PATH is ambiguous.", paths };
  }
  const env = managedNodeSpawnEnv(baseEnv, paths);
  if (!env) return { status: "missing", paths };
  // Version checks need OS settings and explicit npm paths, not provider keys
  // or arbitrary launcher settings. Keep the general installer env unchanged.
  const probeEnv = nodeVersionProbeEnv(env, paths.platform);
  if (!probeEnv) return { status: "unusable", detail: "Managed Node probe system environment is ambiguous.", paths };
  const run = options.exec ?? execFileAsync;
  try {
    // npm uses the same managed prefix as the runtime probe. Run these
    // independently rather than concurrently: the first process can create
    // prefix-local state on a fresh toolchain, and a concurrent Node probe
    // must never be misclassified from an incomplete child result.
    let node = await runManagedNodeProbe(
      run,
      "Node.js",
      paths.node,
      ["--version"],
      probeEnv,
      NODE_PROBE_TIMEOUT_MS,
      signal,
    );
    const npm = await runManagedNodeProbe(
      run,
      "npm",
      paths.node,
      [paths.npmCli, "--version"],
      probeEnv,
      NPM_PROBE_TIMEOUT_MS,
      signal,
    );
    if (!npm.stdout.trim()) return { status: "unusable", detail: "npm did not report a version", paths };
    let version = node.stdout.trim().replace(/^v/, "");
    // A just-created managed prefix can occasionally yield an empty first
    // stdout read in a long-running desktop server. Retry the same explicit
    // binary once; success still requires the reviewed Node 24.18 line.
    if (!version) {
      node = await runManagedNodeProbe(
        run,
        "Node.js",
        paths.node,
        ["--version"],
        probeEnv,
        NODE_PROBE_TIMEOUT_MS,
        signal,
      );
      version = node.stdout.trim().replace(/^v/, "");
    }
    if (!version.startsWith(`${MANAGED_NODE_VERSION.split(".").slice(0, 2).join(".")}.`)) {
      return { status: "incompatible", version, paths };
    }
    return { status: "ready", version, paths };
  } catch (error) {
    return { status: "unusable", detail: error instanceof Error ? error.message : "Node/npm could not start", paths };
  }
}

function unmanagedPaths(): ManagedNodePaths {
  // An unsupported architecture is never installable. This inert shape lets
  // callers retain the same diagnostic contract without using a system path.
  const root = managedNodeRoot();
  return {
    platform: process.platform === "win32" ? "win32" : process.platform === "darwin" ? "darwin" : "linux",
    root,
    stagingRoot: path.join(/* turbopackIgnore: true */ root, "staging"),
    installDir: path.join(/* turbopackIgnore: true */ root, "unsupported"),
    node: path.join(/* turbopackIgnore: true */ root, "unsupported", "node"),
    npmCli: path.join(/* turbopackIgnore: true */ root, "unsupported", "npm-cli.js"),
    npmPrefix: path.join(/* turbopackIgnore: true */ root, "npm"),
    npmBin: path.join(/* turbopackIgnore: true */ root, "npm", "bin"),
  };
}

function isOfficialNodeArtifact(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.origin === "https://nodejs.org" && !parsed.username && !parsed.password && parsed.pathname.startsWith(`/dist/v${MANAGED_NODE_VERSION}/node-v${MANAGED_NODE_VERSION}-`);
  } catch {
    return false;
  }
}

async function responseBuffer(response: Response, maxBytes: number, signal?: AbortSignal, checkDeadline?: () => void): Promise<Buffer> {
  const length = Number(response.headers.get("content-length"));
  if (Number.isFinite(length) && length > maxBytes) {
    const error = new Error("Node archive exceeds the approved size limit");
    void response.body?.cancel(error).catch(() => undefined);
    throw error;
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Node archive response has no body");
  const chunks: Uint8Array[] = [];
  let total = 0;
  let cancelRequested = false;
  const requestCancellation = (reason: unknown) => {
    if (cancelRequested) return;
    cancelRequested = true;
    // Initiate refusal without awaiting transport settlement, as in the
    // existing bounded JSON reader. Releasing a lock is not teardown proof.
    void reader.cancel(reason).catch(() => undefined);
  };
  const onAbort = () => requestCancellation(signal?.reason);
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    if (signal?.aborted) onAbort();
    signal?.throwIfAborted();
    checkDeadline?.();
    while (true) {
      const { done, value } = await reader.read();
      // Cancellation closes a pending read; never accept that EOF as success.
      signal?.throwIfAborted();
      checkDeadline?.();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        const error = new Error("Node archive exceeds the approved size limit");
        requestCancellation(error);
        throw error;
      }
      chunks.push(value);
    }
  } catch (error) {
    requestCancellation(error);
    throw error;
  } finally {
    signal?.removeEventListener("abort", onAbort);
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), total);
}

async function onlyRuntimeDirectory(root: string): Promise<string> {
  const entries = await readdir(/* turbopackIgnore: true */ root, { withFileTypes: true });
  const directories = entries.filter((entry) => entry.isDirectory() && /^node-v\d+\.\d+\.\d+-/.test(entry.name));
  if (directories.length !== 1 || entries.some((entry) => !entry.isDirectory())) {
    throw new Error("managed Node archive did not contain one runtime directory");
  }
  return path.join(/* turbopackIgnore: true */ root, directories[0]!.name);
}

export function classifyManagedNodeInstallError(
  error: unknown,
): Exclude<
  ManagedNodeInstallFailure,
  "application_data_not_writable" | "verification_failed" | "unsupported_platform"
> {
  const errorCode =
    error && typeof error === "object" && "code" in error
      ? String((error as { code?: unknown }).code ?? "")
      : "";
  const message = error instanceof Error ? error.message : String(error);
  if (
    /^(EACCES|EPERM|EROFS|ENOSPC)$/i.test(errorCode) ||
    /(EACCES|EPERM|EROFS|ENOSPC|permission denied|read-only|mkdir|rename|writeFile)/i.test(message)
  ) {
    return "filesystem_failed";
  }
  if (/timed? out|timeout/i.test(message)) return "install_timeout";
  if (/digest|integrity|checksum/i.test(message)) {
    return "integrity_check_failed";
  }
  if (
    /archive|extract|runtime directory|entry type|link target|symbolic link/i.test(
      message,
    )
  ) {
    return "archive_failed";
  }
  if (
    /fetch|download|request|response|redirect|network|approved size limit/i.test(
      message,
    )
  ) {
    return "download_failed";
  }
  return "unknown_failure";
}

function failureForInstallPhase(
  phase: ManagedNodeInstallPhase,
  error: unknown,
): Exclude<ManagedNodeInstallFailure, "application_data_not_writable"> {
  if (classifyManagedNodeInstallError(error) === "filesystem_failed") {
    return "filesystem_failed";
  }
  if (phase === "download") return "download_failed";
  if (phase === "integrity") return "integrity_check_failed";
  if (phase === "archive") return "archive_failed";
  if (phase === "verification") return "verification_failed";
  const classified = classifyManagedNodeInstallError(error);
  return classified === "filesystem_failed" ? classified : "unknown_failure";
}

/**
 * Test the exact Cave-owned toolchain root with a disposable file. A directory
 * stat alone can succeed on a read-only mount, so it is not evidence that the
 * installer can write there.
 */
export async function probeManagedToolchainWriteAccess(
  paths: ManagedNodePaths,
): Promise<ManagedToolchainWriteProbe> {
  return probeOwnedDirectoryWrite(paths.root);
}

export async function installManagedNodeToolchain(options: {
  platform?: NodeJS.Platform;
  architecture?: string;
  env?: NodeJS.ProcessEnv;
  home?: string;
  fetch?: typeof fetch;
  signal?: AbortSignal;
  onProgress?: (line: string) => void;
  dependencies?: {
    probe?: typeof probeManagedNodeToolchain;
    digest?: (archive: Buffer) => string;
    downloadTimeoutMs?: number;
    writeProbe?: typeof probeOwnedDirectoryWrite;
    extractArchive?: (
      format: "zip" | "tar.gz",
      archive: Buffer,
      destination: string,
    ) => Promise<void>;
    remove?: typeof rm;
    rename?: typeof rename;
    runtimeDirectory?: typeof onlyRuntimeDirectory;
  };
} = {}): Promise<ManagedNodeInstallResult> {
  const signal = options.signal;
  const platform = options.platform ?? process.platform;
  const architecture = options.architecture ?? process.arch;
  const paths = managedNodePaths(platform, architecture, options.env, options.home);
  if (!paths || !supportedPlatform(platform) || !supportedArchitecture(architecture)) {
    return {
      ok: false,
      detail: "This platform or architecture has no approved managed Node archive.",
      paths: paths ?? unmanagedPaths(),
      failure: "unsupported_platform",
    };
  }
  const downloadTimeoutMs = options.dependencies?.downloadTimeoutMs ?? INSTALL_TIMEOUT_MS;
  if (!Number.isSafeInteger(downloadTimeoutMs) || downloadTimeoutMs < 1 || downloadTimeoutMs > 2 ** 31 - 1) {
    return { ok: false, failure: "install_timeout", detail: "Managed Node download timeout must be an integer from 1 to 2147483647ms.", paths };
  }
  if (signal?.aborted) return cancelledManagedNodeInstall(paths);
  const probe = options.dependencies?.probe ?? probeManagedNodeToolchain;
  const existing = await probe({ platform, architecture, env: options.env, home: options.home, signal });
  // Recheck after readiness even when an injected probe ignores cancellation.
  if (signal?.aborted) return cancelledManagedNodeInstall(paths);
  if (existing.status === "ready") {
    return { ok: true, outcome: "already_ready", probe: existing };
  }
  const artifact = nodeArchiveFor(platform, architecture);
  if (!artifact || !isOfficialNodeArtifact(artifact.url)) {
    return {
      ok: false,
      detail: "No approved Node artifact is available for this platform.",
      paths,
      failure: "unsupported_platform",
    };
  }
  const fetcher = options.fetch ?? fetch;
  const remove = options.dependencies?.remove ?? rm;
  const rawRename = options.dependencies?.rename ?? rename;
  const move = (source: string, target: string): Promise<void> =>
    renameWithTransientRetry(rawRename, source, target);
  const runtimeDirectory = options.dependencies?.runtimeDirectory ?? onlyRuntimeDirectory;
  const stage = path.join(/* turbopackIgnore: true */ paths.stagingRoot, `node-${randomUUID()}`);
  const installTemporary = `${paths.installDir}.tmp-${randomUUID()}`;
  let downloadTimedOut = false;
  let phase: ManagedNodeInstallPhase = "filesystem";
  let writeProbeTarget = paths.stagingRoot;
  try {
    throwIfManagedNodeInstallCancelled(signal);
    await mkdir(/* turbopackIgnore: true */ stage, { recursive: true });
    throwIfManagedNodeInstallCancelled(signal);
    writeProbeTarget = stage;
    options.onProgress?.(`Downloading Node.js ${MANAGED_NODE_VERSION} from nodejs.org…`);
    phase = "download";
    const controller = new AbortController();
    const downloadDeadline = performance.now() + downloadTimeoutMs;
    const checkDownloadDeadline = () => {
      if (performance.now() >= downloadDeadline) {
        downloadTimedOut = true;
        controller.abort(new Error("Node archive download timed out."));
      }
      controller.signal.throwIfAborted();
    };
    const cancelled = Symbol("cancelled Node archive header wait");
    let cancelWait!: () => void;
    const cancellation = new Promise<typeof cancelled>(resolve => { cancelWait = () => resolve(cancelled); });
    controller.signal.addEventListener("abort", cancelWait, { once: true });
    const timer = setTimeout(() => {
      downloadTimedOut = true;
      controller.abort(new Error("Node archive download timed out."));
    }, downloadTimeoutMs);
    const forwardAbort = () => controller.abort();
    if (signal?.aborted) controller.abort();
    else signal?.addEventListener("abort", forwardAbort, { once: true });
    let archive: Buffer;
    try {
      // Preserve Node fetch's existing twenty-redirect ceiling, but inspect
      // each destination before issuing its request rather than only the final URL.
      const maxRedirects = 20;
      let requestUrl = artifact.url;
      let response: Response;
      for (let redirects = 0; ; redirects++) {
        checkDownloadDeadline();
        const pending = fetcher(requestUrl, {
          signal: controller.signal,
          redirect: "manual",
        }).then(response => {
          // A fetch may ignore abort. Consume late settlement without waiting
          // for physical transport cleanup.
          try { checkDownloadDeadline(); } catch (error) {
            void response.body?.cancel().catch(() => {});
            throw error;
          }
          return response;
        });
        const received = await Promise.race([pending, cancellation]);
        if (received === cancelled) throw controller.signal.reason;
        response = received;
        try { checkDownloadDeadline(); } catch (error) {
          void response.body?.cancel().catch(() => {});
          throw error;
        }
        if (!isOfficialNodeArtifact(response.url)) {
          void response.body?.cancel().catch(() => {});
          throw new Error("Node archive response is outside the approved official source");
        }
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          void response.body?.cancel().catch(() => {});
          const location = response.headers.get("location");
          if (!location || redirects >= maxRedirects) throw new Error("Node archive redirect is missing a target or exceeds its limit");
          const next = new URL(location, requestUrl);
          if (!isOfficialNodeArtifact(next.href)) throw new Error("Node archive redirect target is outside the approved official source");
          requestUrl = next.href;
          continue;
        }
        if (!response.ok) {
          void response.body?.cancel().catch(() => {});
          throw new Error("Node archive response was not successful");
        }
        break;
      }
      archive = await responseBuffer(
        response,
        artifact.maxBytes,
        controller.signal,
        checkDownloadDeadline,
      );
      checkDownloadDeadline();
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener("abort", cancelWait);
      signal?.removeEventListener("abort", forwardAbort);
    }
    throwIfManagedNodeInstallCancelled(signal);
    phase = "integrity";
    const digest = options.dependencies?.digest
      ? options.dependencies.digest(archive)
      : createHash("sha256").update(archive).digest("hex");
    if (digest !== artifact.sha256) throw new Error("Node archive digest does not match the reviewed manifest");
    phase = "filesystem";
    writeProbeTarget = stage;
    throwIfManagedNodeInstallCancelled(signal);
    await writeFile(path.join(/* turbopackIgnore: true */ stage, artifact.format === "zip" ? "node.zip" : "node.tar.gz"), archive, { mode: 0o600 });
    throwIfManagedNodeInstallCancelled(signal);
    const extracted = path.join(/* turbopackIgnore: true */ stage, "extracted");
    await mkdir(/* turbopackIgnore: true */ extracted, { recursive: true });
    throwIfManagedNodeInstallCancelled(signal);
    writeProbeTarget = extracted;
    options.onProgress?.("Verifying and extracting the Node.js archive…");
    phase = "archive";
    if (options.dependencies?.extractArchive) {
      await options.dependencies.extractArchive(
        artifact.format,
        archive,
        extracted,
      );
    } else if (artifact.format === "zip") {
      await extractSafeZip(archive, extracted);
    } else {
      await extractSafeTarGz(archive, extracted);
    }
    throwIfManagedNodeInstallCancelled(signal);
    const runtime = await runtimeDirectory(extracted);
    phase = "filesystem";
    writeProbeTarget = path.dirname(paths.installDir);
    throwIfManagedNodeInstallCancelled(signal);
    await mkdir(/* turbopackIgnore: true */ path.dirname(paths.installDir), { recursive: true });
    throwIfManagedNodeInstallCancelled(signal);
    await remove(/* turbopackIgnore: true */ installTemporary, { recursive: true, force: true });
    throwIfManagedNodeInstallCancelled(signal);
    await move(/* turbopackIgnore: true */ runtime, installTemporary);
    throwIfManagedNodeInstallCancelled(signal);
    await remove(/* turbopackIgnore: true */ paths.installDir, { recursive: true, force: true });
    // Once the previous runtime starts being removed, complete the staged
    // replacement before observing cancellation again. Stopping here would
    // leave an aborted setup with neither the old nor the new runtime.
    await move(/* turbopackIgnore: true */ installTemporary, paths.installDir);
    throwIfManagedNodeInstallCancelled(signal);
    writeProbeTarget = paths.npmPrefix;
    await mkdir(/* turbopackIgnore: true */ paths.npmPrefix, { recursive: true });
    options.onProgress?.("Node.js and npm are ready in Cave’s user-scoped toolchain.");
    phase = "verification";
    const installed = await probe({
      platform,
      architecture,
      env: options.env,
      home: options.home,
      signal,
    });
    throwIfManagedNodeInstallCancelled(signal);
    return installed.status === "ready"
      ? { ok: true, outcome: "installed", probe: installed }
      : {
          ok: false,
          detail:
            installed.status === "incompatible"
              ? `Managed Node ${installed.version} did not match the reviewed version.`
              : installed.status === "missing"
                ? "Managed Node.js and npm were missing after installation."
                : installed.detail,
          paths: installed.paths,
          failure: "verification_failed",
        };
  } catch (error) {
    const failure = downloadTimedOut
      ? "install_timeout"
      : signal?.aborted
        ? "unknown_failure"
      : failureForInstallPhase(phase, error);
    const access = failure === "filesystem_failed"
      ? await (options.dependencies?.writeProbe ?? probeOwnedDirectoryWrite)(
          writeProbeTarget,
        )
      : undefined;
    return {
      ok: false,
      detail:
        error instanceof Error
          ? error.message
          : "Managed Node installation failed",
      paths,
      ...(access ? { applicationData: access } : {}),
      failure:
        failure === "filesystem_failed" && access?.writeProbe === "failed"
          ? "application_data_not_writable"
          : failure,
    };
  } finally {
    await rm(/* turbopackIgnore: true */ stage, { recursive: true, force: true }).catch(() => undefined);
    await rm(/* turbopackIgnore: true */ installTemporary, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function managedToolchainWritable(paths: ManagedNodePaths): Promise<boolean> {
  return (await probeManagedToolchainWriteAccess(paths)).writeProbe === "passed";
}

/** Pure metadata policy shared by managed and version-manager Node/npm probes. */
export function nodeVersionProbeEnv(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): NodeJS.ProcessEnv | null {
  const allowedKeys = [
    "PATH", "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "USER", "USERNAME", "LOGNAME",
    "SystemRoot", "WINDIR", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "TMPDIR",
    "LANG", "LANGUAGE", "LC_ALL", "LC_CTYPE", "TZ", "__CF_USER_TEXT_ENCODING",
    "NPM_CONFIG_PREFIX", "NPM_CONFIG_USERCONFIG", "NPM_CONFIG_GLOBALCONFIG", "NPM_CONFIG_CACHE",
    "NPM_CONFIG_OFFLINE", "NPM_CONFIG_UPDATE_NOTIFIER", "NPM_CONFIG_AUDIT", "NPM_CONFIG_FUND",
    ...(platform === "win32" ? [] : ["npm_config_prefix"]),
  ];
  const windows = platform === "win32";
  const canonical = new Map(allowedKeys.map((key) => [windows ? key.toUpperCase() : key, key]));
  const probeEnv = Object.create(null) as NodeJS.ProcessEnv;
  for (const key of Object.keys(env)) {
    const name = canonical.get(windows ? key.toUpperCase() : key);
    const value = env[key];
    if (!name || typeof value !== "string") continue;
    if (Object.hasOwn(probeEnv, name) && probeEnv[name] !== value) {
      return null;
    }
    probeEnv[name] = value;
  }
  scrubInheritedProcessModeEnv(probeEnv, platform);
  scrubSidecarInternalEnv(probeEnv, platform);
  return probeEnv;
}
