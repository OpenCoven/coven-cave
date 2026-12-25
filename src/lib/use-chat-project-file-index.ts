import { useEffect, useState } from "react";

type ProjectFileIndex = {
  root: string;
  familiarId: string;
  repo: boolean;
  files: string[];
};

const FILE_INDEX_TTL_MS = 60_000;
const FILE_INDEX_MAX_ENTRIES = 24;
const fileIndexCache = new Map<string, { at: number; value: ProjectFileIndex }>();
const fileIndexInFlight = new Map<string, Promise<ProjectFileIndex>>();

function cacheKey(root: string, familiarId: string): string {
  return `${root}\0${familiarId}`;
}

function readCachedFileIndex(root: string | null, familiarId: string): ProjectFileIndex | null {
  if (!root) return null;
  const key = cacheKey(root, familiarId);
  const hit = fileIndexCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at >= FILE_INDEX_TTL_MS) return null;
  return hit.value;
}

function writeCachedFileIndex(value: ProjectFileIndex): void {
  const key = cacheKey(value.root, value.familiarId);
  if (fileIndexCache.has(key)) fileIndexCache.delete(key);
  fileIndexCache.set(key, { at: Date.now(), value });
  while (fileIndexCache.size > FILE_INDEX_MAX_ENTRIES) {
    const oldest = fileIndexCache.keys().next().value;
    if (oldest === undefined) break;
    fileIndexCache.delete(oldest);
  }
}

function fetchProjectFileIndex(root: string, familiarId: string): Promise<ProjectFileIndex> {
  const key = cacheKey(root, familiarId);
  const existing = fileIndexInFlight.get(key);
  if (existing) return existing;
  const pending = new Promise<ProjectFileIndex>((resolve) => {
    const params = new URLSearchParams({ root, familiarId });
    void fetch(`/api/project/files?${params}`, { cache: "no-store" })
      .then((response) => response.json())
      .then((json: { ok?: boolean; repo?: boolean; files?: string[] } | null): ProjectFileIndex => {
        const repo = json?.ok === true && json.repo === true;
        const files = repo && Array.isArray(json.files) ? json.files : [];
        const next: ProjectFileIndex = { root, familiarId, repo, files };
        writeCachedFileIndex(next);
        return next;
      })
      .catch((): ProjectFileIndex => ({ root, familiarId, repo: false, files: [] }))
      .finally(() => {
        if (fileIndexInFlight.get(key) === pending) fileIndexInFlight.delete(key);
      })
      .then(resolve);
  });
  fileIndexInFlight.set(key, pending);
  return pending;
}

/** How long Send may wait for a project's file list before going on without it. */
const FILE_CHECK_TIMEOUT_MS = 8_000;

/** The files `paths` names that a project has, or null when it can't be told (#7104). */
export async function filesInProject(root: string, familiarId: string, paths: readonly string[]): Promise<string[] | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), FILE_CHECK_TIMEOUT_MS); });
  const index = await Promise.race([
    Promise.resolve(readCachedFileIndex(root, familiarId) ?? fetchProjectFileIndex(root, familiarId)),
    late,
  ]);
  clearTimeout(timer);
  if (!index?.repo) return null;
  const files = new Set(index.files);
  return paths.filter((path) => files.has(path));
}

/** Keep a reader's last completed project index across thread switches with 60s SWR caching. */
export function useChatProjectFileIndex(root: string | null, familiarId: string) {
  const cached = readCachedFileIndex(root, familiarId);
  const [index, setIndex] = useState<ProjectFileIndex | null>(() => cached);
  const current =
    cached ?? (index?.root === root && index.familiarId === familiarId ? index : null);

  useEffect(() => {
    if (!root || cached) return;
    let cancelled = false;
    void fetchProjectFileIndex(root, familiarId).then((next) => {
      if (!cancelled) setIndex(next);
    });
    return () => {
      cancelled = true;
    };
  }, [root, familiarId, cached]);

  return current;
}
