/** The commit sheet's requests to /api/changes (#7104 part 6). */

import type { StagedErrorCode, StagedOperation, StagedView } from "./staged-changes.ts";

export type StagedWhere = { projectRoot: string; familiarId: string | null };

/** A refusal: what happened in plain words, a code to offer a next step by,
 *  and what git or a hook said. */
export class StagedChangesError extends Error {
  readonly code: StagedErrorCode;
  readonly detail: string | null;
  readonly operation: StagedOperation | null;
  constructor(message: string, code: StagedErrorCode, detail: string | null = null, operation: StagedOperation | null = null) {
    super(message);
    this.name = "StagedChangesError";
    this.code = code;
    this.detail = detail;
    this.operation = operation;
  }
}

const READ_TIMEOUT_MS = 30_000;
/** Above the server's own limit, which also waits for the commit's hooks. */
const WRITE_TIMEOUT_MS = 180_000;

async function request<T>(url: string, init: RequestInit, writes: boolean): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store", ...init, signal: AbortSignal.timeout(writes ? WRITE_TIMEOUT_MS : READ_TIMEOUT_MS) });
  } catch {
    throw new StagedChangesError(
      writes ? "Cave didn't get an answer, so this may have gone through. Check the list below before trying again." : "Cave couldn't read this repository's changes.",
      "failed",
    );
  }
  const json = (await res.json().catch(() => null)) as (T & { ok?: boolean; repo?: boolean; error?: string; code?: StagedErrorCode; detail?: string; operation?: StagedOperation }) | null;
  if (res.ok && json?.ok && json.repo !== false) return json;
  throw new StagedChangesError(
    json?.repo === false ? "This folder isn't a git repository." : json?.error || "Cave couldn't read this repository's changes.",
    json?.code ?? "failed",
    json?.detail ?? null,
    json?.operation ?? null,
  );
}

function readUrl({ projectRoot, familiarId }: StagedWhere, more: Record<string, string> = {}): string {
  return `/api/changes?${new URLSearchParams({ projectRoot, staged: "1", ...(familiarId ? { familiarId } : {}), ...more })}`;
}

export const fetchStagedView = (where: StagedWhere) => request<StagedView>(readUrl(where), {}, false);

export const fetchStagedDiff = (where: StagedWhere, path: string, side: "staged" | "unstaged") =>
  request<{ diff: string; truncated?: boolean }>(readUrl(where, { path, side }), {}, false);

export type StagedCommit = { branch: string; sha: string | null; files: string[]; warning?: string };

export function changeStagedFiles<T = unknown>(
  { projectRoot, familiarId }: StagedWhere,
  action: "stage" | "unstage" | "commit-staged" | "name-branch",
  body: Record<string, unknown>,
): Promise<T> {
  return request<T>("/api/changes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectRoot, action, ...(familiarId ? { familiarId } : {}), ...body }),
  }, true);
}
