// Minimalism-initiative invariants (epic cave-6pe, design language §8).
// Repo-wide source scans that keep the quieting work from regressing:
//
//  1. No hardcoded white foreground on an --accent-presence fill. The token
//     contract (globals.css) is explicit: white fails AA on the 22 of 32
//     palette×mode combos whose accent is light — use
//     --accent-presence-foreground (swept app-wide in PR #2499).
//
//  2. Every component that applies `.reveal-on-hover` must also establish a
//     `.reveal-scope` (or rely on a self-revealing guard) in the same file —
//     an orphaned reveal-on-hover control would simply be invisible.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

// No entries — the chat-view.tsx debt from cave-6pe.7 was repaid. Add a file
// here only for claim-gated coordination cases, with a bead reference.
const ACCENT_WHITE_ALLOWLIST = new Set<string>([]);

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (full.endsWith(".tsx") && !full.endsWith(".test.tsx")) yield full;
  }
}

const offendersWhite: string[] = [];
const offendersStateInk: string[] = [];
const offendersScope: string[] = [];

for (const file of walk(SRC)) {
  const src = readFileSync(file, "utf8");
  const rel = path.relative(SRC, file);

  // 1. Same class string carrying both an accent-presence background and a
  //    hardcoded white foreground.
  for (const m of src.matchAll(/className=\{?[`"']([^`"']*)[`"']/g)) {
    const cls = m[1];
    if (cls.includes("bg-[var(--accent-presence)]") && /(?:^|\s)text-white(?:\/\d+)?(?:\s|$)/.test(cls)) {
      offendersWhite.push(rel);
    }
  }
  // Also catch ternary halves like `? "bg-[var(--accent-presence)] text-white"`.
  if (/bg-\[var\(--accent-presence\)\][^"'`\n]*text-white/.test(src)) {
    offendersWhite.push(rel);
  }

  // A state fill flips between light and dark ink the same way, so white on it
  // fails in one mode. Covers mixed fills and inline-style backgrounds too.
  const stateFill = /bg-\[[^\]]*var\(--color-(?:danger|success|warning)\)[^\]]*\][^"'`\n]*(?<![\w-])text-white/;
  const inlineStateFill = /background: [^\n]*"var\(--color-(?:danger|success|warning)\)"(?:(?!<\/button>)[\s\S])*?(?<![\w-])text-white/;
  if (stateFill.test(src) || inlineStateFill.test(src)) {
    offendersStateInk.push(rel);
  }

  // 2. reveal-on-hover applied as a class needs a reveal-scope in the file
  //    (or, for a decomposed subcomponent under `<host>/<part>.tsx`, in its
  //    parent host `<host>.tsx` that wraps it).
  const applies = /(?:className|class)=[^>\n]*reveal-on-hover/.test(src);
  if (applies && !src.includes("reveal-scope")) {
    const dir = path.dirname(file);
    const parentHost = `${dir}.tsx`;
    let parentHasScope = false;
    try {
      parentHasScope = readFileSync(parentHost, "utf8").includes("reveal-scope");
    } catch {
      parentHasScope = false;
    }
    if (!parentHasScope) {
      try {
        for (const entry of readdirSync(dir)) {
          if (!entry.endsWith(".tsx")) continue;
          if (readFileSync(path.join(dir, entry), "utf8").includes("reveal-scope")) {
            parentHasScope = true;
            break;
          }
        }
      } catch {
        parentHasScope = false;
      }
    }
    if (!parentHasScope) offendersScope.push(rel);
  }
}

assert.deepEqual(
  [...new Set(offendersWhite)].filter((f) => !ACCENT_WHITE_ALLOWLIST.has(f)),
  [],
  "hardcoded white foreground on an accent-presence fill — use --accent-presence-foreground (design language §2/§8)",
);
assert.deepEqual(
  offendersStateInk,
  [],
  "hardcoded white foreground on a danger, success or warning fill — use that colour's -foreground token",
);
assert.deepEqual(
  offendersScope,
  [],
  "reveal-on-hover applied without a reveal-scope in the same file — the control would never reveal (design language §8)",
);

console.log("minimalism-invariants.test.ts: ok");
