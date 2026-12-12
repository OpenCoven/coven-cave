import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Coven owns the JSON event translation and session ledger. Its Codex child
// must receive the same provider overrides on both fresh and resumed turns.
export const codexKeyBaseUrl = "https://api.openai.com/v1";
export const codexKeyConfigArgs = [
  "-c", 'model_provider="openai"',
  "-c", `openai_base_url="${codexKeyBaseUrl}"`,
];

export function createCodexKeyLauncher(executable: string, fixedArgs: readonly string[]) {
  if (!path.isAbsolute(executable)) throw new Error("An absolute Codex executable is required.");
  const directory = mkdtempSync(path.join(/* turbopackIgnore: true */ tmpdir(), "cave-codex-key-"));
  const cleanup = () => rmSync(directory, { recursive: true, force: true });
  try {
    const args = [executable, ...fixedArgs, ...codexKeyConfigArgs];
    const quoted = args.map(arg => "'" + arg.replaceAll("'", "'\\''") + "'").join(" ");
    writeFileSync(path.join(/* turbopackIgnore: true */ directory, "codex"), '#!/bin/sh\nexec ' + quoted + ' "$@"\n', { mode: 0o700 });
    return { directory, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}
