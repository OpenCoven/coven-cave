import { build } from "esbuild";
import { statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isDirectRun } from "./direct-run.mjs";

// server.mjs must stay lean — decoupling vault.ts/yaml dropped it from ~453 KiB
// (12.7k lines) to ~197.5 KiB (202,258 B on origin/main 6ccacb547). Ratcheted
// from 260 KiB -> 230 KiB (~14.1% headroom) in Wave 5 Stage 7 so large
// transitive packages cannot silently slip back into the custom server entry.
export const MAX_SERVER_BUNDLE_BYTES = 230 * 1024;

// Tests inspect this same bundle in memory; builds write the deployable artifact.
export async function buildServer({ write = true } = {}) {
  const absWorkingDir = fileURLToPath(new URL("../", import.meta.url));
  const result = await build({
    absWorkingDir,
    entryPoints: ["server.ts"],
    bundle: true,
    packages: "external",
    banner: {
      js: "import { createRequire as __covenCreateRequire } from 'node:module'; const require = __covenCreateRequire(import.meta.url);",
    },
    platform: "node",
    target: "node24",
    outfile: "server.mjs",
    format: "esm",
    write,
  });
  if (write) {
    const outPath = fileURLToPath(new URL("../server.mjs", import.meta.url));
    const size = statSync(outPath).size;
    if (size > MAX_SERVER_BUNDLE_BYTES) {
      throw new Error(
        `server.mjs exceeded size budget: ${(size / 1024).toFixed(1)} KiB > ${(MAX_SERVER_BUNDLE_BYTES / 1024).toFixed(0)} KiB`,
      );
    }
  }
  return result;
}

if (isDirectRun(import.meta.url)) await buildServer();
