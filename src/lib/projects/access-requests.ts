/**
 * access-requests.ts
 *
 * The two requests behind every direct-grant change, shared by the Projects
 * page and Familiar → Projects: POST upserts a familiar's direct grant at a
 * level, DELETE removes it. Each carries the level the caller last saw as
 * `expectedAccess`, so the server refuses an edit made over a stale view
 * (409 grant_changed) instead of overwriting a change made elsewhere.
 * A refusal the server explains in words surfaces as AccessOpRefusal.
 */

import { privateStateRefusal } from "../private-state-access.ts";
import type { AccessOp } from "./access-page.ts";
import type { ProjectAccessLevel } from "../project-access-levels.ts";

/** The server refused the change and said why, in words for the person. */
export class AccessOpRefusal extends Error {}

/**
 * The grant changed after the caller read it (409 grant_changed), so the
 * server refused to overwrite it. Re-read, then show the person what is there.
 */
export class StaleAccessError extends Error {}

async function isStaleGrant(res: Response): Promise<boolean> {
  if (res.status !== 409) return false;
  const data = (await res.clone().json().catch(() => null)) as { code?: unknown } | null;
  return data?.code === "grant_changed";
}

export async function runAccessOp(
  familiarId: string,
  op: AccessOp,
  /** The familiar's own grant as the caller last read it; null when it had none. */
  expectedAccess: ProjectAccessLevel | null,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const res = await fetchImpl("/api/project-grants", {
    method: op.op === "grant" ? "POST" : "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(
      op.op === "grant"
        ? { expectedAccess, targetFamiliarId: familiarId, projectId: op.projectId, access: op.access }
        : { expectedAccess, targetFamiliarId: familiarId, projectId: op.projectId },
    ),
  });
  if (!res.ok) {
    const refusal = await privateStateRefusal(res);
    if (refusal) throw new AccessOpRefusal(refusal);
    if (await isStaleGrant(res)) throw new StaleAccessError("project access changed since it was read");
    throw new Error(String(res.status));
  }
}
