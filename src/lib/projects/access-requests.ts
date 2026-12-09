/**
 * access-requests.ts
 *
 * The two requests behind every access change on the Projects page: POST
 * upserts a familiar's direct grant at a level, DELETE removes it. The server
 * owns the rules; a refusal it explains in words surfaces as AccessOpRefusal.
 */

import { privateStateRefusal } from "../private-state-access.ts";
import type { AccessOp } from "./access-page.ts";

/** The server refused the change and said why, in words for the person. */
export class AccessOpRefusal extends Error {}

export async function runAccessOp(
  familiarId: string,
  op: AccessOp,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const res = await fetchImpl("/api/project-grants", {
    method: op.op === "grant" ? "POST" : "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(
      op.op === "grant"
        ? { targetFamiliarId: familiarId, projectId: op.projectId, access: op.access }
        : { targetFamiliarId: familiarId, projectId: op.projectId },
    ),
  });
  if (!res.ok) {
    const refusal = await privateStateRefusal(res);
    throw refusal ? new AccessOpRefusal(refusal) : new Error(String(res.status));
  }
}
