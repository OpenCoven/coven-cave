/**
 * Connect, list, sign in to and remove a runtime's own MCP servers (#7172).
 *
 * Every change goes through the runtime's own command, so its settings file
 * keeps the runtime's format and nothing else in it moves. Keys never travel on
 * a command line, where other programs can read them: Claude takes the entry on
 * stdin and Codex over its app-server protocol. Copilot has no private way in,
 * so a server that needs a key is left for the person to add themselves.
 */
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { codexLaunchCommand } from "../codex-bin.ts";
import { resolveCopilotLaunchCommand } from "../copilot-bin.ts";
import { covenSpawnEnvAsync, windowsShimLaunchCommandForBinary } from "../coven-bin.ts";
import {
  codexEntry,
  hasPrivateValues,
  serverEntry,
  specFromEntry,
  type McpRuntime,
  type McpServerSpec,
} from "../mcp-connect.ts";
import { BoundedProcessOutput, terminateProcessTree } from "../process-execution.ts";
import { redactSecretText } from "../secret-redaction.ts";

/** A connected server as the client sees it. Names of keys, never their values. */
export type ConnectedServer = {
  name: string;
  transport: "stdio" | "http" | "sse";
  /** The command or link, with anything that looks like a secret removed. */
  target: string;
  enabled: boolean;
  /** Hosted servers only, when the runtime says. */
  signIn?: "done" | "needed";
};

export class McpRuntimeError extends Error {
  readonly code: "unsupported" | "exists" | "missing" | "unavailable" | "private" | "failed" | "timeout";
  constructor(code: McpRuntimeError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

type Launch = { command: string; fixedArgs: readonly string[] };
type RunResult = { code: number | null; stdout: string; stderr: string; timedOut: boolean };
export type McpRuntimeDeps = {
  env: () => Promise<NodeJS.ProcessEnv>;
  launch: (runtime: McpRuntime, env: NodeJS.ProcessEnv) => Promise<Launch>;
  run: (launch: Launch, args: string[], options: { env: NodeJS.ProcessEnv; input?: string; until?: RegExp; timeoutMs: number }) => Promise<RunResult>;
  readText: (file: string) => Promise<string>;
};

const COMMAND_TIMEOUT_MS = 20_000;
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
const LABEL: Record<McpRuntime, string> = { claude: "Claude Code", codex: "Codex", copilot: "Copilot" };

/** Never through a shell: an npm `.cmd` shim is resolved to the program it starts. */
async function claudeLaunch(env: NodeJS.ProcessEnv): Promise<Launch> {
  if (process.platform !== "win32") return { command: "claude", fixedArgs: [] };
  const { access } = await import("node:fs/promises");
  for (const directory of (env.PATH ?? env.Path ?? "").split(";").filter((entry) => path.isAbsolute(entry))) {
    for (const name of ["claude.exe", "claude.cmd"]) {
      const candidate = path.join(/* turbopackIgnore: true */ directory, name);
      try {
        await access(/* turbopackIgnore: true */ candidate);
      } catch {
        continue;
      }
      const launch = windowsShimLaunchCommandForBinary(candidate);
      if (!launch.unresolvedWindowsShim) return launch;
    }
  }
  throw new McpRuntimeError("unavailable", "Claude Code isn't installed on this computer.");
}

export const systemMcpRuntimeDeps: McpRuntimeDeps = {
  env: () => covenSpawnEnvAsync(),
  async launch(runtime, env) {
    if (runtime === "claude") return claudeLaunch(env);
    try {
      const launch = runtime === "codex" ? codexLaunchCommand() : await resolveCopilotLaunchCommand("copilot", { env });
      if (!launch.unresolvedWindowsShim) return launch;
    } catch {
      /* said below */
    }
    throw new McpRuntimeError("unavailable", `${LABEL[runtime]} isn't installed on this computer.`);
  },
  run: (launch, args, { env, input, until, timeoutMs }) => new Promise((resolve, reject) => {
    const child = spawn(/* turbopackIgnore: true */ launch.command, [...launch.fixedArgs, ...args], {
      // A neutral folder: nothing in a project can add to what this reads.
      cwd: homedir(),
      env,
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    const stdout = new BoundedProcessOutput(512 * 1024, { redact: false });
    const stderr = new BoundedProcessOutput(16 * 1024);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      void terminateProcessTree(child);
    }, timeoutMs);
    let tail = "";
    child.stdout.on("data", (chunk) => {
      stdout.append(chunk);
      if (!until) return;
      // Codex drops an unanswered request when its input closes, so that waits
      // for the answer.
      tail = (tail + String(chunk)).slice(-64 * 1024);
      if (until.test(tail)) child.stdin.end();
    });
    child.stderr.on("data", (chunk) => stderr.append(chunk));
    child.stdin.on("error", () => { /* it left without reading; its exit says why */ });
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout: stdout.text(), stderr: stderr.text(), timedOut });
    });
    if (until) child.stdin.write(input ?? "");
    else child.stdin.end(input ?? "");
  }),
  readText: (file) => readFile(/* turbopackIgnore: true */ file, "utf8"),
};

