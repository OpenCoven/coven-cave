import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import {
  openCodeAvailabilityProbe,
  openCodeLaunch,
  openCodeSpawnEnv,
} from "@/lib/opencode-bin";
import { parseOpenCodeModels } from "@/lib/opencode-models";
import { evaluateRuntimeAvailability } from "@/lib/runtime-availability";
import type { RuntimeModelOption } from "@/lib/runtime-models";
import { terminateProcessTree } from "@/lib/process-execution";

const MODEL_LIST_TIMEOUT_MS = 8_000;
export const MAX_MODEL_LIST_OUTPUT_BYTES = 512 * 1024;

/** Keep an authenticated CLI inventory from turning a bounded API request
 * into an unbounded in-memory read. Return null when the next chunk exceeds
 * the response budget. */
export function appendBoundedModelOutput(current: string, chunk: string): string | null {
  const next = current + chunk;
  return Buffer.byteLength(next, "utf8") <= MAX_MODEL_LIST_OUTPUT_BYTES ? next : null;
}

/** Read only the authenticated local OpenCode model inventory; never refresh it. */
export function listOpenCodeModels(
  familiarId?: string | null,
  options: { signal?: AbortSignal } = {},
): Promise<RuntimeModelOption[]> {
  return new Promise((resolve) => {
    let output = "";
    let outputBytes = 0;
    let settled = false;
    const done = (models: RuntimeModelOption[]) => {
      if (settled) return;
      settled = true;
      resolve(models);
    };
    try {
      const expires = performance.now() + MODEL_LIST_TIMEOUT_MS;
      const expired = () => performance.now() >= expires;
      const signal = options.signal;
      if (signal?.aborted || expired()) { done([]); return; }
      const env = openCodeSpawnEnv(familiarId);
      const launch = openCodeLaunch(["models"], process.platform, env);
      if (evaluateRuntimeAvailability(openCodeAvailabilityProbe(launch, env)).state !== "ready") {
        done([]);
        return;
      }
      if (signal?.aborted || expired()) { done([]); return; }
      const child = spawn(launch.command, launch.args, {
        windowsHide: true,
        shell: false,
        detached: process.platform !== "win32",
        // Match the chat spawn's vault scope. A provider key can be granted to
        // one familiar only, and listing its authenticated OpenCode models must
        // not silently drop that key by using the unscoped probe environment.
        env,
        // Diagnostics are not returned; an ignored descriptor cannot fill an
        // unread pipe and stall the inventory process.
        stdio: ["ignore", "pipe", "ignore"],
      });
      const decoder = new StringDecoder("utf8");
      let stopping = false;
      const finish = (models: RuntimeModelOption[]) => {
        signal?.removeEventListener("abort", onAbort);
        done(signal?.aborted || expired() ? [] : models);
      };
      const stop = (models: RuntimeModelOption[] = []) => {
        if (stopping || settled) return;
        stopping = true;
        clearTimeout(timeout);
        // Fence close/error/abort while the existing helper reaps descendants.
        // A failed cleanup must never produce a successful live inventory.
        void terminateProcessTree(child).then(
          (complete) => finish(complete ? models : []),
          () => finish([]),
        );
      };
      const onAbort = () => stop();
      const timeout = setTimeout(() => stop(), Math.max(1, expires - performance.now()));
      signal?.addEventListener("abort", onAbort, { once: true });
      child.stdout.on("data", (chunk) => {
        if (stopping || settled) return;
        if (expired()) { stop(); return; }
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (bytes.length > MAX_MODEL_LIST_OUTPUT_BYTES - outputBytes) {
          stop();
          return;
        }
        outputBytes += bytes.length;
        const next = appendBoundedModelOutput(output, decoder.write(bytes));
        if (next === null) { stop(); return; }
        output = next;
      });
      child.on("close", (code) => {
        if (stopping || settled) return;
        if (expired()) { stop(); return; }
        const final = appendBoundedModelOutput(output, decoder.end());
        if (final === null) { stop(); return; }
        output = final;
        const models = code === 0 ? parseOpenCodeModels(output) : [];
        if (process.platform === "win32") {
          // taskkill /T cannot identify a tree after its root PID has exited.
          // Preserve normal completion; Windows descendant ownership on normal
          // exit remains unverified until a per-request native job is available.
          clearTimeout(timeout);
          finish(models);
        } else {
          stop(models);
        }
      });
      child.stdout.on("error", () => stop());
      child.on("error", () => stop());
      if (signal?.aborted || expired()) onAbort();
    } catch {
      done([]);
    }
  });
}
