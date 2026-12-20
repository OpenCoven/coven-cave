/**
 * Prompt builder for AI-generated project icons.
 *
 * The NAME decides what the icon depicts: its words are split out
 * ("coven-cave" → coven, cave) and either matched to a concrete subject or
 * handed to the model to picture. The FOLDER decides how it looks: the same
 * root-path hash projectTint() uses sets the palette (so the icon agrees with
 * the project's tile tint everywhere it renders) and a secondary motif, which
 * keeps two projects with similar names apart. A caller-supplied `variant`
 * seed keeps regeneration dynamic: each press produces a fresh composition
 * without losing what the icon depicts or its palette.
 */

import { projectRootHash, projectRootHue } from "./comux-projects.ts";

const MOTIFS = [
  "a faceted geometric crystal",
  "an abstract origami fold",
  "a stylized circuit constellation",
  "a minimal mountain ridge",
  "an orbiting ring system",
  "a woven knot emblem",
  "a branching tree glyph",
  "a layered wave form",
  "a hexagonal lattice fragment",
  "an ascending stair spiral",
  "a keystone arch",
  "a compass rose abstraction",
  "a stacked strata block",
  "a radiant burst sigil",
  "a moebius loop ribbon",
  "an interlocking gear pair",
] as const;

/**
 * The deterministic uint32 root hash projectTint() uses — imported, not
 * re-implemented, so the icon palette cannot drift away from the tile colour.
 * Relative import, not "@/": this is a value import, and the tests that reach
 * this file run without the alias loader (see comux-projects.ts).
 */
export function projectIconHash(root: string): number {
  return projectRootHash(root);
}

/** Identical to the hue projectTint() paints, by construction. */
export function projectIconHue(root: string): number {
  return projectRootHue(root);
}

export function projectIconMotif(root: string): string {
  return MOTIFS[Math.floor(projectIconHash(root) / 360) % MOTIFS.length];
}

/**
 * Subjects for words that are common in folder names but easy to misread or
 * hard to draw: "logs" is a record, not timber. Anything else is left to the
 * model, which knows far more words than a table here could.
 */
const NAME_SUBJECTS: ReadonlyArray<readonly [readonly string[], string]> = [
  [["log", "logs", "logging", "audit"], "a scroll of stacked record lines of varying length"],
  [["api", "apis", "gateway", "proxy"], "two sockets joined by a glowing connector"],
  [["auth", "login", "identity", "sso"], "a key meeting a keyhole"],
  [["vault", "secret", "secrets", "security"], "a closed vault door"],
  [["db", "database", "data", "sql", "store", "storage"], "a stack of round storage discs"],
  [["docs", "doc", "documentation", "wiki", "handbook"], "an open book"],
  [["note", "notes", "journal", "diary"], "a notebook with a ribbon"],
  [["web", "site", "website", "www", "landing"], "a globe inside a browser frame"],
  [["app", "mobile", "ios", "android"], "a rounded handheld device"],
  [["cli", "terminal", "shell", "console"], "a terminal prompt caret"],
  [["ui", "design", "components", "theme"], "interlocking interface tiles"],
  [["chat", "message", "messages", "messenger"], "two overlapping speech bubbles"],
  [["mail", "email", "inbox"], "a folded envelope"],
  [["bot", "agent", "agents", "assistant"], "a friendly robot head"],
  [["test", "tests", "qa", "spec", "specs"], "a laboratory flask with a check mark"],
  [["infra", "ops", "devops", "deploy", "server", "servers"], "a compact server rack"],
  [["cloud"], "a layered cloud"],
  [["analytics", "metrics", "stats", "dashboard"], "rising chart columns"],
  [["game", "games", "arcade"], "a game controller"],
  [["music", "audio", "sound"], "a sound wave inside a record"],
  [["photo", "photos", "image", "images", "gallery"], "a camera aperture"],
  [["video", "videos", "media"], "a film frame with a play triangle"],
  [["shop", "commerce", "cart", "checkout"], "a shopping bag"],
  [["pay", "payments", "billing", "finance"], "a stack of coins"],
  [["map", "maps", "geo", "location"], "a map pin on folded terrain"],
  [["calendar", "schedule", "scheduler"], "a calendar page with one marked day"],
  [["research", "lab", "labs"], "a magnifying glass over a constellation"],
  [["coven", "witch", "familiar", "familiars"], "a crescent moon above a small flame"],
  [["cave"], "a cavern mouth with light inside"],
];

/** The words in a project name: split on separators, digits and camelCase. */
export function projectIconWords(name: string): string[] {
  return sanitizeName(name)
    .replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")
    .split(/[^\p{L}\p{N}]+/u)
    .map((word) => word.toLowerCase())
    .filter((word) => /\p{L}/u.test(word));
}

/**
 * What the icon depicts, from the name alone. Up to two known words combine
 * ("coven-cave" is a moon and a cavern); with no known word the model is told
 * to picture the words themselves.
 */
export function projectIconSubject(name: string): string {
  const words = projectIconWords(name);
  const known: string[] = [];
  for (const word of words) {
    const subject = NAME_SUBJECTS.find(([keys]) => keys.includes(word))?.[1];
    if (subject && !known.includes(subject)) known.push(subject);
  }
  if (known.length > 0) {
    const rest = words.filter((word) => !NAME_SUBJECTS.some(([keys]) => keys.includes(word)));
    const base = known.slice(0, 2).join(" combined with ");
    return rest.length > 0 && known.length < 2 ? `${base}, shaped to suggest "${rest.join(" ")}"` : base;
  }
  if (words.length > 0) {
    return `one concrete, instantly recognisable object or creature that the words "${words.join(" ")}" bring to mind`;
  }
  return "a simple folder emblem";
}

function hueName(hue: number): string {
  if (hue < 20) return "crimson red";
  if (hue < 45) return "warm orange";
  if (hue < 70) return "golden amber";
  if (hue < 100) return "chartreuse green";
  if (hue < 150) return "emerald green";
  if (hue < 190) return "teal";
  if (hue < 230) return "azure blue";
  if (hue < 270) return "indigo";
  if (hue < 310) return "violet purple";
  if (hue < 340) return "magenta";
  return "rose pink";
}

/** Strip anything that could smuggle instructions into the image prompt. */
function sanitizeName(name: string): string {
  return name.replace(/[^\p{L}\p{N} ._-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 64);
}

export function buildProjectIconPrompt(input: {
  name: string;
  root: string;
  variant?: number;
}): string {
  const hue = projectIconHue(input.root);
  const motif = projectIconMotif(input.root);
  const subject = projectIconSubject(input.name);
  const name = sanitizeName(input.name) || "untitled project";
  const variant = Number.isFinite(input.variant) ? Math.abs(Math.trunc(input.variant!)) : 0;
  const compositions = ["centered", "slightly off-center", "diagonal", "isometric"] as const;
  const composition = compositions[variant % compositions.length];

  return [
    `Minimal flat vector app icon for a software project named "${name}".`,
    `Primary subject: ${subject}, ${composition} composition.`,
    `The subject must make the project's name easy to guess. Background accent only, faint and behind it: ${motif}.`,
    `Dominant color: ${hueName(hue)} (hue ~${hue}deg) on a deep, dark, near-black background.`,
    "Bold simple shapes, soft glow accents, no text, no letters, no words,",
    "no borders, no watermark. Crisp and legible at 16x16 pixels.",
  ].join(" ");
}