async function runtimeCommand(
  runtime: McpRuntime,
  args: string[],
  deps: McpRuntimeDeps,
  options: { input?: string; until?: RegExp; timeoutMs?: number } = {},
): Promise<RunResult> {
  const env = await deps.env();
  let result: RunResult;
  try {
    const launch = await deps.launch(runtime, env);
    result = await deps.run(launch, args, { env, input: options.input, until: options.until, timeoutMs: options.timeoutMs ?? COMMAND_TIMEOUT_MS });
  } catch (error) {
    if (error instanceof McpRuntimeError) throw error;
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new McpRuntimeError("unavailable", `${LABEL[runtime]} isn't installed on this computer.`);
    }
    throw new McpRuntimeError("failed", `${LABEL[runtime]} couldn't be started.`);
  }
  if (result.timedOut) throw new McpRuntimeError("timeout", `${LABEL[runtime]} took too long to answer. Try again.`);
  return result;
}

/** The runtime's own words for a refusal, on one line and without secrets. */
function refusal(runtime: McpRuntime, result: RunResult): McpRuntimeError {
  const said = redactSecretText(result.stderr.trim() || result.stdout.trim());
  if (/already exists/i.test(said)) return new McpRuntimeError("exists", "There's already a connector with that name.");
  if (/^No MCP server|not found|No server/im.test(said)) return new McpRuntimeError("missing", "That connector is already gone.");
  const line = said.split("\n").map((part) => part.trim()).find(Boolean)?.replace(/^error:\s*/i, "").slice(0, 240);
  return new McpRuntimeError("failed", line ? `${LABEL[runtime]} said: ${line}` : `${LABEL[runtime]} couldn't do that.`);
}

// ── Reading ──────────────────────────────────────────────────────────────────

const settingsFile = (runtime: "claude" | "copilot", env: NodeJS.ProcessEnv): string => runtime === "claude"
  ? path.join(/* turbopackIgnore: true */ env.CLAUDE_CONFIG_DIR || homedir(), ".claude.json")
  : path.join(/* turbopackIgnore: true */ env.COPILOT_HOME || path.join(/* turbopackIgnore: true */ homedir(), ".copilot"), "mcp-config.json");

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

type SavedServer = { spec: McpServerSpec; entry: Record<string, unknown>; enabled: boolean; signIn?: "done" | "needed" };

