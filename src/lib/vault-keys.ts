import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { caveHome } from "./coven-paths.ts";

/**
 * Lightweight, zero-dependency top-level key reader for `vault.yaml`.
 *
 * `coven-bin.ts` and `spawn-path-warmup.ts` only need the declared Vault key
 * names so PATH-discovery login shells scrub those variables from their
 * environment. Reading top-level YAML keys directly avoids pulling the 7,300+
 * line `yaml` parser into `server.mjs`.
 */
export function resolveVaultYamlPath(): string {
  const override = process.env.COVEN_VAULT_FILE?.trim();
  if (override) return override;
  if (process.env.COVEN_CAVE_BUNDLE === "1") {
    return join(/* turbopackIgnore: true */ caveHome(), "vault.yaml");
  }
  return join(/* turbopackIgnore: true */ process.cwd(), "vault.yaml");
}

function unquoteYamlKey(rawKey: string): string | null {
  const trimmed = rawKey.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    try {
      const parsed = JSON.parse(trimmed);
      return typeof parsed === "string" && parsed.length > 0 ? parsed : null;
    } catch {
      return trimmed.slice(1, -1) || null;
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/''/g, "'") || null;
  }
  return trimmed;
}

/** Extract top-level mapping key names from a `vault.yaml` document. */
export function parseTopLevelVaultKeys(raw: string): Record<string, true> {
  const keys: Record<string, true> = {};
  const trimmedDoc = raw.trim();
  if (!trimmedDoc) return keys;
  if (trimmedDoc.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmedDoc) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const key of Object.keys(parsed)) {
          if (key) keys[key] = true;
        }
        return keys;
      }
    } catch {
      // Fall through to line-by-line scan for non-JSON flow YAML.
    }
  }
  for (const rawLine of raw.split(/\r?\n/)) {
    if (!rawLine || /^\s/.test(rawLine)) continue;
    if (rawLine.startsWith("#") || rawLine === "---" || rawLine === "...") continue;
    let key: string | null = null;
    if (rawLine.startsWith('"')) {
      const match = /^("(?:[^"\\]|\\.)*")\s*:(?:\s|$)/.exec(rawLine);
      if (match) key = unquoteYamlKey(match[1]);
    } else if (rawLine.startsWith("'")) {
      const match = /^('(?:[^']|'')*')\s*:(?:\s|$)/.exec(rawLine);
      if (match) key = unquoteYamlKey(match[1]);
    } else {
      const match = /^([^:#\s][^:]*?)\s*:(?:\s|$)/.exec(rawLine);
      if (match) key = unquoteYamlKey(match[1]);
    }
    if (key) keys[key] = true;
  }
  return keys;
}

export function loadVaultKeyRecord(): Record<string, true> {
  const vaultYaml = resolveVaultYamlPath();
  if (!existsSync(/* turbopackIgnore: true */ vaultYaml)) return {};
  try {
    const raw = readFileSync(/* turbopackIgnore: true */ vaultYaml, "utf8");
    return parseTopLevelVaultKeys(raw);
  } catch {
    return {};
  }
}
