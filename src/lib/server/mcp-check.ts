/**
 * Try an MCP server the way a runtime would, and say what happened (#7172).
 *
 * `mcp-doctor.ts` reads the catalogue and never starts anything. This runs once,
 * for one server a person has just chosen, so "Connected" means it answered and
 * listed its tools. Nothing here keeps the server running afterwards.
 */
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { covenSpawnEnvAsync } from "../coven-bin.ts";
import { checkMcpEndpoint, type EndpointCheck } from "../endpoint-validators.ts";
import type { McpServerSpec } from "../mcp-connect.ts";
import { BoundedProcessOutput, terminateProcessTree } from "../process-execution.ts";
import { redactSecretText } from "../secret-redaction.ts";

export type McpCheck = {
  status: "connected" | "sign-in" | "failed";
  /** One plain sentence. Never a key. */
  detail: string;
  /** Present when the server listed its tools. */
  tools?: number;
};

/** Long enough for a first run to download the server. */
const CHECK_TIMEOUT_MS = 60_000;
const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;

export type McpCheckDeps = {
  env: () => Promise<NodeJS.ProcessEnv>;
  probe: (url: string) => Promise<EndpointCheck>;
  timeoutMs: number;
};

export const systemMcpCheckDeps: McpCheckDeps = {
  env: () => covenSpawnEnvAsync(),
  probe: checkMcpEndpoint,
  timeoutMs: CHECK_TIMEOUT_MS,
};

const toolCount = (count: number) => `Connected, with ${count} ${count === 1 ? "tool" : "tools"}.`;

/** Windows npm launchers are batch files, which can't start without a shell. The
 *  server's own words go through one here only when each is plain. */
function localLaunch(command: string, args: string[]): { command: string; args: string[] } | null {
  if (process.platform !== "win32" || !/^(?:npx|npm|pnpm|bunx|yarn)(?:\.cmd)?$/i.test(command)) return { command, args };
  const plain = [command.replace(/\.cmd$/i, ""), ...args];
  if (plain.some((word) => !/^[\w@%+=:,./\\-]+$/.test(word) || word.includes("%"))) return null;
  return { command: process.env.ComSpec || "cmd.exe", args: ["/d", "/s", "/c", plain.join(" ")] };
}

async function checkLocal(spec: McpServerSpec, deps: McpCheckDeps): Promise<McpCheck> {
  const launch = localLaunch(spec.command!, spec.args ?? []);
  if (!launch) return { status: "failed", detail: "Cave can't try this command on Windows. Your familiar still can." };
  const env = { ...(await deps.env()), ...(spec.env ?? {}) };
  const secrets = Object.values(spec.env ?? {}).filter((value) => value.length >= 4);
  return new Promise((resolve) => {
    const child = spawn(/* turbopackIgnore: true */ launch.command, launch.args, {
      cwd: homedir(),
      env,
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    const stderr = new BoundedProcessOutput(16 * 1024);
    let buffer = "";
    let tools = 0;
    let pages = 0;
    let settled = false;
    const finish = (check: McpCheck) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdin.end();
      void terminateProcessTree(child).finally(() => resolve(check));
    };
    const because = (fallback: string): McpCheck => {
      const lines = redactSecretText(stderr.text(), secrets).split("\n").map((line) => line.trim()).filter(Boolean);
      const said = lines.findLast((line) => /error|not found|cannot|can't|failed|missing|required|invalid/i.test(line)) ?? lines.at(-1);
      return { status: "failed", detail: said ? `${fallback} It said: ${said.slice(0, 240)}` : fallback };
    };
    const timer = setTimeout(() => finish(because("It didn't answer in a minute.")), deps.timeoutMs);
    const send = (message: object) => { child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`); };
    const receive = (message: { id?: unknown; method?: unknown; result?: Record<string, unknown>; error?: { message?: unknown } }) => {
      // The server may ask for things while starting. It gets an honest no.
      if (message.method !== undefined) {
        if (message.id !== undefined) send({ id: message.id, ...(message.method === "ping" ? { result: {} } : { error: { code: -32601, message: "Not supported" } }) });
        return;
      }
      if (message.id === 1) {
        if (!message.result) return finish(because("It wouldn't start a connection."));
        send({ method: "notifications/initialized" });
        const capabilities = message.result.capabilities as Record<string, unknown> | undefined;
        if (!capabilities?.tools) return finish({ status: "connected", detail: "Connected. It offers no tools.", tools: 0 });
        send({ id: 2, method: "tools/list" });
      } else if (typeof message.id === "number" && message.id >= 2) {
        // It answered, so it is connected even if this list can't be read.
        if (!Array.isArray(message.result?.tools)) return finish({ status: "connected", detail: "Connected." });
        tools += message.result.tools.length;
        pages += 1;
        const cursor = message.result.nextCursor;
        if (typeof cursor === "string" && cursor && pages < 20) send({ id: 2 + pages, method: "tools/list", params: { cursor } });
        else finish({ status: "connected", detail: toolCount(tools), tools });
      }
    };
    child.once("error", (error) => finish({
      status: "failed",
      detail: (error as NodeJS.ErrnoException).code === "ENOENT"
        ? `${spec.command} isn't installed on this computer.`
        : `${spec.command} couldn't be started.`,
    }));
    child.once("close", () => finish(because("It stopped before it connected.")));
    child.stdin.on("error", () => { /* it closed; "close" says why */ });
    child.stderr.on("data", (chunk) => stderr.append(chunk));
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      if (buffer.length > MAX_MESSAGE_BYTES) return finish({ status: "failed", detail: "It sent more than Cave can read." });
      for (let end = buffer.indexOf("\n"); end >= 0 && !settled; end = buffer.indexOf("\n")) {
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        if (!line) continue;
        let message: unknown;
        try {
          message = JSON.parse(line);
        } catch {
          continue; // Some servers print a greeting first.
        }
        if (message && typeof message === "object") receive(message);
      }
    });
    send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "coven-cave", version: "1" } } });
  });
}

/** A hosted server answers without a sign-in, or says it needs one. */
async function checkHosted(spec: McpServerSpec, deps: McpCheckDeps): Promise<McpCheck> {
  const check = await deps.probe(spec.url!);
  if (!check.reachable) return { status: "failed", detail: "Nothing answered at that link." };
  // The endpoint probe carries no key, so a refusal of a keyed server proves
  // only that it is there.
  if (/sign in/i.test(check.detail ?? "")) {
    return spec.headers
      ? { status: "connected", detail: "The server answered. Your key is checked on first use." }
      : { status: "sign-in", detail: "Sign in to finish." };
  }
  const code = /HTTP (\d+)/.exec(check.detail ?? "")?.[1];
  // 400 and 406 are how a live server refuses this small test.
  if (code && !["400", "406"].includes(code)) return { status: "failed", detail: `That link answered, but not as a connector (HTTP ${code}).` };
  return { status: "connected", detail: "Connected." };
}

export function checkMcpServer(spec: McpServerSpec, deps: McpCheckDeps = systemMcpCheckDeps): Promise<McpCheck> {
  return spec.url ? checkHosted(spec, deps) : checkLocal(spec, deps);
}
