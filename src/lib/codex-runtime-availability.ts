import { spawn } from "node:child_process";
import { BoundedProcessOutput, terminateProcessTree } from "./process-execution.ts";
import {
  covenWrapperSpawnEnv,
  type CovenLaunchCommand,
} from "./coven-bin.ts";
import {
  evaluateRuntimeAvailability,
  missingRunnerMessage,
  type RuntimeAvailability,
  type RuntimeAvailabilityProbe,
} from "./runtime-availability.ts";

type CodexUnavailable = Extract<RuntimeAvailability, { state: Exclude<RuntimeAvailability["state"], "ready"> }> & {
  component: "coven" | "adapter";
};

export type CovenAdapterListResult = {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
  outputExceeded?: boolean;
  cancelled?: boolean;
  launchErrorCode?: string;
};

export type CovenAdapterListProbe = (
  launch: CovenLaunchCommand,
  env: NodeJS.ProcessEnv,
  options?: { signal?: AbortSignal },
) => Promise<CovenAdapterListResult>;

type CovenAdapterRow = {
  id?: unknown;
  available?: unknown;
};

const CODEX_MISSING_MESSAGE =
  "Codex CLI is unavailable to Coven. Install it with `npm install -g @openai/codex`, make sure `codex` is on PATH, then try again.";
const CODEX_ADAPTER_MESSAGE =
  "Codex adapter is unavailable or misconfigured in Coven. Update Coven and Codex, then run `coven adapter list --json` to diagnose it before retrying.";
const CODEX_PROBE_MESSAGE =
  "Coven CLI could not verify the Codex adapter before starting this turn, so it was not run. Check Coven and Codex diagnostics, then try again.";

function unavailable(
  state: CodexUnavailable["state"],
  component: CodexUnavailable["component"],
  message: string,
): CodexUnavailable {
  const code = {
    missing: "runtime_missing",
    unlaunchable: "runtime_unlaunchable",
    probe_failed: "runtime_probe_failed",
    unsupported_runtime: "runtime_unsupported",
  }[state] as CodexUnavailable["code"];
  return { state, runner: "codex", code, message, component };
}

function covenUnavailable(availability: Exclude<RuntimeAvailability, { state: "ready" }>): CodexUnavailable {
  return {
    ...availability,
    runner: "codex",
    component: "coven",
  };
}

/**
 * Classify only Coven's adapter-level, non-provider failures. This runs after
 * the Coven process has started; auth/provider text is deliberately not
 * matched and remains the child process's real runtime output.
 */
