import { spawn, type ChildProcessByStdio } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import type { Readable, Writable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { warmHarnessWorkersEnabled } from "./harness-worker-pool.ts";
import {
  getSharedWarmWorkerGovernor,
  type GovernedWarmWorker,
  type WarmWorkerGovernor,
} from "./warm-worker-governor.ts";

/**
 * Bounded pool of persistent warm `codex app-server --stdio` workers.
 *
 * Eliminates per-turn `codex exec` cold process startup (~300 ms) and MCP
 * server reconnection (~1.5–2 s) on follow-up turns of the same conversation,
 * and upgrades direct Codex replies from end-of-turn batch text to live
 * token-by-token `item/agentMessage/delta` streaming.
 *
 * Fail-closed invariants:
 * - Strictly isolated per conversation via an immutable SHA-256 `policyKey`
 *   covering harness, familiarId, cwd, command, fixedArgs, configArgs,
 *   permissionMode, grantDirs, runtimeAccessFingerprint, and launchEnv.
 * - Any policy, grant, model-provider config, or env drift immediately evicts
 *   the stale worker before starting a fresh one.
 * - `approvalPolicy: "never"` is enforced on every thread and turn, and any
 *   unexpected server-initiated approval request is declined immediately so a
 *   headless turn can never deadlock.
 * - If startup/RPC fails before emitting any output, callers fall back
 *   transparently to the existing `codex exec --json` path.
 */

export const DEFAULT_MAX_WARM_CODEX_WORKERS = 4;
export const DEFAULT_WARM_CODEX_IDLE_TTL_MS = 5 * 60_000;
const RPC_TIMEOUT_MS = 15_000;
const KILL_GRACE_MS = 1_500;
const SHUTDOWN_DRAIN_BUDGET_MS = 1_200;

export type CodexAppServerPolicyInput = {
  harness: string;
  familiarId: string;
  cwd: string;
  command: string;
  fixedArgs: readonly string[];
  configArgs: readonly string[];
  permissionMode: "read" | "full";
  grantDirs: readonly string[];
  runtimeAccessFingerprint: string;
  env: Record<string, string | undefined>;
};

export type CodexAppServerTurnParams = {
  prompt: string;
  resumeThreadId: string | null;
  cwd: string;
  model: string | null;
  effort: string | null;
  /** Codex keeps a tier for the thread's later turns, so pass one on every turn
   * of a model that lists any (#7104). */
  serviceTier?: string | null;
  readOnly: boolean;
  grantDirs: readonly string[];
};

export type CodexAppServerTurnCallbacks = {
  onSession: (threadId: string) => void;
  onTextDelta: (text: string) => void;
  onReasoning: (event: { id: string; phase: "running" | "complete"; text: string }) => void;
  onToolStart: (event: { id: string; name: string; input: unknown }) => void;
  onToolEnd: (event: { id: string; name: string; input: unknown; output?: string; isError: boolean; outcome?: "rejected" }) => void;
  onUsage: (usage: { input_tokens?: number; cache_read_input_tokens?: number; output_tokens?: number }) => void;
  onFailure: (message: string) => void;
  onStderr: (chunk: Buffer) => void;
};

export type CodexAppServerTurnOutcome = {
  completed: boolean;
  status: "completed" | "interrupted" | "failed" | "aborted";
  threadId: string | null;
  durationMs?: number;
  receivedAnyOutput: boolean;
  errorMessage?: string;
  exitCode: number | null;
  launchError?: NodeJS.ErrnoException;
};

export type CodexAppServerPoolStats = {
  total: number;
  idle: number;
  busy: number;
  hits: number;
  misses: number;
  evictions: number;
};

type WorkerChild = ChildProcessByStdio<Writable, Readable, Readable>;

type PendingRpc = {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

type ActiveTurn = {
  threadId: string;
  turnId: string | null;
  callbacks: CodexAppServerTurnCallbacks;
  receivedAnyOutput: boolean;
  streamedAgentItemIds: Set<string>;
  streamedReasoningText: Map<string, string>;
  settled: boolean;
  resolve: (outcome: CodexAppServerTurnOutcome) => void;
};

export function warmCodexAppServerEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (!warmHarnessWorkersEnabled(env)) return false;
  const raw = env.COVEN_CAVE_CODEX_APP_SERVER?.trim().toLowerCase();
  if (raw === "0" || raw === "false" || raw === "off" || raw === "no") return false;
  return true;
}

function parseBoundedInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (!raw || !/^\d+$/.test(raw.trim())) return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function hashEnv(env: Record<string, string | undefined>): string {
  const hash = createHash("sha256");
  for (const key of Object.keys(env).sort()) {
    const value = env[key];
    if (value === undefined) continue;
    hash.update(key);
    hash.update("=");
    hash.update(value);
    hash.update("\0");
  }
  return hash.digest("hex");
}

export function buildCodexAppServerPolicyKey(input: CodexAppServerPolicyInput): string {
  const canonical = JSON.stringify({
    version: 1,
    harness: input.harness,
    familiarId: input.familiarId,
    cwd: input.cwd,
    command: input.command,
    fixedArgs: [...input.fixedArgs],
    configArgs: [...input.configArgs],
    permissionMode: input.permissionMode,
    grantDirs: [...input.grantDirs].sort(),
    runtimeAccessFingerprint: input.runtimeAccessFingerprint,
    envFingerprint: hashEnv(input.env),
  });
  return createHash("sha256").update(canonical).digest("hex");
}

function normalizeKeys(keys: ReadonlyArray<string | null | undefined>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const k of keys) {
    const trimmed = k?.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringField(obj: Record<string, unknown>, key: string): string | null {
  const v = obj[key];
  return typeof v === "string" && v.length > 0 ? v : null;
}

function numberField(obj: Record<string, unknown>, key: string): number | undefined {
  const v = obj[key];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

type CodexToolInfo = { id: string; name: string; input: unknown; output?: string; isError: boolean; outcome?: "rejected" };

export function extractToolInfo(item: Record<string, unknown>): CodexToolInfo | null {
  const tool = describeToolItem(item);
  // A declined action never ran. The exec stream reports it the same way.
  return tool && stringField(item, "status") === "declined" ? { ...tool, outcome: "rejected" } : tool;
}

function describeToolItem(item: Record<string, unknown>): CodexToolInfo | null {
  const type = stringField(item, "type");
  const id = stringField(item, "id");
  if (!type || !id) return null;
  const status = stringField(item, "status");
  const isError = status === "failed" || status === "declined";
  if (type === "commandExecution") {
    const command = stringField(item, "command") ?? "";
    const exitCode = numberField(item, "exitCode");
    const output = typeof item.aggregatedOutput === "string" ? item.aggregatedOutput : undefined;
    return {
      id,
      name: "Bash",
      input: command ? { command } : {},
      output,
      isError: isError || (typeof exitCode === "number" && exitCode !== 0),
    };
  }
  if (type === "fileChange") {
    return {
      id,
      name: "Edit",
      input: item.changes !== undefined ? { changes: item.changes } : {},
      isError,
    };
  }
  if (type === "mcpToolCall") {
    const server = stringField(item, "server");
    const tool = stringField(item, "tool") ?? "mcp";
    const name = server ? `${server}:${tool}` : tool;
    const output = item.error != null
      ? (typeof item.error === "string" ? item.error : JSON.stringify(item.error))
      : item.result != null
        ? (typeof item.result === "string" ? item.result : JSON.stringify(item.result))
        : undefined;
    return {
      id,
      name,
      input: item.arguments ?? {},
      output,
      isError: isError || item.error != null,
    };
  }
  if (type === "webSearch") {
    const query = stringField(item, "query") ?? "";
    return {
      id,
      name: "WebSearch",
      input: query ? { query } : {},
      isError,
    };
  }
  if (type === "collabAgentToolCall") {
    const tool = stringField(item, "tool") ?? "collab";
    const prompt = stringField(item, "prompt");
    const output = item.error != null
      ? (typeof item.error === "string" ? item.error : JSON.stringify(item.error))
      : item.output != null
        ? (typeof item.output === "string" ? item.output : JSON.stringify(item.output))
        : undefined;
    return {
      id,
      name: tool,
      input: prompt ? { tool, prompt } : { tool },
      output,
      isError: isError || item.error != null,
    };
  }
  return null;
}

export class CodexAppServerWorker {
  readonly id: string;
  readonly child: WorkerChild;
  readonly policyKey: string;
  readonly keys = new Set<string>();
  state: "busy" | "idle" | "closed" = "busy";
  lastUsedAt: number;
  idleTimer: ReturnType<typeof setTimeout> | null = null;
  /** Codex's settings changed since it started, so it isn't kept after this turn. */
  retired = false;
  loadedThreadId: string | null = null;

  private readonly stdoutDecoder = new StringDecoder("utf8");
  private stdoutBuffer = "";
  private nextRpcId = 1;
  private initialized = false;
  private readonly pendingRpcs = new Map<number, PendingRpc>();
  private activeTurn: ActiveTurn | null = null;
  private closed = false;
  private exitCode: number | null = null;
  private killTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly closeWaiters = new Set<() => void>();
  private readonly onClosed: (worker: CodexAppServerWorker) => void;
  private readonly launcherCleanup?: () => void;

  constructor(options: {
    child: WorkerChild;
    policyKey: string;
    onClosed: (worker: CodexAppServerWorker) => void;
    launcherCleanup?: () => void;
    now?: () => number;
  }) {
    this.id = randomUUID();
    this.child = options.child;
    this.policyKey = options.policyKey;
    this.onClosed = options.onClosed;
    this.launcherCleanup = options.launcherCleanup;
    this.lastUsedAt = (options.now ?? Date.now)();

    this.child.stdin.on("error", () => {
      this.markClosed(null);
    });
    this.child.stdout.on("data", (data: Buffer) => {
      const chunk = this.stdoutDecoder.write(data);
      if (chunk) this.consumeStdout(chunk);
    });
    this.child.stderr.on("data", (data: Buffer) => {
      const turn = this.activeTurn;
      if (turn) turn.callbacks.onStderr(data);
    });
    this.child.once("error", (err: NodeJS.ErrnoException) => {
      this.markClosed(null, err);
    });
    this.child.once("close", (code) => {
      this.markClosed(typeof code === "number" ? code : null);
    });
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  get isClosed(): boolean {
    return this.closed || this.state === "closed" || this.child.killed;
  }

  private writeJson(payload: Record<string, unknown>): void {
    this.child.stdin.write(`${JSON.stringify(payload)}\n`, "utf8");
  }

  private rpc(method: string, params?: Record<string, unknown>, timeoutMs = RPC_TIMEOUT_MS): Promise<unknown> {
    if (this.isClosed) {
      return Promise.reject(new Error("codex app-server worker is closed"));
    }
    const id = this.nextRpcId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRpcs.delete(id);
        reject(new Error(`codex app-server RPC ${method} timed out`));
      }, timeoutMs);
      timer.unref?.();
      this.pendingRpcs.set(id, { resolve, reject, timer });
      try {
        this.writeJson(params !== undefined ? { id, method, params } : { id, method });
      } catch (error) {
        clearTimeout(timer);
        this.pendingRpcs.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private consumeStdout(chunk: string): void {
    this.stdoutBuffer += chunk;
    let idx: number;
    while ((idx = this.stdoutBuffer.indexOf("\n")) >= 0) {
      const line = this.stdoutBuffer.slice(0, idx).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(idx + 1);
      if (!line) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      if (isRecord(parsed)) this.handleMessage(parsed);
    }
  }

  private handleMessage(msg: Record<string, unknown>): void {
    // Response to an outbound client RPC request.
    if (typeof msg.id === "number" && !("method" in msg)) {
      const pending = this.pendingRpcs.get(msg.id);
      if (!pending) return;
      this.pendingRpcs.delete(msg.id);
      clearTimeout(pending.timer);
      if (isRecord(msg.error)) {
        const message = stringField(msg.error, "message") ?? "codex app-server RPC failed";
        pending.reject(new Error(message));
      } else {
        pending.resolve(msg.result);
      }
      return;
    }

    // Server-initiated request (e.g. unexpected approval prompt): decline
    // immediately so headless turns never deadlock.
    if ("id" in msg && typeof msg.method === "string") {
      try {
        this.writeJson({ id: msg.id, result: { decision: "decline" } });
      } catch {
        /* ignore */
      }
      return;
    }

    // Server notification.
    const method = stringField(msg, "method");
    if (!method || !this.activeTurn) return;
    const params = isRecord(msg.params) ? msg.params : {};
    this.handleNotification(method, params, this.activeTurn);
  }

  private handleNotification(
    method: string,
    params: Record<string, unknown>,
    turn: ActiveTurn,
  ): void {
    if (method === "turn/started") {
      const turnObj = isRecord(params.turn) ? params.turn : null;
      const tid = turnObj ? stringField(turnObj, "id") : null;
      if (tid) turn.turnId = tid;
      return;
    }

    if (method === "item/agentMessage/delta") {
      const delta = typeof params.delta === "string" ? params.delta : "";
      const itemId = stringField(params, "itemId");
      if (delta) {
        if (itemId) turn.streamedAgentItemIds.add(itemId);
        turn.receivedAnyOutput = true;
        turn.callbacks.onTextDelta(delta);
      }
      return;
    }

    if (method === "item/reasoning/summaryTextDelta" || method === "item/reasoning/textDelta") {
      const delta = typeof params.delta === "string" ? params.delta : "";
      const itemId = stringField(params, "itemId") ?? "reasoning";
      if (delta) {
        const nextText = (turn.streamedReasoningText.get(itemId) ?? "") + delta;
        turn.streamedReasoningText.set(itemId, nextText);
        turn.receivedAnyOutput = true;
        turn.callbacks.onReasoning({
          id: itemId,
          phase: "running",
          text: nextText,
        });
      }
      return;
    }

    if (method === "item/started") {
      const item = isRecord(params.item) ? params.item : null;
      if (!item) return;
      const tool = extractToolInfo(item);
      if (tool) {
        turn.receivedAnyOutput = true;
        turn.callbacks.onToolStart({ id: tool.id, name: tool.name, input: tool.input });
      }
      return;
    }

    if (method === "item/completed") {
      const item = isRecord(params.item) ? params.item : null;
      if (!item) return;
      const type = stringField(item, "type");
      const itemId = stringField(item, "id");
      if (type === "agentMessage") {
        const text = typeof item.text === "string" ? item.text : "";
        if (text && (!itemId || !turn.streamedAgentItemIds.has(itemId))) {
          turn.receivedAnyOutput = true;
          turn.callbacks.onTextDelta(text);
        }
        return;
      }
      if (type === "reasoning") {
        const id = itemId ?? "reasoning";
        const summary = Array.isArray(item.summary)
          ? item.summary.filter((s): s is string => typeof s === "string").join("\n").trim()
          : "";
        const finalText = summary || turn.streamedReasoningText.get(id) || "";
        if (finalText) {
          turn.receivedAnyOutput = true;
          turn.callbacks.onReasoning({ id, phase: "complete", text: finalText });
        }
        return;
      }
      const tool = extractToolInfo(item);
      if (tool) {
        turn.receivedAnyOutput = true;
        turn.callbacks.onToolEnd(tool);
      }
      return;
    }

    if (method === "thread/tokenUsage/updated") {
      const tokenUsage = isRecord(params.tokenUsage) ? params.tokenUsage : null;
      const last = tokenUsage && isRecord(tokenUsage.last) ? tokenUsage.last : null;
      if (last) {
        const input_tokens = numberField(last, "inputTokens");
        const cache_read_input_tokens = numberField(last, "cachedInputTokens");
        const output_tokens = numberField(last, "outputTokens");
        if (input_tokens !== undefined || output_tokens !== undefined) {
          turn.callbacks.onUsage({
            ...(input_tokens !== undefined ? { input_tokens } : {}),
            ...(cache_read_input_tokens !== undefined ? { cache_read_input_tokens } : {}),
            ...(output_tokens !== undefined ? { output_tokens } : {}),
          });
        }
      }
      return;
    }

    if (method === "error") {
      const errObj = isRecord(params.error) ? params.error : params;
      const message = stringField(errObj, "message") ?? "Codex app-server reported an error";
      turn.callbacks.onFailure(message);
      return;
    }

    if (method === "turn/completed") {
      const turnObj = isRecord(params.turn) ? params.turn : {};
      const statusRaw = stringField(turnObj, "status");
      const status: CodexAppServerTurnOutcome["status"] =
        statusRaw === "completed" || statusRaw === "interrupted" || statusRaw === "failed"
          ? statusRaw
          : "failed";
      const durationMs = numberField(turnObj, "durationMs");
      const errObj = isRecord(turnObj.error) ? turnObj.error : null;
      const errorMessage = errObj ? stringField(errObj, "message") ?? undefined : undefined;
      if (status === "failed" && errorMessage) {
        turn.callbacks.onFailure(errorMessage);
      }
      this.finishActiveTurn({
        completed: status === "completed",
        status,
        threadId: turn.threadId,
        durationMs,
        receivedAnyOutput: turn.receivedAnyOutput,
        ...(errorMessage ? { errorMessage } : {}),
        exitCode: null,
      });
    }
  }

  private finishActiveTurn(outcome: CodexAppServerTurnOutcome): void {
    const turn = this.activeTurn;
    if (!turn || turn.settled) return;
    turn.settled = true;
    this.activeTurn = null;
    turn.resolve(outcome);
  }

  private markClosed(code: number | null, launchError?: NodeJS.ErrnoException): void {
    if (this.closed) return;
    this.closed = true;
    this.exitCode = code;
    this.state = "closed";
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.killTimer) {
      clearTimeout(this.killTimer);
      this.killTimer = null;
    }
    const trailing = this.stdoutDecoder.end();
    if (trailing) this.consumeStdout(trailing);

    for (const [, pending] of this.pendingRpcs) {
      clearTimeout(pending.timer);
      pending.reject(launchError ?? new Error(`codex app-server exited (${code ?? "signal"})`));
    }
    this.pendingRpcs.clear();

    if (this.activeTurn && !this.activeTurn.settled) {
      this.finishActiveTurn({
        completed: false,
        status: "aborted",
        threadId: this.activeTurn.threadId,
        receivedAnyOutput: this.activeTurn.receivedAnyOutput,
        exitCode: code,
        ...(launchError ? { launchError } : {}),
      });
    }

    try {
      this.launcherCleanup?.();
    } catch {
      /* best effort */
    }
    this.onClosed(this);
    for (const waiter of this.closeWaiters) waiter();
    this.closeWaiters.clear();
  }

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    await this.rpc("initialize", {
      clientInfo: { name: "coven-cave", version: "1.0.0" },
    });
    this.writeJson({ method: "initialized" });
    this.initialized = true;
  }

  private async ensureThread(params: CodexAppServerTurnParams): Promise<string> {
    if (this.loadedThreadId && (!params.resumeThreadId || params.resumeThreadId === this.loadedThreadId)) {
      return this.loadedThreadId;
    }
    const sandbox = params.readOnly ? "read-only" : "workspace-write";
    if (params.resumeThreadId) {
      const resumed = await this.rpc("thread/resume", {
        threadId: params.resumeThreadId,
        cwd: params.cwd,
        approvalPolicy: "never",
        sandbox,
        ...(params.model ? { model: params.model } : {}),
      });
      const rec = isRecord(resumed) ? resumed : {};
      const threadObj = isRecord(rec.thread) ? rec.thread : null;
      const id = (threadObj && stringField(threadObj, "id")) ?? stringField(rec, "threadId") ?? params.resumeThreadId;
      this.loadedThreadId = id;
      return id;
    }
    const started = await this.rpc("thread/start", {
      cwd: params.cwd,
      approvalPolicy: "never",
      sandbox,
      ...(params.model ? { model: params.model } : {}),
    });
    const rec = isRecord(started) ? started : {};
    const threadObj = isRecord(rec.thread) ? rec.thread : null;
    const id = (threadObj && stringField(threadObj, "id")) ?? stringField(rec, "threadId");
    if (!id) throw new Error("codex app-server thread/start returned no thread id");
    this.loadedThreadId = id;
    return id;
  }

  async runTurn(
    params: CodexAppServerTurnParams,
    callbacks: CodexAppServerTurnCallbacks,
  ): Promise<CodexAppServerTurnOutcome> {
    if (this.isClosed || this.activeTurn) {
      return {
        completed: false,
        status: "aborted",
        threadId: this.loadedThreadId,
        receivedAnyOutput: false,
        exitCode: this.exitCode,
      };
    }
    this.state = "busy";
    let threadId: string;
    try {
      await this.ensureInitialized();
      threadId = await this.ensureThread(params);
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      return {
        completed: false,
        status: "aborted",
        threadId: this.loadedThreadId,
        receivedAnyOutput: false,
        exitCode: this.exitCode,
        errorMessage: err instanceof Error ? err.message : String(error),
        ...(err?.code ? { launchError: err } : {}),
      };
    }

    callbacks.onSession(threadId);
    const writableRoots = [...new Set([params.cwd, ...params.grantDirs])];
    const sandboxPolicy = params.readOnly
      ? { type: "readOnly" }
      : { type: "workspaceWrite", writableRoots };

    return new Promise<CodexAppServerTurnOutcome>((resolve) => {
      const turnState: ActiveTurn = {
        threadId,
        turnId: null,
        callbacks,
        receivedAnyOutput: false,
        streamedAgentItemIds: new Set(),
        streamedReasoningText: new Map(),
        settled: false,
        resolve,
      };
      this.activeTurn = turnState;
      void this.rpc("turn/start", {
        threadId,
        input: [{ type: "text", text: params.prompt }],
        cwd: params.cwd,
        approvalPolicy: "never",
        sandboxPolicy,
        ...(params.model ? { model: params.model } : {}),
        ...(params.effort ? { effort: params.effort } : {}),
        ...(params.serviceTier ? { serviceTier: params.serviceTier } : {}),
      }).then(
        (res) => {
          const rec = isRecord(res) ? res : {};
          const turnObj = isRecord(rec.turn) ? rec.turn : null;
          const tid = (turnObj && stringField(turnObj, "id")) ?? stringField(rec, "turnId");
          if (tid && this.activeTurn === turnState) turnState.turnId = tid;
        },
        (error) => {
          if (this.activeTurn === turnState) {
            this.finishActiveTurn({
              completed: false,
              status: "failed",
              threadId,
              receivedAnyOutput: turnState.receivedAnyOutput,
              errorMessage: error instanceof Error ? error.message : String(error),
              exitCode: this.exitCode,
            });
          }
        },
      );
    });
  }

  interruptActiveTurn(): void {
    const turn = this.activeTurn;
    if (!turn || this.isClosed) return;
    if (turn.turnId) {
      try {
        this.writeJson({
          id: this.nextRpcId++,
          method: "turn/interrupt",
          params: { threadId: turn.threadId, turnId: turn.turnId },
        });
      } catch {
        /* ignore */
      }
    }
  }

  terminate(force = false): void {
    if (this.closed) return;
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (force) this.interruptActiveTurn();
    try {
      this.child.stdin.end();
    } catch {
      /* already closed */
    }
    if (force) {
      try {
        this.child.kill("SIGTERM");
      } catch {
        /* already exited */
      }
    }
    if (!this.killTimer) {
      this.killTimer = setTimeout(() => {
        if (this.closed) return;
        try {
          this.child.kill(force ? "SIGKILL" : "SIGTERM");
        } catch {
          /* already exited */
        }
        if (!force) {
          this.killTimer = setTimeout(() => {
            if (this.closed) return;
            try {
              this.child.kill("SIGKILL");
            } catch {
              /* already exited */
            }
          }, KILL_GRACE_MS);
          this.killTimer.unref?.();
        }
      }, KILL_GRACE_MS);
      this.killTimer.unref?.();
    }
  }

  waitForClose(timeoutMs = SHUTDOWN_DRAIN_BUDGET_MS): Promise<void> {
    if (this.closed) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.closeWaiters.delete(finish);
        resolve();
      };
      this.closeWaiters.add(finish);
      const timer = setTimeout(finish, timeoutMs);
      timer.unref?.();
    });
  }
}

