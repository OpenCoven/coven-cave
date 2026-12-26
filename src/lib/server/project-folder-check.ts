import { realpathSync } from "node:fs";

import type { CaveProject } from "../cave-projects-types.ts";
import type { ProjectFolderCheck } from "../project-folder-check.ts";

/**
 * Whether a project's folder is still the one a person confirmed. This is the
 * launch gate's rule (authorizeChatProjectLaunch): the registered path must
 * resolve to exactly the saved folder. It only reads: confirming a folder
 * stays with the native prompt (#6215).
 */
export function checkProjectFolder(project: Pick<CaveProject, "root" | "rootRealpath">): ProjectFolderCheck {
  let realpath: string;
  try {
    realpath = realpathSync.native(/* turbopackIgnore: true */ project.root);
  } catch {
    return { state: "missing", realpath: null };
  }
  const pin = project.rootRealpath?.trim();
  if (!pin) return { state: "unconfirmed", realpath };
  return { state: realpath === pin ? "same" : "moved", realpath };
}
