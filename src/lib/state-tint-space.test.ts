// A state, tone or familiar colour is mixed into a neutral in oklab, not oklch.
//
// oklch turns the hue on its way between two colours. When the neutral carries
// a hue of its own (Coven's graphite, Slate's blue), red comes out lavender and
// green comes out brown. oklab moves in a straight line, and gives the same
// result as oklch when the neutral is a plain grey.
//
// The accent is exempt: palettes tint their neutrals towards it.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const NEUTRAL = /^(?:bg-[a-z]+|background|card|popover|muted|secondary|foreground|text-[a-z]+|fg-[a-z]+|border(?:-[a-z]+)?|muted-foreground)$/;
const ACCENT = /^(?:accent-[a-z-]+|color-info|research-accent|document-reader-accent|[a-z-]*surface[a-z-]*)$/;

/** The arguments of the function whose opening bracket sits just before `from`. */
function splitArguments(text: string, from: number) {
  const parts = [""];
  for (let i = from, depth = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === ")" && depth === 0) break;
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) parts.push("");
    else parts[parts.length - 1] += char;
  }
  return parts.map((part) => part.trim());
}
const tokenOf = (part = "") => part.match(/^var\(--([\w-]+)/)?.[1] ?? null;

const offenders = [];
for (const entry of readdirSync(SRC, { recursive: true })) {
  const rel = String(entry);
  if (!/\.(?:css|tsx?)$/.test(rel) || rel.includes(".test.")) continue;
  const source = readFileSync(path.join(SRC, rel), "utf8");
  // Tailwind writes the spaces of an arbitrary value as underscores.
  const text = rel.endsWith(".css") ? source : source.replace(/_/g, " ");
  const call = "color-mix(";
  for (let at = text.indexOf(call); at >= 0; at = text.indexOf(call, at + 1)) {
    const [space, ...colours] = splitArguments(text, at + call.length);
    const [first, second] = colours.map(tokenOf);
    if (space !== "in oklch" || !first || !second) continue;
    const tint = NEUTRAL.test(first) ? second : first;
    if (NEUTRAL.test(first) === NEUTRAL.test(second) || ACCENT.test(tint)) continue;
    offenders.push(`${rel}:${text.slice(0, at).split("\n").length} --${tint}`);
  }
}
assert.deepEqual(offenders, [], `mix these into their neutral with "in oklab":\n${offenders.join("\n")}`);

console.log("state-tint-space.test.ts: ok");