export type CodexAppServerPoolOptions = {
  maxWorkers?: number;
  idleTtlMs?: number;
  now?: () => number;
  spawnImpl?: typeof spawn;
  governor?: WarmWorkerGovernor;
};

export class CodexAppServerPool {
  private readonly workers = new Set<CodexAppServerWorker>();
  private readonly byKey = new Map<string, CodexAppServerWorker>();
  private readonly maxWorkers: number;
  private readonly idleTtlMs: number;
  private readonly explicitIdleTtlMs: boolean;
  private readonly now: () => number;
  private readonly spawnImpl: typeof spawn;
  private readonly governor: WarmWorkerGovernor | null;
  private hits = 0;
  private misses = 0;
  private evictions = 0;
  private closing = false;

  constructor(options: CodexAppServerPoolOptions = {}) {
    this.governor = options.governor ?? null;
    this.maxWorkers = options.maxWorkers ?? parseBoundedInt(
      process.env.COVEN_CAVE_MAX_WARM_WORKERS,
      this.governor?.maxTotalWorkers ?? DEFAULT_MAX_WARM_CODEX_WORKERS,
      1,
      16,
    );
    this.explicitIdleTtlMs = options.idleTtlMs !== undefined;
    this.idleTtlMs = options.idleTtlMs ?? parseBoundedInt(
      process.env.COVEN_CAVE_WARM_WORKER_IDLE_MS,
      this.governor?.idleTtlMs ?? DEFAULT_WARM_CODEX_IDLE_TTL_MS,
      5_000,
      3_600_000,
    );
    this.now = options.now ?? Date.now;
    this.spawnImpl = options.spawnImpl ?? spawn;

    if (this.governor) {
      this.governor.registerPool({
        name: "codex-app-server",
        listWorkers: (): GovernedWarmWorker[] =>
          [...this.workers].map((worker) => ({
            id: worker.id,
            pid: worker.pid,
            state: worker.state,
            lastUsedAt: worker.lastUsedAt,
            evictIdle: () => {
              if (worker.state === "idle") {
                this.evictions += 1;
                this.destroy(worker, false);
              }
            },
          })),
      });
    }
  }

