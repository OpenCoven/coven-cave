/** Where a project's folder stands against the one a person confirmed. */
export type ProjectFolderCheck = {
  state: "same" | "moved" | "missing" | "unconfirmed";
  /** What the registered path opens now; null when nothing is there. */
  realpath: string | null;
};

/** "unavailable": this device may not ask (a phone). "failed": worth another try. */
export type ProjectFolderCheckResult = ProjectFolderCheck | { state: "unavailable" | "failed" };

export async function fetchProjectFolderCheck(id: string, signal?: AbortSignal): Promise<ProjectFolderCheckResult> {
  try {
    const response = await fetch(`/api/projects/${encodeURIComponent(id)}`, { signal });
    if (response.status === 403) return { state: "unavailable" };
    const body = (await response.json()) as { ok?: boolean; folder?: ProjectFolderCheck };
    return response.ok && body.ok && body.folder ? body.folder : { state: "failed" };
  } catch {
    return { state: "failed" };
  }
}

const FOLDER_GONE = "There’s no folder at this path now. Put it back, or remove this project and add it from its new place.";

/** One plain sentence for a confirmation that didn't happen. */
export function projectFolderFailure(result: { error: string; code?: string }): string {
  if (result.code === "project_folder_authentication_required") return "The check didn’t go through, so nothing changed.";
  if (result.code === "project_root_unavailable" || result.error === "root does not exist") return FOLDER_GONE;
  // No answer, or one without words.
  if (!result.error || /^(request failed|Failed to fetch|Load failed)/.test(result.error)) return "Cave couldn’t confirm the folder. Try again.";
  return result.error;
}
