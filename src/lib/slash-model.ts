// Helpers for the `/model` slash command — resolving a typed model argument to
// a concrete id, and the inline autocomplete options shown while typing it.
// Pure + client-safe: both dependencies are data/string helpers with no server
// imports, so every composer surface shares the same model-id contract.

import {
  catalogForRuntime,
  isSafeRuntimeModelId,
  type RuntimeModelOption,
} from "@/lib/runtime-models";
import { localCodexBackendInfo } from "@/lib/local-codex";
import { resolveSlashOption } from "./slash-option-match.ts";

// Composer text while in the argument position of /model (or /m): the user has
// typed "/model " (with a space) and is now typing the model id/name. Group 1 is
// the partial argument (possibly empty right after the space).
const MODEL_ARG_RE = /^\/(?:model|m)\s+(.*)$/i;

/** Reserved `/model` arguments for returning to the runtime-owned default. */
export function isRuntimeDefaultModelArg(arg: string): boolean {
  return /^(?:default|runtime-default)$/i.test(arg.trim());
}

/** Local Codex backends (Ollama, LM Studio) have no harness default: the
 *  composer chip offers only real models there (#6772). `/model default` is
 *  answered with this note instead of clearing the model. Null for every
 *  harness that does have a default. */
export function runtimeDefaultModelUnavailableNote(harness: string | null | undefined): string | null {
  const local = localCodexBackendInfo(harness);
  return local
    ? `${local.product} has no default model. Choose one with \`/model <id>\`, or type \`/model\` to list them.`
    : null;
}

function modelsFor(
  harness: string | null | undefined,
  discoveredModels?: RuntimeModelOption[],
): RuntimeModelOption[] {
  return discoveredModels ?? catalogForRuntime(harness ?? "claude")?.models ?? [];
}

/** Model options for the inline autocomplete when the composer is in
 *  `/model <partial>` arg position. Returns null when the text isn't a /model
 *  argument, so callers fall back to the normal command menu. */
export function modelSlashOptions(
  text: string,
  harness: string | null | undefined,
  discoveredModels?: RuntimeModelOption[],
): RuntimeModelOption[] | null {
  const m = text.trimStart().match(MODEL_ARG_RE);
  if (!m) return null;
  const partial = m[1].trim().toLowerCase();
  const models = modelsFor(harness, discoveredModels);
  if (!partial) return models;
  return models.filter(
    (mm) => mm.id.toLowerCase().includes(partial) || mm.label.toLowerCase().includes(partial),
  );
}

/** Resolve a typed /model argument to a concrete model id: exact catalog match
 *  (id or label) first, then a substring match, else a valid custom id. Returns
 *  null for an empty or malformed argument. */
export function resolveModelArg(
  arg: string,
  harness: string | null | undefined,
  discoveredModels?: RuntimeModelOption[],
  allowCustom = catalogForRuntime(harness ?? "claude")?.allowCustom ?? false,
): string | null {
  const a = arg.trim();
  if (!a) return null;
  const match = resolveSlashOption(a, modelsFor(harness, discoveredModels), "label");
  if (match) return match.id;
  return allowCustom && isSafeRuntimeModelId(a) ? a : null;
}

/** One-line-per-model list for the `/model` (no-arg) system message. */
export function formatModelList(
  harness: string | null | undefined,
  current: string | null | undefined,
  discoveredModels?: RuntimeModelOption[],
  allowCustom = catalogForRuntime(harness ?? "claude")?.allowCustom ?? false,
): string {
  const models = modelsFor(harness, discoveredModels);
  const noDefault = localCodexBackendInfo(harness) !== null;
  const head = current === "" && !noDefault
    ? "Current model: Runtime default"
    : current
      ? `Current model: ${current}`
      : "No model set yet.";
  if (models.length === 0) {
    return allowCustom
      ? `${head}\nThis runtime has no model menu — type \`/model <id>\` to set one.`
      : `${head}\nThis runtime has no selectable model ids.`;
  }
  const lines = models.map((m) => `  ${m.id === current ? "●" : "○"} ${m.label} — \`${m.id}\``);
  const guidance = noDefault
    ? allowCustom ? "type `/model <id>`, or pick from the menu" : "pick one of these ids"
    : allowCustom
      ? "type `/model <id>` or `/model default`, or pick from the menu"
      : "pick one of these ids, or type `/model default`";
  return `${head}\nAvailable models (${guidance}):\n${lines.join("\n")}`;
}
