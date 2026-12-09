import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { resolve } from "node:path";

export function ownedScratchRoot(prefix: string) {
  const scratchPrefix = resolve(process.cwd(), prefix);
  return async (run: (root: string) => Promise<void>): Promise<void> => {
    const root = await mkdtemp(scratchPrefix);
    try {
      await run(root);
    } finally {
      assert.equal(resolve(root).startsWith(scratchPrefix), true);
      await rm(root, { recursive: true, force: true });
    }
  };
}
