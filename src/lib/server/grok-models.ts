import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import { BoundedProcessOutput } from "../process-execution.ts";
import { grokBin, grokLaunchCommandForBinary } from "@/lib/grok-bin";
import { harnessSpawnEnv } from "@/lib/harness-spawn-env";
import { parseGrokModels, type RuntimeModelOption } from "@/lib/grok-build";

const MODEL_LIST_TIMEOUT_MS = 2_500;
const MAX_MODEL_LIST_OUTPUT_BYTES = 64 * 1024;

/** Bounded, credential-scoped Grok Build model discovery for shared clients. */
export function listGrokModels(
  familiarId?: string | null,
  dependencies: {
    signal?: AbortSignal;
    spawnImpl?: typeof spawn;
    timeoutMs?: number;
    binary?: () => string;
    env?: (familiarId?: string | null) => NodeJS.ProcessEnv;
  } = {},
): Promise<RuntimeModelOption[]> {
  const signal = dependencies.signal;
  if (signal?.aborted) return Promise.resolve([]);
  const timeoutMs = dependencies.timeoutMs ?? MODEL_LIST_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647) return Promise.resolve([]);
  const now = performance.now.bind(performance);
  const expires = now() + timeoutMs;
  const expired = () => now() >= expires;
  return new Promise((resolve) => {
    if (signal?.aborted || expired()) { resolve([]); return; }
    const launch = grokLaunchCommandForBinary((dependencies.binary ?? grokBin)());
    if (signal?.aborted || expired()) { resolve([]); return; }
    const env = (dependencies.env ?? harnessSpawnEnv)(familiarId);
    if (signal?.aborted || expired()) { resolve([]); return; }
    let child: ChildProcessByStdio<null, Readable, Readable>;
    try {
      child = (dependencies.spawnImpl ?? spawn)(launch.command, [...launch.fixedArgs, "--no-auto-update", "models"], {
        env,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        shell: false,
      });
    } catch {
      resolve([]);
      return;
    }
    const stdout = new BoundedProcessOutput(MAX_MODEL_LIST_OUTPUT_BYTES, { redact: false });
    const stderr = new BoundedProcessOutput(MAX_MODEL_LIST_OUTPUT_BYTES, { redact: false });
    const stdoutDecoder = new TextDecoder("utf-8", { fatal: true });
    const stderrDecoder = new TextDecoder("utf-8", { fatal: true });
    let bytes = 0;
    let settled = false;
    let closed = false;
    const done = (models: RuntimeModelOption[], terminate = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onAbort);
      if (terminate && !closed) {
        try { child.kill("SIGTERM"); } catch { /* unavailable; settlement is not proven */ }
      }
      resolve(signal?.aborted || expired() ? [] : models);
    };
    const capture = (output: BoundedProcessOutput, decoder: TextDecoder, data: Buffer | string) => {
      if (settled) return;
      const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data);
      if (expired() || chunk.length > MAX_MODEL_LIST_OUTPUT_BYTES - bytes) {
        done([], true);
        return;
      }
      bytes += chunk.length;
      try { decoder.decode(chunk, { stream: true }); }
      catch { done([], true); return; }
      output.append(chunk);
    };
    const onAbort = () => done([], true);
    const timeout = setTimeout(() => done([], true), Math.min(timeoutMs, Math.max(1, Math.ceil(expires - now()))));
    const onError = () => done([], true);
    // Keep errors consumed during post-result drain as well as active discovery.
    child.on("error", onError);
    child.stdout.on("error", onError);
    child.stderr.on("error", onError);
    // A CLI can print a parseable partial catalog and still exit non-zero
    // (authentication, provider, or command errors). Treat that as failed
    // discovery; otherwise the shared resolver would label the partial output
    // as live entitlement.
    child.once("close", (code) => {
      closed = true;
      if (settled) return;
      if (code !== 0 || expired()) { done([]); return; }
      try { stdoutDecoder.decode(); stderrDecoder.decode(); }
      catch { done([]); return; }
      const out = stdout.text(), err = stderr.text();
      if (stdout.wasTruncated() || stderr.wasTruncated()
        || Buffer.byteLength(out) + Buffer.byteLength(err) > MAX_MODEL_LIST_OUTPUT_BYTES) { done([]); return; }
      const models = new Map<string, RuntimeModelOption>();
      for (const text of [out, err]) {
        for (const model of parseGrokModels(text).models) {
          if (!models.has(model.id)) models.set(model.id, model);
        }
      }
      done([...models.values()]);
    });
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted || expired()) onAbort();
    if (!settled) child.stdout.on("data", (data: Buffer | string) => capture(stdout, stdoutDecoder, data));
    if (!settled) child.stderr.on("data", (data: Buffer | string) => capture(stderr, stderrDecoder, data));
  });
}
