/**
 * The folder's GitHub `origin` as `owner/repo`, or null when it has none or
 * the folder can't be read. Read-only on the server.
 */
export async function detectRemote(folder: string, signal: AbortSignal): Promise<string | null> {
  try {
    const res = await fetch(`/api/fs-browse?remote=1&dir=${encodeURIComponent(folder)}`, { signal });
    const json = (await res.json()) as { ok?: boolean; remote?: string | null };
    return res.ok && json.ok && typeof json.remote === "string" ? json.remote : null;
  } catch {
    return null;
  }
}
