import { readFile } from "node:fs/promises";
import path from "node:path";
import { covenHome } from "@/lib/coven-paths";
import { parseFamiliarsToml } from "@/lib/onboarding-familiars";
import { removedFamiliarIds } from "@/lib/server/familiar-tombstones";
import type { ReactNode } from "react";
import { readFirstUseState } from "@/lib/server/first-use-store";
import { FirstFamiliarRoutes } from "./first-familiar-boundary";

/** A saved selection has already passed the server's familiar check. Existing
 * workspaces can therefore open even when the daemon is temporarily offline. */
export async function FirstFamiliarAccess({ children }: { children: ReactNode }) {
  const progress = await readFirstUseState().catch(() => null);
  let introduced = Boolean(progress?.setupFamiliarId || progress?.defaults?.actingFamiliarId);
  if (!introduced) {
    // Creation commits the local declaration before the daemon refreshes. This
    // evidence survives a reload or an offline restart, including legacy homes.
    const declared = await readFile(path.join(/* turbopackIgnore: true */ covenHome(), "familiars.toml"), "utf8").catch(() => "");
    if (declared) {
      const removed = await removedFamiliarIds();
      introduced = parseFamiliarsToml(declared).some(familiar => !removed.has(familiar.id));
    }
  }
  return <FirstFamiliarRoutes introduced={introduced}>{children}</FirstFamiliarRoutes>;
}
