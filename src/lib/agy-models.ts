// Antigravity CLI model families (#6851).
//
// `agy models` prints one `id<TAB>label` line per launchable model to stdout
// (its progress line goes to stderr; there is no JSON mode in 1.5.27). Most ids
// carry an effort suffix (`gemini-4-neon-low`). Cave offers each family once
// and an effort control with only that family's efforts (Val's decision on
// #6850). AGY resolves `--model <family> --effort <level>` for every family
// (probe notes on #6851); orchestrators have no effort and keep their full id.
//
// This module is client-safe: no Node imports.

import { AGY_EFFORTS, isAgyEffort, type AgyEffort } from "./agy-chat.ts";

export type AgyModelFamily = {
  /** The launch id: a family (`gemini-4-neon`) or an id without an effort. */
  id: string;
  /** AGY's label without its effort suffix: `Gemini 4 Neon`. */
  label: string;
  /** The efforts AGY lists for this family, in AGY_EFFORTS order. */
  efforts: AgyEffort[];
};

const MODEL_ID = /^[a-z0-9][a-z0-9.-]{0,127}$/i;
const EFFORT_SUFFIX = /^(.+)-(none|low|medium|high|xhigh|max)$/;
const EFFORT_LABEL = /\s*\((?:none|low|medium|high|x-?high|max)\)\s*$/i;
const MAX_FAMILIES = 200;

function cleanLabel(raw: string | undefined, fallback: string): string {
  const label = (raw ?? "")
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 120);
  return label || fallback;
}

/** Parse `agy models` stdout. Unknown or unsafe lines are skipped. */
export function parseAgyModels(stdout: string): AgyModelFamily[] {
  const families = new Map<string, AgyModelFamily>();
  for (const line of stdout.split(/\r?\n/)) {
    const tab = line.indexOf("\t");
    const id = (tab < 0 ? line : line.slice(0, tab)).trim();
    if (!id || !MODEL_ID.test(id)) continue;
    const label = cleanLabel(tab < 0 ? undefined : line.slice(tab + 1), id);
    const match = EFFORT_SUFFIX.exec(id);
    const familyId = match ? match[1] : id;
    let family = families.get(familyId);
    if (!family) {
      if (families.size >= MAX_FAMILIES) break;
      family = {
        id: familyId,
        label: match ? cleanLabel(label.replace(EFFORT_LABEL, ""), familyId) : label,
        efforts: [],
      };
      families.set(familyId, family);
    }
    if (match && isAgyEffort(match[2]) && !family.efforts.includes(match[2])) {
      family.efforts.push(match[2]);
    }
  }
  for (const family of families.values()) {
    family.efforts.sort((a, b) => AGY_EFFORTS.indexOf(a) - AGY_EFFORTS.indexOf(b));
  }
  return [...families.values()];
}

/** Keep only known efforts from an untrusted list (a cache file, an API body). */
export function cleanAgyEfforts(value: unknown): AgyEffort[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const efforts = AGY_EFFORTS.filter((effort) => value.includes(effort));
  return efforts;
}
