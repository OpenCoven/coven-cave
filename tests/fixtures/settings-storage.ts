import { expect, type Page } from "@playwright/test";

/** Space-usage areas as GET /api/space-usage returns them. */
export const STORAGE_AREAS = [
  { id: "conversations", label: "Chat transcripts", relPath: "cave/conversations", exists: true, bytes: 48 * 1024 * 1024, files: 312, lastModifiedMs: Date.now() - 3_600_000, truncated: false },
  { id: "workspaces", label: "Familiar workspaces", relPath: "workspaces", exists: true, bytes: 120 * 1024 * 1024, files: 5000, lastModifiedMs: Date.now() - 86_400_000, truncated: true },
  { id: "memory", label: "Familiar memory", relPath: "memory", exists: true, bytes: 6 * 1024 * 1024, files: 41, lastModifiedMs: Date.now() - 2 * 86_400_000, truncated: false },
  { id: "flows", label: "Flows", relPath: "flows", exists: true, bytes: 0, files: 0, lastModifiedMs: null, truncated: false },
  { id: "journal", label: "Journal", relPath: "journal", exists: false, bytes: 0, files: 0, lastModifiedMs: null, truncated: false },
];

export type StorageMock = { reads: () => number; fail: (on: boolean) => void; areas: (next: typeof STORAGE_AREAS) => void };

/**
 * Serves /api/space-usage from the test and opens Settings → General. The rest
 * of Settings reads whatever the daemon-less fixture server answers.
 */
export async function openStorageSettings(page: Page, initial: { fail?: boolean; areas?: typeof STORAGE_AREAS } = {}): Promise<StorageMock> {
  let reads = 0;
  let failing = initial.fail ?? false;
  let areas = initial.areas ?? STORAGE_AREAS;
  await page.route("**/api/space-usage", (route) => {
    reads += 1;
    if (failing) return route.fulfill({ status: 500, json: { ok: false, areas: [] } });
    return route.fulfill({ json: { ok: true, areas, scannedAt: new Date().toISOString() } });
  });
  await page.goto("/settings#general");
  await expect(page.getByRole("group", { name: "Storage", exact: true })).toBeVisible();
  return { reads: () => reads, fail: (on) => { failing = on; }, areas: (next) => { areas = next; } };
}
