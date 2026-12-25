/**
 * CovenCave slash command catalog — aligned with the Coven Code TUI
 * (see coven/crates/coven-cli/src/tui/chat/app.rs SLASH_COMMANDS and
 * tui/chat/render.rs help block). Aliases are first-class so a user can type
 * /h, /cls, /q, etc. and get the same behavior as the canonical command.
 */

import { SHORTCUT_GROUPS, neutralizeKeys } from "./keyboard-shortcuts.ts";

export type SlashCommand = {
  name: string;
  aliases?: string[];
  hint: string;
  description: string;
  argPlaceholder?: string;
  /** Section in the /help output. */
  section?: "chat" | "familiar" | "daemon" | "view" | "launch";
};

export const SLASH_COMMANDS: SlashCommand[] = [
  // Chat
  { name: "/help", aliases: ["/h"], hint: "show help", description: "Show available commands.", section: "chat" },
  { name: "/clear", aliases: ["/cls"], hint: "clear transcript", description: "Clear the local view (daemon session is untouched).", section: "chat" },
  { name: "/quit", aliases: ["/exit", "/q"], hint: "back to chats", description: "Close this chat and return to the chat list.", section: "chat" },
  { name: "/palette", hint: "open ⌘K", description: "Open the command palette.", section: "chat" },
  { name: "/shortcuts", aliases: ["/keys"], hint: "open ⌘/ sheet", description: "Open the keyboard shortcuts sheet.", section: "chat" },
  { name: "/new", hint: "new chat", description: "Start a fresh chat with the active familiar.", section: "chat" },
  { name: "/model", aliases: ["/m"], hint: "switch model", description: "Switch the active model — pass an id, use `default` to clear it, or pick from the menu; bare /model lists them.", argPlaceholder: "model", section: "chat" },
  { name: "/skill", hint: "run a skill", description: "Invoke a skill — pass a name or pick from the menu as you type.", argPlaceholder: "name", section: "chat" },
  { name: "/skills", hint: "browse skills", description: "Show every available skill to pick from.", section: "chat" },
  { name: "/prompt", aliases: ["/snippets"], hint: "insert a prompt", description: "Drop a starter prompt into the composer for editing.", argPlaceholder: "name", section: "chat" },
  { name: "/prompts", hint: "browse prompts", description: "Show every prompt template to pick from.", section: "chat" },
  { name: "/save", aliases: ["/link"], hint: "save links", description: "Save one or more links to the Research desk, auto-organized by kind.", argPlaceholder: "url…", section: "chat" },
  { name: "/research", hint: "start a research run", description: "Start a research run from this chat. It runs in the Research desk — which can open this conversation again — while you carry on here.", argPlaceholder: "what to research…", section: "chat" },
  { name: "/image", aliases: ["/img", "/imagine"], hint: "generate an image", description: "Generate an image inline in chat (provider set in Familiar Studio → Brain).", argPlaceholder: "describe an image…", section: "chat" },
  { name: "/diagram", hint: "design a diagram", description: "Start a guided diagram session and generate an accessible HTML/SVG artifact.", argPlaceholder: "what to diagram…", section: "chat" },
  { name: "/auto", aliases: ["/autopilot"], hint: "hands-off mission", description: "Run a mission autonomously: the familiar may ask a few clarifying questions up front, then works silently and only pings you on completion or when blocked. `/auto stop` ends one early, `/auto status` checks. Ends with a quick feedback questionnaire that shapes future missions.", argPlaceholder: "mission…", section: "chat" },

  // Familiar
  { name: "/familiar", aliases: ["/agent"], hint: "switch", description: "Open the familiar picker. Pass a name to switch directly.", argPlaceholder: "name", section: "familiar" },

  // Daemon / health
  { name: "/login", aliases: ["/signin"], hint: "sign in", description: "Sign in to the runtime this chat uses, such as Claude Code or Codex.", section: "daemon" },
  { name: "/doctor", hint: "setup checks", description: "Run `coven doctor` and print the result inline.", section: "daemon" },
  { name: "/daemon", hint: "daemon status", description: "Show `coven daemon status` inline.", section: "daemon" },

  // Sessions
  { name: "/sessions", hint: "all sessions", description: "Open all sessions across familiars and runtimes.", section: "view" },
  { name: "/attach", hint: "open session", description: "Open a specific daemon session by id.", argPlaceholder: "session-id", section: "view" },
  { name: "/tui", hint: "open in Coven Code", description: "Open the current session in the external Coven Code TUI.", section: "view" },
  { name: "/journal", hint: "Journal", description: "Open your familiars' journal (Memories → Journal).", section: "view" },
  { name: "/canvas", hint: "sketch a UI", description: "Generate a UI artifact inline in chat.", argPlaceholder: "describe a UI…", section: "view" },
  { name: "/board", hint: "Tasks", description: "Open the Tasks kanban and table view.", section: "view" },
  { name: "/chats", hint: "Chats", description: "Switch back to the Chats view.", section: "view" },
  { name: "/routines", aliases: ["/rituals"], hint: "Routines", description: "Open reminders and scheduled jobs.", section: "view" },
  { name: "/remind", hint: "new reminder", description: "Create a reminder. Try “/remind in 30m check the build”.", argPlaceholder: "when + text", section: "view" },

  { name: "/projects", hint: "Projects", description: "Open the project browser and file preview view.", section: "view" },
  { name: "/toggle-agent", hint: "\u2318\u21E7B", description: "Toggle the Familiar Chat side panel.", section: "view" },

  // Launch
  { name: "/run", hint: "run task", description: "Run a task through the active familiar's runtime.", argPlaceholder: "task…", section: "launch" },
  { name: "/codex", hint: "codex runtime", description: "Run a task through Codex regardless of active familiar.", argPlaceholder: "task…", section: "launch" },
  { name: "/claude", hint: "claude runtime", description: "Run a task through Claude regardless of active familiar.", argPlaceholder: "task…", section: "launch" },

];

