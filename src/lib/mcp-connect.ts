/**
 * What a person can paste to add a connector (an MCP server), and how it is
 * written for each runtime (#7172). Pure, so the dialog and the server agree.
 */

export type McpServerSpec = {
  name: string;
  /** Runs on this computer when set; otherwise `url` is a hosted server. */
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  transport?: "http" | "sse";
  headers?: Record<string, string>;
};

export type McpRuntime = "claude" | "codex" | "copilot";

export const MCP_RUNTIME_NAMES: Record<McpRuntime, string> = {
  claude: "Claude",
  codex: "Codex",
  copilot: "Copilot",
};

/** The runtime whose own settings Cave can change, or null for the others. */
export function mcpRuntimeFor(harnessId: string | null | undefined): McpRuntime | null {
  const id = harnessId?.trim().toLowerCase() ?? "";
  if (id === "claude" || id === "copilot") return id;
  // The local-model harnesses run the same Codex, with the same settings.
  return id === "codex" || id === "codex-ollama" || id === "codex-lmstudio" ? "codex" : null;
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
const HEADER = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;
const PLACEHOLDER = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/** Split a command the way a shell does, without running or expanding anything.
 *  Null when a quote is never closed. */
export function splitCommandLine(text: string): string[] | null {
  const words: string[] = [];
  let word = "";
  let started = false;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (quote) {
      if (char === quote) quote = null;
      else if (char === "\\" && quote === '"' && (text[i + 1] === '"' || text[i + 1] === "\\")) word += text[++i];
      else word += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (char === "\\" && /[\s"'\\]/.test(text[i + 1] ?? "")) {
      // A backslash before a letter stays: it is a Windows path. Before a line
      // break it continues the command.
      const next = text[++i]!;
      if (next === "\r" && text[i + 1] === "\n") i += 1;
      else if (next !== "\n") {
        word += next;
        started = true;
      }
    } else if (/\s/.test(char)) {
      if (started || word) words.push(word);
      word = "";
      started = false;
    } else word += char;
  }
  if (quote) return null;
  if (started || word) words.push(word);
  return words;
}

const strings = (value: unknown): Record<string, string> | undefined => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const entries = Object.entries(value).filter(([, item]) => ["string", "number", "boolean"].includes(typeof item));
  return entries.length ? Object.fromEntries(entries.map(([key, item]) => [key, String(item)])) : undefined;
};

/** One server as runtimes and vendors write it: `{ command, args, env }` or `{ url }`. */
export function specFromEntry(name: string, entry: unknown): McpServerSpec | null {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const raw = entry as Record<string, unknown>;
  const url = [raw.url, raw.serverUrl, raw.httpUrl].find((value) => typeof value === "string") as string | undefined;
  if (url) {
    const headers = strings(raw.headers) ?? strings(raw.http_headers);
    return { name, url, transport: raw.type === "sse" ? "sse" : "http", ...(headers ? { headers } : {}) };
  }
  if (typeof raw.command !== "string" || !raw.command.trim()) return null;
  const env = strings(raw.env);
  return {
    name,
    command: raw.command.trim(),
    args: Array.isArray(raw.args) ? raw.args.map(String) : [],
    ...(env ? { env } : {}),
  };
}

/** A short name from a link or command: `mcp.linear.app` is `linear`, and
 *  `uvx --from elevenlabs-mcp==0.12.2 elevenlabs-mcp` is `elevenlabs`. */
function suggestServerName(spec: Omit<McpServerSpec, "name">): string {
  let base = "";
  if (spec.url) {
    try {
      const host = new URL(spec.url).hostname.split(".").filter((part) => !["mcp", "www", "api", "docs"].includes(part));
      base = host.length > 1 ? host[host.length - 2]! : host[0] ?? "";
    } catch {
      /* still being typed */
    }
  } else {
    const named = (spec.args ?? []).filter((word) => word && !word.startsWith("-") && !/[=\s$]/.test(word) && !/^\d/.test(word));
    const best = named.find((word) => /mcp|server/i.test(word)) ?? named[0] ?? spec.command ?? "";
    // Without the version, tag and file ending; `@playwright/mcp` is `playwright`.
    const parts = best.replace(/(.)@[^/]*$/, "$1").replace(/:[\w.-]+$/, "").replace(/\.(?:[mc]?js|ts|py|exe)$/i, "")
      .split(/[\\/]/).filter(Boolean);
    const last = parts.at(-1) ?? "";
    base = /^(?:mcp|server)$/i.test(last) && parts.length > 1 ? parts.at(-2)! : last;
  }
  return base.replace(/^@/, "")
    .replace(/^(?:mcp-)?server-|^mcp-/i, "").replace(/-(?:mcp-server|mcp|server)$/i, "")
    .replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^[-_]+|[-_]+$/g, "").toLowerCase().slice(0, 64);
}