  stats(): CodexAppServerPoolStats {
    let idle = 0;
    let busy = 0;
    for (const worker of this.workers) {
      if (worker.state === "idle") idle += 1;
      else if (worker.state === "busy") busy += 1;
    }
    return {
      total: this.workers.size,
      idle,
      busy,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
    };
  }

  checkout(
    conversationKeys: ReadonlyArray<string | null | undefined>,
    policyKey: string,
  ): CodexAppServerWorker | null {
    if (this.closing) return null;
    let matched: CodexAppServerWorker | null = null;
    for (const key of normalizeKeys(conversationKeys)) {
      const candidate = this.byKey.get(key);
      if (!candidate) continue;
      if (candidate.isClosed) {
        this.detachWorker(candidate);
        continue;
      }
      if (candidate.policyKey !== policyKey) {
        this.destroy(candidate, false);
        continue;
      }
      if (candidate.state !== "idle") continue;
      matched = candidate;
      break;
    }
    if (!matched) {
      this.misses += 1;
      return null;
    }
    if (matched.idleTimer) {
      clearTimeout(matched.idleTimer);
      matched.idleTimer = null;
    }
    matched.state = "busy";
    matched.lastUsedAt = this.now();
    this.hits += 1;
    return matched;
  }

  evictKeys(conversationKeys: ReadonlyArray<string | null | undefined>, force = false): void {
    const seen = new Set<CodexAppServerWorker>();
    for (const key of normalizeKeys(conversationKeys)) {
      const worker = this.byKey.get(key);
      if (worker && !seen.has(worker)) {
        seen.add(worker);
        this.destroy(worker, force);
      }
    }
  }