/** The servers saved for every folder, with their values. Never leaves the server. */
async function savedServers(runtime: McpRuntime, deps: McpRuntimeDeps): Promise<SavedServer[]> {
  if (runtime === "codex") {
    const result = await runtimeCommand("codex", ["mcp", "list", "--json"], deps);
    if (result.code !== 0) throw refusal("codex", result);
    let rows: unknown;
    try {
      rows = JSON.parse(result.stdout);
    } catch {
      throw new McpRuntimeError("failed", "Codex's list of connectors couldn't be read.");
    }
    return (Array.isArray(rows) ? rows : []).flatMap((row) => {
      if (!isRecord(row) || typeof row.name !== "string" || !isRecord(row.transport)) return [];
      const spec = specFromEntry(row.name, row.transport);
      if (!spec) return [];
      const signIn = row.auth_status === "not_logged_in" ? "needed" as const
        : row.auth_status === "o_auth" || row.auth_status === "bearer_token" ? "done" as const : undefined;
      return [{ spec, entry: row.transport, enabled: row.enabled !== false, ...(spec.url && signIn ? { signIn } : {}) }];
    });
  }
  let text: string;
  try {
    text = await deps.readText(settingsFile(runtime, await deps.env()));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new McpRuntimeError("failed", `${LABEL[runtime]}'s settings couldn't be read.`);
  }
  let servers: unknown;
  try {
    servers = (JSON.parse(text) as Record<string, unknown>).mcpServers;
  } catch {
    throw new McpRuntimeError("failed", `${LABEL[runtime]}'s settings file has a mistake in it, so Cave left it alone.`);
  }
  return Object.entries(isRecord(servers) ? servers : {}).flatMap(([name, entry]) => {
    const spec = isRecord(entry) ? specFromEntry(name, entry) : null;
    return spec ? [{ spec, entry: entry as Record<string, unknown>, enabled: (entry as { disabled?: unknown }).disabled !== true }] : [];
  });
}

const shown = (spec: McpServerSpec): string => {
  if (!spec.url) return redactSecretText([spec.command, ...(spec.args ?? [])].join(" "));
  // A key can sit in a link's query, so only the address is shown.
  try {
    const url = new URL(spec.url);
    return redactSecretText(`${url.origin}${url.pathname === "/" ? "" : url.pathname}`);
  } catch {
    return "";
  }
};