export type ParsedServerInput = { spec: McpServerSpec; error?: undefined } | { spec?: undefined; error: string };

const INCOMPLETE = "That setup code isn't complete. Copy all of it and paste again.";

/** `claude mcp add …`, `codex mcp add …` and the like, as vendors print them. */
function fromAddCommand(words: string[]): ParsedServerInput | null {
  if (words[1] !== "mcp" || !/^(?:claude|codex|copilot|grok|gemini)$/.test(words[0] ?? "") || !/^add(?:-json)?$/.test(words[2] ?? "")) return null;
  const rest = words.slice(3);
  const env: Record<string, string> = {};
  const headers: Record<string, string> = {};
  const plain: string[] = [];
  let url: string | undefined;
  let transport: "http" | "sse" = "http";
  for (let i = 0; i < rest.length; i += 1) {
    const word = rest[i]!;
    // Everything after the name and its command belongs to the server.
    if (word === "--") {
      plain.push(...rest.slice(i + 1));
      break;
    }
    if (plain.length >= 2 && !/^https?:/i.test(plain[1]!)) {
      plain.push(...rest.slice(i));
      break;
    }
    if (!word.startsWith("-")) {
      plain.push(word);
      continue;
    }
    const inline = word.startsWith("--") && word.includes("=") ? word.indexOf("=") : -1;
    const flag = inline < 0 ? word : word.slice(0, inline);
    const value = inline < 0 ? rest[++i] ?? "" : word.slice(inline + 1);
    if (flag === "-e" || flag === "--env") env[value.slice(0, value.indexOf("="))] = value.slice(value.indexOf("=") + 1);
    else if (flag === "-H" || flag === "--header") headers[value.slice(0, value.indexOf(":")).trim()] = value.slice(value.indexOf(":") + 1).trim();
    else if (flag === "--url") url = value;
    else if (flag === "-t" || flag === "--transport") transport = value === "sse" ? "sse" : "http";
    else if (flag !== "-s" && flag !== "--scope") {
      return { error: `Cave doesn't know the ${flag} option. Paste the link or command on its own.` };
    }
  }
  const [name = "", first, ...args] = plain;
  if (words[2] === "add-json") {
    try {
      const spec = specFromEntry(name, JSON.parse(first ?? ""));
      if (spec) return { spec };
    } catch {
      /* said below */
    }
    return { error: INCOMPLETE };
  }
  const link = url ?? (first && /^https?:\/\//i.test(first) ? first : undefined);
  if (link) return { spec: { name, url: link, transport, ...(Object.keys(headers).length ? { headers } : {}) } };
  if (!first) return { error: "That command is missing the server to run." };
  return { spec: { name, command: first, args, ...(Object.keys(env).length ? { env } : {}) } };
}

function fromSetupCode(input: string): ParsedServerInput {
  let parsed: unknown;
  // The second shape is a fragment copied out of a larger file.
  for (const candidate of [input, `{${input.replace(/,\s*$/, "")}}`]) {
    try {
      parsed = JSON.parse(candidate);
      break;
    } catch {
      /* try the next shape */
    }
  }
  if (!parsed || typeof parsed !== "object") return { error: INCOMPLETE };
  const object = parsed as Record<string, unknown>;
  const alone = specFromEntry("", object);
  if (alone) return { spec: { ...alone, name: suggestServerName(alone) } };
  const group = [object.mcpServers, object.servers, (object.mcp as Record<string, unknown> | undefined)?.servers, object]
    .find((value) => value && typeof value === "object") as Record<string, unknown>;
  const found = Object.entries(group).flatMap(([name, entry]) => specFromEntry(name, entry) ?? []);
  if (found.length > 1) return { error: `That has ${found.length} servers in it. Paste one at a time.` };
  return found[0] ? { spec: found[0] } : { error: "There's no server in that setup code." };
}

/** Read whatever was pasted: a link, a command, a vendor's `mcp add` line, or
 *  the JSON block from its docs. Nothing is run or looked up. */
export function parseServerInput(text: string): ParsedServerInput {
  const input = text.trim().replace(/^```[a-z]*\s*|\s*```$/g, "").trim();
  if (!input) return { error: "Paste a link, a command or setup code." };
  if (/^[{"]/.test(input)) return fromSetupCode(input);
  if (/^https?:\/\//i.test(input)) {
    if (!URL.canParse(input) || /\s/.test(input)) return { error: "That link isn't complete." };
    const spec = { url: input, transport: /\/sse\/?$/.test(new URL(input).pathname) ? "sse" as const : "http" as const };
    return { spec: { name: suggestServerName(spec), ...spec } };
  }
  const words = splitCommandLine(input.replace(/^\$\s+/, ""));
  if (!words) return { error: "A quote in that command is never closed." };
  const added = fromAddCommand(words);
  if (added) return added;
  // `KEY=value command` sets a variable for that command.
  const env: Record<string, string> = {};
  while (words.length > 1 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]!)) {
    const word = words.shift()!;
    env[word.slice(0, word.indexOf("="))] = word.slice(word.indexOf("=") + 1);
  }
  const spec = { command: words[0]!, args: words.slice(1), ...(Object.keys(env).length ? { env } : {}) };
  return { spec: { name: suggestServerName(spec), ...spec } };
}

const FILLER = /^<.*>$|^(?:your|insert|my|xxx)[-_ a-z0-9]*$|^\.{3}$|^…$/i;

/** Values a person still has to supply: `${NAME}` anywhere, an empty variable,
 *  or one that still holds the docs' own filler. */
export function missingValues(spec: McpServerSpec): string[] {
  const names = new Set<string>();
  const texts = [spec.url, spec.command, ...(spec.args ?? []), ...Object.values(spec.env ?? {}), ...Object.values(spec.headers ?? {})];
  for (const text of texts) for (const match of text?.matchAll(PLACEHOLDER) ?? []) names.add(match[1]!);
  for (const [key, value] of Object.entries(spec.env ?? {})) {
    if (!value.trim() || FILLER.test(value.trim())) names.add(key);
  }
  return [...names];
}

/** The spec with those values in place. A value is only ever text. */
export function withValues(spec: McpServerSpec, values: Record<string, string>): McpServerSpec {
  const given = (key: string) => (Object.hasOwn(values, key) ? values[key]!.trim() : "");
  const fill = (text: string) => text.replace(PLACEHOLDER, (whole, key: string) => given(key) || whole);
  const each = (record: Record<string, string> | undefined, fillEmpty = false) => record && Object.fromEntries(
    Object.entries(record).map(([key, value]) => [
      key,
      fillEmpty && given(key) && (!value.trim() || FILLER.test(value.trim())) ? given(key) : fill(value),
    ]),
  );
  const env = each(spec.env, true);
  const headers = each(spec.headers);
  return {
    ...spec,
    ...(spec.url ? { url: fill(spec.url) } : {}),
    ...(spec.args ? { args: spec.args.map(fill) } : {}),
    ...(env ? { env } : {}),
    ...(headers ? { headers } : {}),
  };
}

/** Why this can't be connected as it stands, in words, or null. */
export function serverSpecProblem(spec: McpServerSpec): string | null {
  if (!spec.name.trim()) return "Give it a name.";
  if (!NAME.test(spec.name)) return "Use letters, numbers, hyphens or underscores for the name.";
  if (Boolean(spec.url) === Boolean(spec.command)) return "Paste a link, a command or setup code.";
  const missing = missingValues(spec);
  if (missing.length) return `Add ${missing.join(", ")}.`;
  if (spec.url) {
    if (!URL.canParse(spec.url) || !/^https?:$/.test(new URL(spec.url).protocol)) return "That link isn't complete.";
    if (new URL(spec.url).username) return "Remove the sign-in details from the link.";
  }
  if (Object.keys(spec.env ?? {}).some((key) => !KEY.test(key))) return "A variable name can only use letters, numbers and underscores.";
  if (Object.keys(spec.headers ?? {}).some((key) => !HEADER.test(key))) return "A header name has a character it can't use.";
  const texts = [spec.url, spec.command, ...(spec.args ?? []), ...Object.values(spec.env ?? {}), ...Object.values(spec.headers ?? {})];
  return texts.some((text) => text !== undefined && CONTROL.test(text)) ? "A value has a line break in it. Paste it again on one line." : null;
}

/** Whether saving this means handing over something private. */
export function hasPrivateValues(spec: McpServerSpec): boolean {
  return Object.keys(spec.env ?? {}).length > 0 || Object.keys(spec.headers ?? {}).length > 0;
}

/** The entry in the shape Claude and Copilot save. */
export function serverEntry(spec: McpServerSpec): Record<string, unknown> {
  return spec.url
    ? { type: spec.transport ?? "http", url: spec.url, ...(spec.headers ? { headers: spec.headers } : {}) }
    : { type: "stdio", command: spec.command, args: spec.args ?? [], ...(spec.env ? { env: spec.env } : {}) };
}

/** The entry in the shape Codex saves. */
export function codexEntry(spec: McpServerSpec): Record<string, unknown> {
  return spec.url
    ? { url: spec.url, ...(spec.headers ? { http_headers: spec.headers } : {}) }
    : { command: spec.command, args: spec.args ?? [], ...(spec.env ? { env: spec.env } : {}) };
}

/** Setup text for a runtime Cave can't change itself, in that runtime's format. */
export function serverSetupText(harnessId: string, spec: McpServerSpec): { text: string; file: string | null } {
  const runtime = mcpRuntimeFor(harnessId);
  if (runtime !== "codex" && harnessId !== "grok") {
    const file = runtime === "claude" ? "~/.claude.json" : runtime === "copilot" ? "~/.copilot/mcp-config.json" : null;
    return { text: JSON.stringify({ mcpServers: { [spec.name]: serverEntry(spec) } }, null, 2), file };
  }
  // JSON strings are valid TOML strings once DEL is escaped too.
  const quote = (value: string) => JSON.stringify(value).replaceAll("\u007f", "\\u007f");
  const lines = [`[mcp_servers.${quote(spec.name)}]`];
  for (const [key, value] of Object.entries(codexEntry(spec))) {
    if (typeof value === "string") lines.push(`${key} = ${quote(value)}`);
    else if (Array.isArray(value)) lines.push(`${key} = [${value.map(quote).join(", ")}]`);
    else {
      const pairs = Object.entries(value as Record<string, string>).map(([name, item]) => `${quote(name)} = ${quote(item)}`);
      lines.push(`${key} = { ${pairs.join(", ")} }`);
    }
  }
  return { text: lines.join("\n"), file: runtime === "codex" ? "~/.codex/config.toml" : "~/.grok/config.toml" };
}