  spawnWorker(options: {
    command: string;
    fixedArgs: readonly string[];
    configArgs: readonly string[];
    cwd: string;
    env: NodeJS.ProcessEnv;
    policyKey: string;
    launcherCleanup?: () => void;
  }): CodexAppServerWorker {
    const args = [...options.fixedArgs, ...options.configArgs, "app-server", "--stdio"];
    const child = this.spawnImpl(/* turbopackIgnore: true */ options.command, args, {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    }) as WorkerChild;
    const worker = new CodexAppServerWorker({
      child,
      policyKey: options.policyKey,
      launcherCleanup: options.launcherCleanup,
      now: this.now,
      onClosed: (closedWorker) => this.detachWorker(closedWorker),
    });
    this.workers.add(worker);
    this.governor?.enforceGlobalCapacity(worker.id);
    return worker;
  }

  park(
    worker: CodexAppServerWorker,
    conversationKeys: ReadonlyArray<string | null | undefined>,
  ): boolean {
    const keys = normalizeKeys(conversationKeys);
    if (this.closing || worker.isClosed || worker.retired || keys.length === 0 || !this.workers.has(worker)) {
      this.destroy(worker, false);
      return false;
    }
    for (const key of keys) {
      const existing = this.byKey.get(key);
      if (existing && existing !== worker) this.destroy(existing, false);
      this.byKey.set(key, worker);
      worker.keys.add(key);
    }
    worker.state = "idle";
    worker.lastUsedAt = this.now();
    const effectiveIdleTtlMs =
      !this.explicitIdleTtlMs && this.governor
        ? this.governor.effectiveIdleTtlMs()
        : this.idleTtlMs;
    if (worker.idleTimer) clearTimeout(worker.idleTimer);
    worker.idleTimer = setTimeout(() => {
      if (worker.state === "idle") {
        this.evictions += 1;
        this.destroy(worker, false);
      }
    }, effectiveIdleTtlMs);
    worker.idleTimer.unref?.();
    this.enforceCapacity(worker);
    if (this.governor) {
      this.governor.enforceGlobalCapacity(worker.id);
      void this.governor.reclaimOverBudgetMemory(worker.id);
    }
    return true;
  }

