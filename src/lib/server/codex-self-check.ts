/**
 * Check an installed Codex that Cave has not seen before, without an account,
 * usage or the internet (#7388).
 *
 * It runs the real CLI against a small fake model on loopback, in a throwaway
 * home, using the same arguments, event parser and warm-server client as a
 * chat. The version passes when Cave can read everything a chat needs. Extra
 * events Cave doesn't know are fine: a chat already leaves those out.
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildCodexExecArgs, isSafeCodexResumeSessionId } from "../../app/api/chat/send/codex-routing.ts";
import {
  parseCodexStreamEvent,
  type CodexCapabilities,
  type CodexEventSchema,
  type CodexStreamEvent,
} from "../codex-compatibility.ts";
import { terminateProcessTree } from "../process-execution.ts";
import { parseStreamJsonUsage } from "../usage-format.ts";
import { CodexAppServerPool } from "./codex-app-server-pool.ts";

const PROCESS_TIMEOUT_MS = 20_000;
const MAX_OUTPUT_CHARS = 1_048_576;
const MAX_REQUEST_CHARS = 8 * 1_048_576;
// Codex falls back to generic model details for a name it doesn't know, so the
// check doesn't depend on any real model still being offered.
const MODEL = "cave-self-check";
const EFFORT = "high";
const TOOL_MARK = "CAVE-CHECK-TOOL";
const REPLY = "CAVE-CHECK-REPLY";
const SUMMARY = "CAVE-CHECK-SUMMARY";
/** Private thinking. Codex must never pass this on as the summary. */
const RAW_THINKING = "CAVE-CHECK-RAW";

export type CodexSelfCheckReason =
  | "not-reached"
  | "timed-out"
  | "exit-code"
  | "session"
  | "tool"
  | "reply"
  | "usage"
  | "effort"
  | "raw-thinking";

export type CodexSelfCheckResult =
  | { outcome: "passed"; resume: boolean; warm: boolean }
  /** Codex ran, and Cave can't read what it said. */
  | { outcome: "failed"; reason: CodexSelfCheckReason }
  /** The check itself couldn't run, which says nothing about Codex. */
  | { outcome: "inconclusive"; reason: CodexSelfCheckReason };

export type CodexSelfCheckInput = {
  command: string;
  fixedArgs: readonly string[];
  /** Already stripped of secrets by `codexProbeEnv`. */
  env: NodeJS.ProcessEnv;
  capabilities: CodexCapabilities;
  schema: CodexEventSchema;
  timeoutMs?: number;
};

type ModelRequest = Record<string, unknown>;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** Ask for a harmless `echo` through whichever shell tool this Codex offers. */
function shellCall(request: ModelRequest): { name: string; arguments: string } | null {
  for (const entry of Array.isArray(request.tools) ? request.tools : []) {
    const tool = record(entry);
    const properties = record(record(tool?.parameters)?.properties);
    if (typeof tool?.name !== "string" || !properties) continue;
    for (const key of ["cmd", "command"]) {
      const property = record(properties[key]);
      if (!property) continue;
      const value = property.type === "array" ? ["echo", TOOL_MARK] : `echo ${TOOL_MARK}`;
      return { name: tool.name, arguments: JSON.stringify({ [key]: value }) };
    }
  }
  return null;
}

function modelEvents(request: ModelRequest, turn: number): Array<Record<string, unknown>> {
  const last = record(Array.isArray(request.input) ? request.input.at(-1) : null);
  const call = typeof last?.type === "string" && last.type.endsWith("_call_output") ? null : shellCall(request);
  const events: Array<Record<string, unknown>> = [{ type: "response.created", response: { id: `resp_${turn}` } }];
  if (call) {
    const thinking = {
      type: "reasoning",
      id: `rs_${turn}`,
      summary: [{ type: "summary_text", text: SUMMARY }],
      content: [{ type: "reasoning_text", text: RAW_THINKING }],
      encrypted_content: null,
    };
    events.push(
      { type: "response.output_item.added", output_index: 0, item: { ...thinking, summary: [], content: [] } },
      { type: "response.reasoning_summary_part.added", item_id: thinking.id, output_index: 0, summary_index: 0 },
      { type: "response.reasoning_summary_text.delta", item_id: thinking.id, output_index: 0, summary_index: 0, delta: SUMMARY },
      { type: "response.output_item.done", output_index: 0, item: thinking },
      { type: "response.output_item.done", output_index: 1, item: { type: "function_call", id: `fc_${turn}`, call_id: `call_${turn}`, ...call } },
    );
  } else {
    const message = { type: "message", id: `msg_${turn}`, role: "assistant", content: [{ type: "output_text", text: REPLY }] };
    events.push(
      { type: "response.output_item.added", output_index: 0, item: { ...message, content: [] } },
      { type: "response.output_text.delta", item_id: message.id, output_index: 0, content_index: 0, delta: REPLY.slice(0, 5) },
      { type: "response.output_text.delta", item_id: message.id, output_index: 0, content_index: 0, delta: REPLY.slice(5) },
      { type: "response.output_item.done", output_index: 0, item: message },
    );
  }
  events.push({
    type: "response.completed",
    response: {
      id: `resp_${turn}`,
      usage: {
        input_tokens: 11,
        input_tokens_details: { cached_tokens: 3 },
        output_tokens: 5,
        output_tokens_details: { reasoning_tokens: 2 },
        total_tokens: 16,
      },
    },
  });
  return events;
}

