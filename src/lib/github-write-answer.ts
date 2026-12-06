/** A write is confirmed only by Cave's structured answer, never an unreadable body. */
export type GitHubWriteAnswer = { ok: boolean; error?: string; code?: string } & Record<string, unknown>;

export async function readGitHubWriteAnswer(response: Response): Promise<GitHubWriteAnswer | null> {
  const value: unknown = await response.json().catch(() => null);
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  if (typeof data.ok !== "boolean") return null;
  if (data.error !== undefined && typeof data.error !== "string") return null;
  if (data.code !== undefined && typeof data.code !== "string") return null;
  return data as GitHubWriteAnswer;
}

/** Definite 4xx refusals are retryable; an unconfirmed post-send answer is uncertain. */
export function isUncertainGitHubWrite(status: number, data: Record<string, unknown> | null): boolean {
  if (status === 0 || data?.code === "ambiguous-write") return true;
  if (status >= 400 && status < 500) return false;
  return !data || typeof data.ok !== "boolean" || (data.ok && (status < 200 || status >= 300));
}
