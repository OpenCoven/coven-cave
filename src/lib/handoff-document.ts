import { readerOutline } from "./reader-outline.ts";

// The standard shape of a familiar handoff, read off the document's own
// Markdown. Familiars are taught this outline (coven-marker-directive.ts);
// the reader uses it for the key-facts panel and the advisory readiness
// check, and the send dialog wraps the exact document in one standard brief.
//
// Dependency-free so it is unit-testable with bare node.

export type HandoffSectionKey =
  | "goal"
  | "state"
  | "decisions"
  | "paths"
  | "verification"
  | "blockers"
  | "next";

export type HandoffSectionSpec = {
  key: HandoffSectionKey;
  label: string;
  /** Required sections must be present for the handoff to read as ready. */
  importance: "required" | "recommended" | "optional";
  /** Lowercased heading phrasings that count as this section. */
  aliases: readonly string[];
};

/** Standard outline, in the order familiars are taught to write it. */
export const HANDOFF_SECTIONS: readonly HandoffSectionSpec[] = [
  {
    key: "goal",
    label: "Goal",
    importance: "recommended",
    aliases: ["goal", "goals", "objective", "purpose", "outcome", "summary", "context", "background", "why", "intent", "scope"],
  },
  {
    key: "state",
    label: "Current state",
    importance: "required",
    aliases: ["current state", "state", "status", "where things stand", "progress", "done so far", "what's done", "what is done", "completed", "work done"],
  },
  {
    key: "decisions",
    label: "Decisions",
    importance: "optional",
    aliases: ["decisions", "decisions made", "key decisions", "constraints", "approach", "design"],
  },
  {
    key: "paths",
    label: "Changed paths",
    importance: "optional",
    aliases: ["changed paths", "changed files", "files", "files changed", "touched files", "paths", "changes", "code", "where to look"],
  },
  {
    key: "verification",
    label: "Verification",
    importance: "recommended",
    aliases: ["verification", "verify", "tests", "testing", "evidence", "checks", "validation", "how to verify"],
  },
  {
    key: "blockers",
    label: "Blockers",
    importance: "optional",
    aliases: ["blockers", "blocked", "risks", "open questions", "questions", "known issues", "caveats", "gotchas", "warnings"],
  },
  {
    key: "next",
    label: "Next action",
    importance: "required",
    aliases: ["next action", "next actions", "next step", "next steps", "next", "continuation", "to do", "todo", "todos", "remaining work", "remaining", "first step"],
  },
];

/** Leading "Owner: …" style lines. */
export type HandoffFact = { label: string; value: string };

export type HandoffFacts = {
  facts: HandoffFact[];
  /** The Markdown with the fact lines removed (everything else verbatim). */
  body: string;
};