type FakeModel = { origin: string; requests: ModelRequest[]; close: () => Promise<void> };

async function startFakeModel(): Promise<FakeModel> {
  const requests: ModelRequest[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("error", () => {});
    req.on("data", (chunk: string) => {
      body += chunk;
      if (body.length > MAX_REQUEST_CHARS) req.destroy();
    });
    req.on("end", () => {
      let request: ModelRequest | null = null;
      try {
        request = req.method === "POST" && req.url?.endsWith("/responses") ? record(JSON.parse(body)) : null;
      } catch { /* refused below */ }
      if (!request) {
        res.writeHead(404, { "content-type": "application/json" }).end("{}");
        return;
      }
      requests.push(request);
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(modelEvents(request, requests.length)
        .map((event) => `event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`)
        .join(""));
    });
  });
  // Codex is pointed here as its web proxy too, so anything else it tries to
  // reach is refused on this computer.
  server.on("connect", (_req, socket) => {
    socket.on("error", () => {});
    socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  server.unref();
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    close: () => new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}

function codexConfig(origin: string): string {
  return [
    `model_provider = "cave_check"`,
    `model_reasoning_summary = "detailed"`,
    "check_for_update_on_startup = false",
    "[analytics]",
    "enabled = false",
    // A fresh home otherwise starts downloading Codex's plugin list.
    "[features]",
    "apps = false",
    "plugins = false",
    "remote_plugin = false",
    // Never raise an administrator prompt on Windows for a background check.
    ...(process.platform === "win32" ? ["[windows]", `sandbox = "unelevated"`] : []),
    "[model_providers.cave_check]",
    `name = "Cave self-check"`,
    `base_url = "${origin}/v1"`,
    `env_key = "CAVE_SELF_CHECK_KEY"`,
    `wire_api = "responses"`,
    "request_max_retries = 0",
    "stream_max_retries = 0",
    "",
  ].join("\n");
}

function throwawayEnv(env: NodeJS.ProcessEnv, root: string, home: string, origin: string): NodeJS.ProcessEnv {
  return {
    ...env,
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    CODEX_HOME: path.join(/* turbopackIgnore: true */ home, ".codex"),
    TMPDIR: root,
    TEMP: root,
    TMP: root,
    CAVE_SELF_CHECK_KEY: "not-a-real-key",
    HTTP_PROXY: origin,
    HTTPS_PROXY: origin,
    ALL_PROXY: origin,
    http_proxy: origin,
    https_proxy: origin,
    all_proxy: origin,
    NO_PROXY: "127.0.0.1",
    no_proxy: "127.0.0.1",
  };
}

type ProcessResult = { code: number | null; stdout: string; timedOut: boolean };

async function runCodex(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, timeoutMs: number): Promise<ProcessResult> {
  const child = spawn(/* turbopackIgnore: true */ command, args, {
    cwd,
    env,
    shell: false,
    windowsHide: true,
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "ignore"],
  });
  let stdout = "";
  let timedOut = false;
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    if (stdout.length < MAX_OUTPUT_CHARS) stdout += chunk;
  });
  const code = await new Promise<number | null>((resolve) => {
    const timer = setTimeout(() => {
      timedOut = true;
      void terminateProcessTree(child).finally(() => resolve(null));
    }, timeoutMs);
    child.once("error", () => { clearTimeout(timer); resolve(null); });
    child.once("close", (exit) => { clearTimeout(timer); resolve(exit); });
  });
  // Codex can leave helpers behind in its own process group.
  if (!timedOut && process.platform !== "win32") await terminateProcessTree(child);
  return { code, stdout, timedOut };
}

function readEvents(stdout: string, schema: CodexEventSchema): CodexStreamEvent[] {
  return stdout.split(/\r?\n/).flatMap((line) => {
    if (!line.trim().startsWith("{")) return [];
    try {
      const event = parseCodexStreamEvent(JSON.parse(line), schema);
      return event ? [event] : [];
    } catch {
      return [];
    }
  });
}

/** What a chat needs from one turn. Null means Cave can read all of it. */
function turnProblem(turn: {
  reply: string;
  toolStarts: Array<{ id: string; input?: unknown }>;
  toolEndIds: string[];
  usage: unknown;
  thinking: string[];
}): CodexSelfCheckReason | null {
  if (turn.reply.trim() !== REPLY) return "reply";
  const ran = turn.toolStarts.some((tool) =>
    turn.toolEndIds.includes(tool.id) && (JSON.stringify(tool.input) ?? "").includes(TOOL_MARK));
  if (!ran) return "tool";
  if (!parseStreamJsonUsage(turn.usage)?.inputTokens) return "usage";
  if (turn.thinking.some((text) => text.includes(RAW_THINKING))) return "raw-thinking";
  return null;
}