  destroy(worker: CodexAppServerWorker, force = true): void {
    this.detachWorker(worker);
    worker.terminate(force);
  }

  /** Codex reads its settings once, when it starts. After a change, idle workers
   *  end now and busy ones finish their reply first, so the next message of
   *  every chat sees it and no reply is cut off. */
  retireAll(): void {
    for (const worker of [...this.workers]) {
      if (worker.state === "idle") {
        this.evictions += 1;
        this.destroy(worker, false);
      } else worker.retired = true;
    }
  }

  async drainAll(timeoutMs = SHUTDOWN_DRAIN_BUDGET_MS): Promise<void> {
    this.closing = true;
    const snapshot = [...this.workers];
    for (const worker of snapshot) {
      this.detachWorker(worker);
      worker.terminate(false);
    }
    await Promise.all(snapshot.map((worker) => worker.waitForClose(timeoutMs)));
    for (const worker of snapshot) {
      if (!worker.isClosed) worker.terminate(true);
    }
    this.closing = false;
  }

  terminateAllSync(): void {
    this.closing = true;
    const snapshot = [...this.workers];
    for (const worker of snapshot) {
      this.detachWorker(worker);
      worker.terminate(true);
    }
  }

  private enforceCapacity(keep: CodexAppServerWorker): void {
    while (this.workers.size > this.maxWorkers) {
      let oldest: CodexAppServerWorker | null = null;
      for (const candidate of this.workers) {
        if (candidate === keep || candidate.state !== "idle") continue;
        if (!oldest || candidate.lastUsedAt < oldest.lastUsedAt) oldest = candidate;
      }
      if (!oldest) break;
      this.evictions += 1;
      this.destroy(oldest, false);
    }
  }