export function classifyCodexAdapterFailure(text: string): "missing" | "unlaunchable" | null {
  if (!text) return null;
  if (
    /(?:(?:harness|adapter)\s+)?[`'"]?codex[`'"]?\s+(?:is\s+not|isn't|not)\s+(?:available|installed|found)/i.test(text) ||
    /codex\s+(?:harness|adapter)\s+(?:is\s+not|isn't|not)\s+(?:available|installed|found)/i.test(text) ||
    /(?:(?:harness|adapter)\s+)?[`'"]?codex[`'"]?\s+(?:is\s+)?unavailable/i.test(text) ||
    /codex\s+(?:harness|adapter)\s+(?:is\s+)?unavailable/i.test(text) ||
    /(?:spawn\s+codex\s+ENOENT|codex:\s*command not found|command not found[:\s]+[`'"]?codex)/i.test(text)
  ) {
    return "missing";
  }
  if (
    /(?:unsupported|unknown|unrecognized)\s+(?:harness|adapter)(?:\s*[:=]\s*|\s+)[`'"]?codex/i.test(text) ||
    /(?:unsupported|unknown|unrecognized)\s+(?:subcommand|command)\s+[`'"]?adapter/i.test(text) ||
    /(?:(?:harness|adapter)\s+)?[`'"]?codex[`'"]?\s+(?:is\s+not|isn't|not)\s+configured/i.test(text) ||
    /codex\s+(?:harness|adapter)\s+(?:is\s+not|isn't|not)\s+configured/i.test(text) ||
    /(?:harness|adapter)\s+[`'"]?codex[`'"]?\s+(?:is\s+)?(?:unsupported|not\s+supported)/i.test(text) ||
    /codex\s+(?:harness|adapter)\s+(?:is\s+)?(?:unsupported|not\s+supported)/i.test(text)
  ) {
    return "unlaunchable";
  }
  return null;
}

/** Map an error emitted by a started Coven process onto the same Codex
 * remediation used by preflight. Returns null for provider/auth failures. */
export function codexAdapterFailureAvailability(text: string): CodexUnavailable | null {
  const classified = classifyCodexAdapterFailure(text);
  if (classified === "missing") return unavailable("missing", "adapter", CODEX_MISSING_MESSAGE);
  if (classified === "unlaunchable") return unavailable("unlaunchable", "adapter", CODEX_ADAPTER_MESSAGE);
  return null;
}

/**
 * Bounded, non-interactive inspection of the Codex adapter through the exact
 * Coven launch plan that native chat will use. No prompt is passed and no
 * provider/model request is made.
 */
export const runCovenAdapterList: CovenAdapterListProbe = (launch, env, options = {}) => {
  const signal = options.signal;
  if (signal?.aborted) return Promise.resolve({ exitCode: null, stdout: "", stderr: "", cancelled: true });
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(launch.command, [...launch.fixedArgs, "adapter", "list", "--json"], {
        env: covenWrapperSpawnEnv(env),
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        shell: false,
        detached: process.platform !== "win32",
      });
    } catch (err) {
      resolve({ exitCode: null, stdout: "", stderr: "", launchErrorCode: (err as NodeJS.ErrnoException).code });
      return;
    }

    const started = performance.now();
    const maxBytes = 64 * 1024;
    // Structured stdout must retain exact Unicode paths; stderr is diagnostic.
    const stdout = new BoundedProcessOutput(maxBytes, { redact: false });
    const stderr = new BoundedProcessOutput(maxBytes);
    let receivedBytes = 0;
    let settled = false;
    let timedOut = false;
    let outputExceeded = false;
    let cancelled = false;
    const finish = (exitCode: number | null, launchErrorCode?: string) => {
      if (settled) return;
      if (!timedOut && !outputExceeded && !cancelled) {
        if (signal?.aborted) { stop("cancel"); return; }
        if (performance.now() - started >= 2500) { stop("timeout"); return; }
      }
      settled = true;
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onAbort);
      resolve({ exitCode, stdout: stdout.text(), stderr: stderr.text(), timedOut, outputExceeded, cancelled, ...(launchErrorCode ? { launchErrorCode } : {}) });
    };
    const stop = (reason: "timeout" | "output" | "cancel") => {
      if (settled || timedOut || outputExceeded || cancelled) return;
      timedOut = reason === "timeout";
      outputExceeded = reason === "output";
      cancelled = reason === "cancel";
      void terminateProcessTree(child).then(
        () => finish(null),
        () => finish(null),
      );
    };
    const timeout = setTimeout(() => stop("timeout"), 2500);
    const onAbort = () => stop("cancel");
    const append = (target: BoundedProcessOutput, data: Buffer | string) => {
      if (settled || timedOut || outputExceeded || cancelled) return;
      receivedBytes += Buffer.byteLength(data);
      if (receivedBytes > maxBytes) { stop("output"); return; }
      target.append(data);
    };
    child.stdout.on("data", (data: Buffer) => append(stdout, data));
    child.stderr.on("data", (data: Buffer) => append(stderr, data));
    child.on("error", (err: NodeJS.ErrnoException) => {
      if (!timedOut && !outputExceeded && !cancelled) finish(null, err.code);
    });
    child.on("close", (exitCode) => {
      if (!timedOut && !outputExceeded && !cancelled) finish(exitCode);
    });
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
};

export type CodexRuntimeAvailabilityProbe = {
  launch: CovenLaunchCommand;
  env: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  /** The same static filesystem check that guards every direct runner. */
  covenProbe?: Omit<RuntimeAvailabilityProbe, "runner" | "command" | "env" | "unresolvedWindowsShim">;
  adapterList?: CovenAdapterListProbe;
};

/**
 * Resolve Codex's two-layer native-chat launch contract:
 *
 * 1. Cave can safely run the resolved Coven CLI command.
 * 2. Coven, in the scoped environment the familiar will receive, reports
 *    that its Codex adapter is available.
 */
export async function probeCodexRuntimeAvailability(
  probe: CodexRuntimeAvailabilityProbe,
): Promise<RuntimeAvailability> {
  if (probe.signal?.aborted) return unavailable("probe_failed", "adapter", CODEX_PROBE_MESSAGE);
  const coven = evaluateRuntimeAvailability({
    runner: "coven",
    command: probe.launch.command,
    env: probe.env,
    unresolvedWindowsShim: probe.launch.unresolvedWindowsShim === true,
    ...probe.covenProbe,
  });
  if (probe.signal?.aborted) return unavailable("probe_failed", "adapter", CODEX_PROBE_MESSAGE);
  if (coven.state !== "ready") return covenUnavailable(coven);

  const result = await (probe.adapterList ?? runCovenAdapterList)(probe.launch, probe.env, { signal: probe.signal });
  if (probe.signal?.aborted || result.cancelled || result.timedOut || result.outputExceeded) return unavailable("probe_failed", "adapter", CODEX_PROBE_MESSAGE);
  if (result.launchErrorCode) {
    if (result.launchErrorCode === "ENOENT") {
      return unavailable("missing", "coven", missingRunnerMessage("coven"));
    }
    return unavailable("probe_failed", "coven", CODEX_PROBE_MESSAGE);
  }

  const output = `${result.stdout}\n${result.stderr}`;
  if (result.exitCode !== 0) {
    const adapterFailure = codexAdapterFailureAvailability(output);
    if (adapterFailure) return adapterFailure;
    return unavailable("probe_failed", "adapter", CODEX_PROBE_MESSAGE);
  }

  try {
    const rows = JSON.parse(result.stdout) as unknown;
    const codex = Array.isArray(rows)
      ? rows.find((row): row is CovenAdapterRow => !!row && typeof row === "object" && (row as CovenAdapterRow).id === "codex")
      : null;
    if (!codex) return unavailable("unlaunchable", "adapter", CODEX_ADAPTER_MESSAGE);
    if (codex.available === true) {
      return { state: "ready", runner: "codex", resolvedPath: coven.resolvedPath };
    }
    // Only the documented boolean `false` proves the adapter executable is
    // absent. A partial/newer response is an uncertain probe result, not a
    // basis for telling the user that Codex is missing.
    if (codex.available === false) return unavailable("missing", "adapter", CODEX_MISSING_MESSAGE);
    return unavailable("probe_failed", "adapter", CODEX_PROBE_MESSAGE);
  } catch {
    return unavailable("probe_failed", "adapter", CODEX_PROBE_MESSAGE);
  }
}