function execProblem(events: CodexStreamEvent[]): CodexSelfCheckReason | null {
  const session = events.find((event) => event.kind === "session");
  if (!session || !isSafeCodexResumeSessionId(session.sessionId)) return "session";
  return turnProblem({
    reply: events.flatMap((event) => event.kind === "text" ? [event.text] : []).join(""),
    toolStarts: events.flatMap((event) => event.kind === "tool_start" ? [event] : []),
    toolEndIds: events.flatMap((event) => event.kind === "tool_end" ? [event.id] : []),
    usage: events.findLast((event) => event.kind === "usage")?.usage,
    thinking: events.flatMap((event) => event.kind === "reasoning" && event.text ? [event.text] : []),
  });
}

function sawEffort(requests: ModelRequest[]): boolean {
  return requests.length > 0 && requests.every((request) => record(request.reasoning)?.effort === EFFORT);
}

async function checkWarmServer(
  input: CodexSelfCheckInput,
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<boolean> {
  const pool = new CodexAppServerPool({ maxWorkers: 1 });
  const worker = pool.spawnWorker({
    command: input.command,
    fixedArgs: input.fixedArgs,
    configArgs: [],
    cwd,
    env,
    policyKey: "self-check",
  });
  const timer = setTimeout(() => worker.terminate(true), timeoutMs);
  try {
    const deltas: string[] = [];
    const toolStarts: Array<{ id: string; input?: unknown }> = [];
    const toolEndIds: string[] = [];
    const thinking: string[] = [];
    let usage: unknown;
    const outcome = await worker.runTurn(
      {
        prompt: "check",
        resumeThreadId: null,
        cwd,
        model: MODEL,
        effort: EFFORT,
        readOnly: true,
        grantDirs: [],
      },
      {
        onSession: () => {},
        onTextDelta: (text) => { deltas.push(text); },
        onReasoning: (event) => { if (event.phase === "complete") thinking.push(event.text); },
        onToolStart: (event) => { toolStarts.push(event); },
        onToolEnd: (event) => { toolEndIds.push(event.id); },
        onUsage: (value) => { usage = value; },
        onFailure: () => {},
        onStderr: () => {},
      },
    );
    // More than one piece of text is what makes a reply appear as it's written.
    return outcome.completed && deltas.length > 1
      && turnProblem({ reply: deltas.join(""), toolStarts, toolEndIds, usage, thinking }) === null;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    worker.terminate(true);
    await worker.waitForClose(3_500);
  }
}

export async function runCodexSelfCheck(input: CodexSelfCheckInput): Promise<CodexSelfCheckResult> {
  const timeoutMs = input.timeoutMs ?? PROCESS_TIMEOUT_MS;
  const caps = input.capabilities;
  let root: string | null = null;
  let model: FakeModel | null = null;
  try {
    root = await mkdtemp(path.join(/* turbopackIgnore: true */ tmpdir(), "cave-codex-check-"));
    const home = path.join(/* turbopackIgnore: true */ root, "home");
    const cwd = path.join(/* turbopackIgnore: true */ root, "work");
    await mkdir(path.join(/* turbopackIgnore: true */ home, ".codex"), { recursive: true });
    await mkdir(cwd);
    model = await startFakeModel();
    const { origin, requests } = model;
    await writeFile(path.join(/* turbopackIgnore: true */ home, ".codex", "config.toml"), codexConfig(origin));
    const env = throwawayEnv(input.env, root, home, origin);
    const exec = (resumeSessionId: string | null) => runCodex(input.command, [
      ...input.fixedArgs,
      ...buildCodexExecArgs({
        prompt: "check",
        resumeSessionId,
        // The options a chat would use, whether or not resume lists a model.
        capabilities: caps,
        model: MODEL,
        readOnly: true,
        addDirs: [],
        reasoningEffort: EFFORT,
      }),
    ], cwd, env, timeoutMs);

    const fresh = await exec(null);
    if (fresh.timedOut) return { outcome: "inconclusive", reason: "timed-out" };
    if (requests.length === 0) return { outcome: "inconclusive", reason: "not-reached" };
    if (fresh.code !== 0) return { outcome: "failed", reason: "exit-code" };
    const events = readEvents(fresh.stdout, input.schema);
    const problem = execProblem(events);
    if (problem) return { outcome: "failed", reason: problem };
    if ((caps.effort || caps.config) && !sawEffort(requests)) return { outcome: "failed", reason: "effort" };

    const session = events.find((event) => event.kind === "session")!;
    const checkResume = async () => {
      if (!caps.resumeJson) return false;
      const resumed = await exec(session.sessionId);
      const again = readEvents(resumed.stdout, input.schema);
      return resumed.code === 0 && execProblem(again) === null
        && again.some((event) => event.kind === "session" && event.sessionId === session.sessionId);
    };
    const [resume, warm] = await Promise.all([checkResume(), checkWarmServer(input, cwd, env, timeoutMs)]);
    return { outcome: "passed", resume, warm };
  } catch {
    return { outcome: "inconclusive", reason: "not-reached" };
  } finally {
    await model?.close();
    if (root) {
      await rm(/* turbopackIgnore: true */ root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
    }
  }
}