export async function listConnectedServers(runtime: McpRuntime, deps: McpRuntimeDeps = systemMcpRuntimeDeps): Promise<ConnectedServer[]> {
  return (await savedServers(runtime, deps))
    .map(({ spec, enabled, signIn }): ConnectedServer => ({
      name: spec.name,
      transport: spec.url ? spec.transport ?? "http" : "stdio",
      target: shown(spec),
      enabled,
      ...(signIn ? { signIn } : {}),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The saved server, values and all, for a check run on this computer. */
export async function savedServerSpec(runtime: McpRuntime, name: string, deps: McpRuntimeDeps = systemMcpRuntimeDeps): Promise<McpServerSpec | null> {
  return (await savedServers(runtime, deps)).find((server) => server.spec.name === name)?.spec ?? null;
}

// ── Changing ─────────────────────────────────────────────────────────────────

/** One write over Codex's app-server protocol, so no value reaches a command line. */
async function writeCodexServer(name: string, value: Record<string, unknown> | null, deps: McpRuntimeDeps): Promise<void> {
  const messages = [
    { id: 1, method: "initialize", params: { clientInfo: { name: "coven-cave", version: "1" } } },
    { method: "initialized" },
    { id: 2, method: "config/value/write", params: { keyPath: `mcp_servers.${name}`, value, mergeStrategy: "replace" } },
  ];
  const result = await runtimeCommand("codex", ["app-server", "--stdio"], deps, {
    input: messages.map((message) => `${JSON.stringify(message)}\n`).join(""),
    until: /"id":2[,}].*\n/,
  });
  for (const line of result.stdout.split("\n")) {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(message) || message.id !== 2) continue;
    if (isRecord(message.result)) return;
    const said = isRecord(message.error) && typeof message.error.message === "string" ? message.error.message : "";
    throw refusal("codex", { ...result, stdout: "", stderr: said });
  }
  throw new McpRuntimeError("failed", "Codex didn't confirm the change. Update Codex, then try again.");
}

async function addServer(runtime: McpRuntime, name: string, entry: Record<string, unknown>, spec: McpServerSpec, deps: McpRuntimeDeps) {
  if (runtime === "codex") return writeCodexServer(name, entry, deps);
  let result: RunResult;
  if (runtime === "claude") {
    const json = JSON.stringify(entry);
    result = hasPrivateValues(spec)
      ? await runtimeCommand("claude", ["mcp", "add-json", "--scope", "user", name, "-"], deps, { input: json })
      : await runtimeCommand("claude", ["mcp", "add-json", "--scope", "user", name, json], deps);
  } else {
    result = await runtimeCommand("copilot", spec.url
      ? ["mcp", "add", "--transport", spec.transport ?? "http", name, spec.url]
      : ["mcp", "add", name, "--", spec.command!, ...(spec.args ?? [])], deps);
  }
  if (result.code !== 0) throw refusal(runtime, result);
}

/** Whether a key-bearing server can be saved without showing the key. */
export const canSavePrivately = (runtime: McpRuntime): boolean => runtime !== "copilot";

/** Why this runtime can't take this server from Cave, before anything is tried. */
export function connectRefusal(runtime: McpRuntime, spec: McpServerSpec): McpRuntimeError | null {
  if (hasPrivateValues(spec) && !canSavePrivately(runtime)) {
    return new McpRuntimeError("private", `${LABEL[runtime]} can't take a key privately from Cave. Copy the setup and add it yourself.`);
  }
  if (runtime === "codex" && spec.transport === "sse") {
    return new McpRuntimeError("unsupported", "Codex can't use this older kind of link. Look for one that ends in /mcp.");
  }
  return null;
}

/**
 * Save a server for every familiar on this runtime. An existing one with the
 * same name is only replaced when asked, and is put back if the new one fails.
 */
export async function connectServer(
  runtime: McpRuntime,
  spec: McpServerSpec,
  options: { replace?: boolean } = {},
  deps: McpRuntimeDeps = systemMcpRuntimeDeps,
): Promise<void> {
  const refused = connectRefusal(runtime, spec);
  if (refused) throw refused;
  const before = (await savedServers(runtime, deps)).find((server) => server.spec.name === spec.name);
  if (before && !options.replace) throw new McpRuntimeError("exists", "There's already a connector with that name.");
  const entry = runtime === "codex" ? codexEntry(spec) : serverEntry(spec);
  // Codex replaces in one step. The others have to remove the old one first.
  if (!before || runtime === "codex") return addServer(runtime, spec.name, entry, spec, deps);
  if (hasPrivateValues(before.spec) && !canSavePrivately(runtime)) {
    throw new McpRuntimeError("private", `${LABEL[runtime]} can't take a key privately from Cave. Copy the setup and add it yourself.`);
  }
  await removeServer(runtime, spec.name, deps);
  try {
    await addServer(runtime, spec.name, entry, spec, deps);
  } catch (error) {
    await addServer(runtime, spec.name, before.entry, before.spec, deps).catch(() => {
      throw new McpRuntimeError("failed", "The new connector couldn't be saved, and the old one couldn't be put back. Connect it again.");
    });
    throw error;
  }
}

export async function removeServer(runtime: McpRuntime, name: string, deps: McpRuntimeDeps = systemMcpRuntimeDeps): Promise<void> {
  const args = runtime === "claude" ? ["mcp", "remove", "--scope", "user", name] : ["mcp", "remove", name];
  const result = await runtimeCommand(runtime, args, deps);
  if (result.code !== 0) throw refusal(runtime, result);
}

/** Opens the service's own sign-in page in the browser and waits for it. */
export async function signInToServer(runtime: McpRuntime, name: string, deps: McpRuntimeDeps = systemMcpRuntimeDeps): Promise<void> {
  if (runtime === "copilot") {
    throw new McpRuntimeError("failed", "Copilot asks you to sign in the first time it uses this connector.");
  }
  const result = await runtimeCommand(runtime, ["mcp", "login", name], deps, { timeoutMs: SIGN_IN_TIMEOUT_MS });
  if (result.code !== 0) throw refusal(runtime, result);
}