// `Owner: Val`, `- **Repository:** OpenCoven/coven-cave`, `**Scope**: UI`.
const FACT_LINE_RE =
  /^\s{0,3}(?:[-*+]\s+)?(?:\*\*|__)?([A-Za-z][A-Za-z0-9 /&()'-]{0,30}?)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(\S.*?)\s*$/;
const URL_SCHEME_RE = /^[a-z][a-z0-9+.-]*$/i;

function factFrom(line: string): HandoffFact | null {
  const match = line.match(FACT_LINE_RE);
  if (!match) return null;
  const label = match[1].trim();
  const value = match[2].replace(/^(?:\*\*|__)\s*/, "").trim();
  // "https://…" would otherwise read as label "https".
  if (URL_SCHEME_RE.test(label) && value.startsWith("//")) return null;
  // A sentence with a colon is prose, not a fact label.
  if (label.split(/\s+/).length > 4) return null;
  if (!value) return null;
  return { label, value };
}

/**
 * Pull the metadata block a handoff opens with — consecutive `Label: value`
 * lines right after the title — into structured facts. Familiars write these
 * as one soft-wrapped paragraph, which Markdown otherwise runs together on a
 * single line. At least two consecutive lines are needed, so a lone sentence
 * with a colon is never mistaken for metadata.
 */
export function extractHandoffFacts(markdown: string): HandoffFacts {
  const lines = markdown.split("\n");
  let index = 0;
  const skipBlank = () => {
    while (index < lines.length && !lines[index].trim()) index += 1;
  };
  skipBlank();
  if (index < lines.length && /^\s{0,3}#\s+/.test(lines[index])) {
    index += 1;
    skipBlank();
  }
  const start = index;
  const facts: HandoffFact[] = [];
  while (index < lines.length && lines[index].trim()) {
    const fact = factFrom(lines[index]);
    if (!fact) break;
    facts.push(fact);
    index += 1;
  }
  // The block must end at a blank line or a heading, otherwise it was the
  // start of an ordinary paragraph.
  const endsCleanly =
    index >= lines.length || !lines[index].trim() || /^\s{0,3}#{1,6}\s/.test(lines[index]);
  if (facts.length < 2 || !endsCleanly) return { facts: [], body: markdown };
  const body = [...lines.slice(0, start), ...lines.slice(index)].join("\n").replace(/\n{3,}/g, "\n\n");
  return { facts, body };
}

function normalizeHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/^[\d.)\s]+/, "")
    .replace(/[^\p{L}\p{N}' ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Which standard section a heading names, if any. */
export function handoffSectionFor(heading: string): HandoffSectionKey | null {
  const text = normalizeHeading(heading);
  if (!text) return null;
  for (const section of HANDOFF_SECTIONS) {
    if (section.aliases.includes(text)) return section.key;
  }
  for (const section of HANDOFF_SECTIONS) {
    if (section.aliases.some((alias) => alias.includes(" ") && text.startsWith(`${alias} `))) {
      return section.key;
    }
  }
  return null;
}

export type HandoffReadiness = {
  present: HandoffSectionKey[];
  missingRequired: HandoffSectionSpec[];
  missingRecommended: HandoffSectionSpec[];
  /** Ready means every required section is there. Advisory only. */
  ready: boolean;
};

/** Advisory check against the standard outline. Never blocks a send. */
export function handoffReadiness(markdown: string): HandoffReadiness {
  const present = new Set<HandoffSectionKey>();
  for (const heading of readerOutline(markdown)) {
    if (heading.level === 1) continue;
    const key = handoffSectionFor(heading.text);
    if (key) present.add(key);
  }
  const missing = (importance: HandoffSectionSpec["importance"]) =>
    HANDOFF_SECTIONS.filter((section) => section.importance === importance && !present.has(section.key));
  const missingRequired = missing("required");
  return {
    present: HANDOFF_SECTIONS.filter((section) => present.has(section.key)).map((section) => section.key),
    missingRequired,
    missingRecommended: missing("recommended"),
    ready: missingRequired.length === 0,
  };
}

/** Longest prompt the chat send route accepts (session-security.ts). */
export const HANDOFF_BRIEF_MAX_CHARS = 64 * 1024;

export type HandoffBriefInput = {
  title: string;
  markdown: string;
  sourceFamiliarName?: string | null;
  projectName?: string | null;
};

function fenceFor(markdown: string): string {
  let longest = 0;
  for (const match of markdown.matchAll(/`+/g)) longest = Math.max(longest, match[0].length);
  return "`".repeat(Math.max(4, longest + 1));
}

/**
 * The one standard message a receiving familiar gets: who it is from, what to
 * do first, a receipt request, then the reviewed document exactly as written
 * inside a handoff fence long enough that its own code blocks cannot close it.
 */
export function buildHandoffBrief({ title, markdown, sourceFamiliarName, projectName }: HandoffBriefInput): string {
  const cleanTitle = title.replace(/["\r\n]+/g, " ").replace(/\s+/g, " ").trim() || "Familiar handoff";
  const from = sourceFamiliarName?.trim() ? `from ${sourceFamiliarName.trim()} ` : "";
  const fence = fenceFor(markdown);
  return [
    `You're receiving a handoff ${from}in Coven Cave.`,
    [`Handoff: ${cleanTitle}`, projectName?.trim() ? `Project: ${projectName.trim()}` : null]
      .filter(Boolean)
      .join(" · "),
    "",
    "Read the whole handoff below, then start with its Next action. Reply first with a one-line receipt: what you are picking up and your first step. Then continue the work. If anything is unclear, missing or blocked, say so instead of guessing.",
    "",
    `${fence}handoff title="${cleanTitle}"`,
    markdown.replace(/\s+$/, ""),
    fence,
  ].join("\n");
}

/** Stable, non-cryptographic content key (cyrb53) for the delivery record. */
export function handoffDigest(...parts: readonly string[]): string {
  const text = parts.join("\u0000");
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
