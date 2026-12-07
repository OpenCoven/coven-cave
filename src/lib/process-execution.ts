import { spawn, type ChildProcess } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import path from "node:path";
import { stripAnsi } from "./ansi.ts";
import { redactSecretText } from "./secret-redaction.ts";

const DEFAULT_TERMINATION_GRACE_MS = 1_000;
const MAX_TERMINATION_GRACE_MS = 30_000;
const TRUNCATION_MARKER = "[earlier output truncated]\n";
const TRUNCATION_MARKER_BYTES = Buffer.byteLength(TRUNCATION_MARKER);
const REDACTION_CONTEXT_BYTES = 4 * 1024;

function utf8Tail(value: string, maxBytes: number): string {
  let start = value.length;
  let retainedBytes = 0;

  while (start > 0) {
    let nextStart = start - 1;
    const codeUnit = value.charCodeAt(nextStart);
    if (codeUnit >= 0xdc00 && codeUnit <= 0xdfff && nextStart > 0) {
      const previous = value.charCodeAt(nextStart - 1);
      if (previous >= 0xd800 && previous <= 0xdbff) nextStart -= 1;
    }
    const characterBytes = Buffer.byteLength(value.slice(nextStart, start));
    if (retainedBytes + characterBytes > maxBytes) break;
    retainedBytes += characterBytes;
    start = nextStart;
  }

  return value.slice(start);
}

export class BoundedProcessOutput {
  private rawValue = "";
  private truncated = false;
  private readonly maxBytes: number;
  private readonly redact: boolean;
  private readonly decoder = new StringDecoder("utf8");
  private finished = false;

  constructor(maxBytes: number, options: { redact?: boolean } = {}) {
    if (!Number.isSafeInteger(maxBytes) || maxBytes <= TRUNCATION_MARKER_BYTES) {
      throw new Error("process output budget must exceed the truncation marker");
    }
    this.maxBytes = maxBytes;
    this.redact = options.redact !== false;
  }

  append(chunk: string | Buffer): void {
    if (this.finished) return;
    const decoded = this.decoder.write(
      typeof chunk === "string" ? Buffer.from(chunk) : chunk,
    );
    const nextValue = this.rawValue + decoded;
    const rawBudget = this.maxBytes + REDACTION_CONTEXT_BYTES;
    if (Buffer.byteLength(nextValue) <= rawBudget) {
      this.rawValue = nextValue;
      return;
    }
    this.truncated = true;
    this.rawValue = utf8Tail(nextValue, rawBudget);
  }

  text(): string {
    if (!this.finished) {
      this.rawValue += this.decoder.end();
      this.finished = true;
    }
    const sanitized = this.redact
      ? redactSecretText(stripAnsi(this.rawValue))
      : stripAnsi(this.rawValue);
    if (!this.truncated && Buffer.byteLength(sanitized) <= this.maxBytes) {
      return sanitized;
    }
    this.truncated = true;
    return TRUNCATION_MARKER
      + utf8Tail(sanitized, this.maxBytes - TRUNCATION_MARKER_BYTES);
  }

  wasTruncated(): boolean {
    return this.truncated;
  }
}

export function sanitizeProcessOutput(chunk: string | Buffer): string {
  return redactSecretText(stripAnsi(chunk.toString()));
}

export function safeProcessErrorMessage(
  error: unknown,
  label: string,
): string {
  const code =
    error && typeof error === "object" && "code" in error
      ? String(error.code)
      : "";
  if (code === "ENOENT") return `${label} executable was not found`;
  if (code === "EACCES" || code === "EPERM") {
    return `${label} executable is not permitted`;
  }
  return `${label} could not be started`;
}

function isMissingProcess(error: unknown): boolean {
  return Boolean(
    error
    && typeof error === "object"
    && "code" in error
    && error.code === "ESRCH",
  );
}

function waitForChildExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.off("close", onClose);
      resolve(value);
    };
    const onClose = () => finish(true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    child.once("close", onClose);
  });
}

function processGroupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return !isMissingProcess(error);
  }
}

async function waitForProcessGroupExit(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = performance.now() + timeoutMs;
  for (;;) {
    const remainingMs = deadline - performance.now();
    if (remainingMs <= 0) return !processGroupAlive(pid);
    if (!processGroupAlive(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, Math.min(20, remainingMs)));
  }
}

/** Fixed POSIX system-tool search and locale; no application credentials or hooks. */
export function systemDiagnosticEnvironment(): NodeJS.ProcessEnv {
  const env = Object.create(null) as NodeJS.ProcessEnv;
  env.PATH = "/usr/bin:/bin:/usr/sbin:/sbin";
  env.LANG = "C";
  env.LC_ALL = "C";
  return env;
}

