import { useEffect, useState } from "react";

type ProjectFileIndex = {
  root: string;
  familiarId: string;
  repo: boolean;
  files: string[];
};

/** Keep a reader's last completed project index while ignoring superseded reads. */
export function useChatProjectFileIndex(root: string | null, familiarId: string) {
  const [index, setIndex] = useState<ProjectFileIndex | null>(null);
  const current = index?.root === root && index.familiarId === familiarId ? index : null;

  useEffect(() => {
    if (!root || current) return;
    let cancelled = false;
    const params = new URLSearchParams({ root, familiarId });
    void fetch(`/api/project/files?${params}`, { cache: "no-store" })
      .then((response) => response.json())
      .then((json: { ok?: boolean; repo?: boolean; files?: string[] } | null) => {
        if (cancelled) return;
        const repo = json?.ok === true && json.repo === true;
        const files = repo && Array.isArray(json.files) ? json.files : [];
        setIndex({ root, familiarId, repo, files });
      })
      .catch(() => {
        if (!cancelled) setIndex({ root, familiarId, repo: false, files: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [root, familiarId, current]);

  return current;
}