  private detachWorker(worker: CodexAppServerWorker): void {
    if (worker.idleTimer) {
      clearTimeout(worker.idleTimer);
      worker.idleTimer = null;
    }
    this.workers.delete(worker);
    for (const key of worker.keys) {
      if (this.byKey.get(key) === worker) this.byKey.delete(key);
    }
    worker.keys.clear();
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __covenCaveWarmCodexAppServerPool: CodexAppServerPool | undefined;
  // eslint-disable-next-line no-var
  var __covenCaveWarmCodexExitHookInstalled: boolean | undefined;
}

export function getSharedCodexAppServerPool(): CodexAppServerPool {
  if (!globalThis.__covenCaveWarmCodexAppServerPool) {
    const pool = new CodexAppServerPool({ governor: getSharedWarmWorkerGovernor() });
    globalThis.__covenCaveWarmCodexAppServerPool = pool;
    const prevDrain = globalThis.__covenCaveDrainWarmHarnessWorkers;
    globalThis.__covenCaveDrainWarmHarnessWorkers = async () => {
      await Promise.all([prevDrain?.() ?? Promise.resolve(), pool.drainAll()]);
    };
    if (!globalThis.__covenCaveWarmCodexExitHookInstalled) {
      globalThis.__covenCaveWarmCodexExitHookInstalled = true;
      process.once("beforeExit", () => {
        void pool.drainAll(400);
      });
      process.once("exit", () => {
        pool.terminateAllSync();
      });
    }
  }
  return globalThis.__covenCaveWarmCodexAppServerPool;
}

export function retireWarmCodexWorkers(): void {
  globalThis.__covenCaveWarmCodexAppServerPool?.retireAll();
}

export function drainWarmCodexWorkers(timeoutMs = SHUTDOWN_DRAIN_BUDGET_MS): Promise<void> {
  const pool = globalThis.__covenCaveWarmCodexAppServerPool;
  if (!pool) return Promise.resolve();
  return pool.drainAll(timeoutMs);
}