export function windowsSystemRootEnvironment(source: NodeJS.ProcessEnv) {
  const roots: string[] = [];
  for (const key of Object.keys(source ?? {})) {
    if (key.toUpperCase() !== "SYSTEMROOT") continue;
    const value = source[key];
    if (typeof value !== "string" || !/^[A-Za-z]:[\\/]/.test(value) || /[\u0000-\u001f\u007f]/.test(value) || /[<>:"|?*]/.test(value.slice(2))) return null;
    if (value.split(/[\\/]/).slice(1).some((part) => part === "." || part === ".." || /[. ]$/.test(part))) return null;
    roots.push(path.win32.normalize(value));
  }
  if (!roots.length || new Set(roots.map((root) => root.toLowerCase())).size !== 1) return null;
  const root = roots[0];
  // Use an explicit OS-directory candidate rather than PATH/CWD search. The
  // native provenance of SystemRoot remains a separate Windows proof obligation.
  // Next's type augmentation requires NODE_ENV, but native utilities must not
  // inherit the server's mode. Node accepts this plain OS-variable dictionary.
  const env = Object.create(null) as NodeJS.ProcessEnv;
  env.SystemRoot = root;
  env.WINDIR = root;
  return { root, env };
}

function windowsTreeKillLaunch(source: NodeJS.ProcessEnv) {
  const system = windowsSystemRootEnvironment(source);
  if (!system) return null;
  return { command: path.win32.join(system.root, "System32", "taskkill.exe"), env: system.env };
}

async function terminateWindowsTree(
  child: ChildProcess,
  timeoutMs: number,
): Promise<boolean> {
  if (child.pid === undefined) {
    try {
      child.kill("SIGTERM");
    } catch {
      return child.exitCode !== null || child.signalCode !== null;
    }
    return waitForChildExit(child, timeoutMs);
  }
  // A closed root cannot identify its old descendants through taskkill /T and
  // its numeric PID could have been reused. Do not invoke a killer for it.
  if (!Number.isSafeInteger(child.pid) || child.pid <= 0 || child.pid > 0xffffffff || child.exitCode !== null || child.signalCode !== null) return false;
  const launch = windowsTreeKillLaunch(process.env);
  if (!launch) return false;
  let killer: ChildProcess;
  try {
    killer = spawn(launch.command, ["/PID", String(child.pid), "/T", "/F"], {
      env: launch.env, shell: false, stdio: "ignore", windowsHide: true,
    });
  } catch {
    return false;
  }
  return new Promise((resolve) => {
    let state: "running" | "reaping" | "root-wait" | "done" = "running";
    let timer: ReturnType<typeof setTimeout>;
    const finish = (value: boolean) => {
      if (state === "done") return;
      state = "done";
      clearTimeout(timer);
      resolve(value);
    };
    const stopHelper = () => {
      if (state !== "running") return;
      state = "reaping";
      clearTimeout(timer);
      // Subscribe before kill: even an immediate close must remain a failure
      // after timeout/error, and cleanup must await the owned helper's lifetime.
      const reaped = waitForChildExit(killer, timeoutMs);
      try { killer.kill("SIGKILL"); } catch { /* bounded wait reports failure */ }
      void reaped.then(() => finish(false), () => finish(false));
    };
    timer = setTimeout(stopHelper, timeoutMs);
    killer.on("error", () => {
      if (state !== "running") return;
      if (killer.pid === undefined || killer.exitCode !== null || killer.signalCode !== null) finish(false);
      else stopHelper();
    });
    killer.once("close", (code) => {
      if (state !== "running") return;
      clearTimeout(timer);
      if (code !== 0) { finish(false); return; }
      state = "root-wait";
      void waitForChildExit(child, timeoutMs).then(finish, () => finish(false));
    });
  });
}

/**
 * Attempt cleanup of a direct spawn; true is not a native ownership proof.
 * Known-exited POSIX roots return false without signalling their old group.
 * Callers must launch POSIX
 * children with `detached: true` so the child owns the process group.
 */
export async function terminateProcessTree(
  child: ChildProcess,
  options: {
    platform?: NodeJS.Platform;
    /** Finite per-phase grace, from 1 through 30,000 milliseconds. */
    graceMs?: number;
  } = {},
): Promise<boolean> {
  const platform = options.platform ?? process.platform;
  const graceMs = options.graceMs ?? DEFAULT_TERMINATION_GRACE_MS;
  if (!Number.isSafeInteger(graceMs) || graceMs < 1 || graceMs > MAX_TERMINATION_GRACE_MS) return false;
  if (platform === "win32") {
    return terminateWindowsTree(child, graceMs);
  }
  const pid = child.pid;
  if (pid === undefined) {
    try {
      child.kill("SIGTERM");
    } catch (error) {
      return isMissingProcess(error);
    }
    if (await waitForChildExit(child, graceMs)) return true;
    try {
      child.kill("SIGKILL");
    } catch (error) {
      return isMissingProcess(error);
    }
    return waitForChildExit(child, graceMs);
  }
  // Negation must select a specific POSIX group: zero means the caller's
  // group and -1 means every permitted process, not a child-owned group.
  if (!Number.isSafeInteger(pid) || pid <= 1 || pid > 0x7fffffff) return false;
  // A reaped root no longer reserves its numeric process-group identity.
  // Refusal is incomplete cleanup, never proof that descendants exited.
  if (child.exitCode !== null || child.signalCode !== null) return false;
  try {
    process.kill(-pid, "SIGTERM");
  } catch (error) {
    if (isMissingProcess(error)) return true;
    return false;
  }
  await waitForChildExit(child, graceMs);
  // The grace wait may have observed root exit while descendants survived.
  // Do not escalate into a potentially recycled group; native lifetime
  // ownership is still required to finish that descendant contract.
  if (child.exitCode !== null || child.signalCode !== null) return false;
  if (!processGroupAlive(pid)) return true;
  try {
    process.kill(-pid, "SIGKILL");
  } catch (error) {
    if (!isMissingProcess(error)) return false;
  }
  return waitForProcessGroupExit(pid, graceMs);
}
