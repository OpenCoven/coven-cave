// Maps a tool name to a stable visual identity (category + icon) so tool-use
// rows in the chat can be color-coded for quick visual inspection. Pure and
// unit-tested; the colors themselves live in cave-chat.css keyed by the
// `data-tool-category` attribute this drives.

import type { IconName } from "@/lib/icon";

export type ToolCategory =
  | "shell"
  | "read"
  | "search"
  | "edit"
  | "agent"
  | "web"
  | "task"
  | "mcp"
  | "other";

export type ToolVisual = { category: ToolCategory; icon: IconName };

const ICON_BY_CATEGORY: Record<ToolCategory, IconName> = {
  shell: "ph:terminal-window",
  read: "ph:file-text",
  search: "ph:magnifying-glass",
  edit: "ph:pencil-simple",
  agent: "ph:robot",
  web: "ph:globe",
  task: "ph:kanban",
  mcp: "ph:plug",
  other: "ph:wrench",
};

/** Namespaces a runtime puts before its own built-in tools. */
const BUILT_IN_NAMESPACE = /^(?:functions|default_api|multi_tool_use|container)[.:]/i;

/** A tool's own name, without its runtime's built-in namespace. */
export function bareToolName(name: string): string {
  return (name || "").trim().replace(BUILT_IN_NAMESPACE, "");
}

/** The MCP server and tool behind a call: `mcp__github__list_runs` in most
 *  runtimes, `github.list_runs` or `github:list_runs` in Codex. */
export function mcpToolName(name: string): { server: string; tool: string } | null {
  const bare = bareToolName(name);
  const prefixed = /^mcp_{1,2}(.+)$/i.exec(bare);
  if (prefixed) {
    const [server = "", ...tool] = prefixed[1]!.split("__");
    return server.trim() ? { server: server.trim(), tool: tool.join("__") } : null;
  }
  const dotted = /^([A-Za-z][\w-]*)[.:]([A-Za-z][\w./-]*)$/.exec(bare);
  return dotted ? { server: dotted[1]!, tool: dotted[2]! } : null;
}

/** Classify a tool by name into a coarse, color-coded category. */
export function toolCategory(name: string): ToolCategory {
  const n = bareToolName(name).toLowerCase();
  if (!n) return "other";

  // MCP tools are namespaced by server — group them together.
  if (n.startsWith("mcp_") || mcpToolName(n)) return "mcp";

  // Order matters: more specific buckets win before the broad ones.
  if (/(todo|task(create|update|list|get|output|stop)|cron|schedule|reminder)/.test(n)) return "task";
  if (/(notebook.?exec|write.?stdin)/.test(n)) return "shell";
  if (/subagent/.test(n)) return "agent";
  if (/(edit|write|(str|search|file).?replace|replace.?file|notebook|apply.?patch|create.?file|file.?change|(delete|remove|move|rename).?file)/.test(n)
    || n === "patch" || n === "create") return "edit";
  if (/(bash|shell|terminal|exec|command|run.?command)/.test(n)) return "shell";
  if (/(web|fetch|http|url|browse|crawl|google)/.test(n)) return "web";
  if (/(grep|glob|search|ripgrep|find|locate|toolsearch)/.test(n)) return "search";
  if (/(^|_)(read|view|cat|open|ls|list.?dir|list.?files|file.?read)/.test(n) || n === "list") return "read";
  if (/(agent|task|dispatch|subagent|spawn|fork|workflow)/.test(n)) return "agent";

  return "other";
}

/** Full visual identity (category + icon) for a tool name. */
export function toolVisual(name: string): ToolVisual {
  const category = toolCategory(name);
  return { category, icon: ICON_BY_CATEGORY[category] };
}