/** Build a lookup that includes every name + every alias → canonical name. */
const CANONICAL_BY_NAME: Map<string, string> = (() => {
  const m = new Map<string, string>();
  for (const c of SLASH_COMMANDS) {
    m.set(c.name, c.name);
    for (const a of c.aliases ?? []) m.set(a, c.name);
  }
  return m;
})();

/**
 * Resolve a user-typed leading slash token to its canonical command name.
 * Returns null if the token doesn't match any known command or alias.
 */
export function canonicalize(token: string): string | null {
  if (!token.startsWith("/")) return null;
  return CANONICAL_BY_NAME.get(token) ?? null;
}

/** Split a submitted slash prompt without normalizing its argument body.
 *  Markdown and code blocks after the command must retain their line breaks. */
export function splitSlashCommandPrompt(prompt: string): { token: string; args: string } {
  const trimmed = prompt.trim();
  const separator = trimmed.search(/\s/);
  return separator < 0
    ? { token: trimmed, args: "" }
    : {
        token: trimmed.slice(0, separator),
        args: trimmed.slice(separator).trim(),
      };
}

/** Typeahead match — also matches aliases so `/h` autocompletes to /help. */
export function matchSlash(prefix: string): SlashCommand[] {
  if (!prefix.startsWith("/")) return [];
  const q = prefix.toLowerCase();
  return SLASH_COMMANDS.filter(
    (c) =>
      c.name.toLowerCase().startsWith(q) ||
      (c.aliases ?? []).some((a) => a.toLowerCase().startsWith(q)),
  );
}

export type InlineSlashInvocation = {
  start: number;
  caret: number;
  tokenEnd: number;
  input: string;
  commandToken: string;
};

/**
 * Find the slash invocation that owns the caret. A slash may begin the draft
 * or follow whitespace, which keeps URLs and path fragments from opening the
 * command menu while allowing commands after prose or on later lines.
 */
export function inlineSlashInvocation(
  text: string,
  caret: number,
): InlineSlashInvocation | null {
  const boundedCaret = Math.max(0, Math.min(caret, text.length));
  const beforeCaret = text.slice(0, boundedCaret);
  let start = beforeCaret.lastIndexOf("/");

  while (start >= 0) {
    if (start === 0 || /\s/.test(beforeCaret[start - 1] ?? "")) {
      const input = beforeCaret.slice(start);
      if (!input.includes("\n")) {
        const commandToken = input.split(/\s/, 1)[0] ?? "";
        let tokenEnd = start + commandToken.length;
        while (tokenEnd < text.length && !/\s/.test(text[tokenEnd] ?? "")) {
          tokenEnd += 1;
        }
        return { start, caret: boundedCaret, tokenEnd, input, commandToken };
      }
    }
    // lastIndexOf reads -1 as 0, so searching on from 0 would never end.
    if (start === 0) return null;
    start = beforeCaret.lastIndexOf("/", start - 1);
  }

  return null;
}

export function inlineSlashCommandPrompt(
  text: string,
  caret: number,
  command: string,
): string {
  const invocation = inlineSlashInvocation(text, caret);
  if (!invocation) return command;

  const args = invocation.input.slice(invocation.commandToken.length).trim();
  return args ? `${command} ${args}` : command;
}

export function replaceInlineSlashRange(
  text: string,
  start: number,
  end: number,
  replacement: string,
): { text: string; caret: number } {
  const safeStart = Math.max(0, Math.min(start, text.length));
  const safeEnd = Math.max(safeStart, Math.min(end, text.length));
  return {
    text: `${text.slice(0, safeStart)}${replacement}${text.slice(safeEnd)}`,
    caret: safeStart + replacement.length,
  };
}

/** Render a /help block grouped by section. */
export function formatHelp(): string {
  const sections: Record<string, string> = {
    chat: "Chat",
    familiar: "Familiars",
    daemon: "Daemon",
    view: "View / Sessions",
    launch: "Launch",
  };
  const lines: string[] = [];
  for (const [key, label] of Object.entries(sections)) {
    const items = SLASH_COMMANDS.filter((c) => c.section === key);
    if (items.length === 0) continue;
    lines.push(`${label}`);
    for (const c of items) {
      const names = [c.name, ...(c.aliases ?? [])].join(", ");
      const arg = c.argPlaceholder ? ` <${c.argPlaceholder}>` : "";
      lines.push(`  ${names}${arg} — ${c.description}`);
    }
    lines.push("");
  }
  // Keyboard shortcuts — sourced from the same catalog as the ⌘/ sheet
  // (src/lib/keyboard-shortcuts.ts). /help is rendered as plain transcript
  // text with no platform detection, so use neutral Cmd/Ctrl labels.
  lines.push("Keyboard");
  for (const group of SHORTCUT_GROUPS) {
    lines.push(`  ${group.label}`);
    for (const entry of group.entries) {
      lines.push(`    ${neutralizeKeys(entry.keys)} — ${entry.description}`);
    }
  }
  lines.push("");
  lines.push("Press Cmd/Ctrl+/ (or ? outside an input) to open the keyboard shortcuts sheet.");
  return lines.join("\n").trim();
}
