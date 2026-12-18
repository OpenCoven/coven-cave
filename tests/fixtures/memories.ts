import { expect, type Page } from "@playwright/test";

const entries = [
  { fullPath: "/fixture/nova/decisions.md", relPath: "decisions.md", familiarId: "nova", rootLabel: "Coven memory", sourceKindLabel: "Coven native memory", modified: "2026-10-20T15:36:18.614Z" },
  { fullPath: "/fixture/sage/notes.md", relPath: "notes.md", familiarId: "sage", rootLabel: "Coven memory", sourceKindLabel: "Coven native memory", modified: "2026-10-20T15:36:18.614Z" },
];
const nodes = [
  { id: `memory:${entries[0].fullPath}`, kind: "memory", title: "Release decisions", ref: { kind: "memory", path: entries[0].fullPath }, degree: 1, scanned: true },
  { id: "knowledge:guide", kind: "knowledge", title: "Deployment guide", ref: { kind: "knowledge", id: "guide" }, degree: 2, scanned: true },
  { id: `memory:${entries[1].fullPath}`, kind: "memory", title: "Sage notes", ref: { kind: "memory", path: entries[1].fullPath }, degree: 1, scanned: true },
];
export async function openMemoriesFixture(page: Page, failMemory = false, hash = "", body = "Use the verified release checklist.") {
  let failure = failMemory;
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
    // Traversal starts across familiars, then the page filter narrows to Sage.
    localStorage.setItem("cave:workspace:project-scope:v1", "null");
    localStorage.setItem("cave:workspace:familiar-scope-by-project:v1", JSON.stringify({ "__all-projects__": [] }));
  });
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: {
    ok: true, familiars: [{ id: "nova", display_name: "Nova", status: "active" }, { id: "sage", display_name: "Sage", status: "active" }],
  } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
  await page.route("**/api/knowledge", (route) => route.fulfill({ json: { ok: true, entries: [
    { id: "guide", title: "Deployment guide", body, tags: [], scope: "global", enabled: true },
  ] } }));
  await page.route("**/api/knowledge/collections", (route) => route.fulfill({ json: { ok: true, collections: [] } }));
  await page.route("**/api/memory", (route) => route.fulfill(failure
    ? { status: 503, json: { ok: false, error: "Memory service unavailable" } }
    : { json: { ok: true, entries } }));
  await page.route("**/api/memory/file**", (route) => route.fulfill({ json: {
    ok: true, text: "# Release decisions\nKeep the verified release checklist.", mtimeMs: 1,
  } }));
  await page.route("**/api/journal**", (route) => route.fulfill({ json: { ok: true, days: [] } }));
  await page.route("**/api/grimoire/graph**", (route) => route.fulfill({ json: {
    ok: true, nodes,
    edges: [
      { id: "a-b", source: nodes[0].id, target: nodes[1].id, type: "link" },
      { id: "c-b", source: nodes[2].id, target: nodes[1].id, type: "link" },
    ],
    meta: { knowledge: { scanned: 1 }, memory: { scanned: 2, total: 2, scoped: false }, journal: { scanned: 0, total: 0 } },
  } }));
  await page.goto(`/?mode=grimoire${hash}`, { waitUntil: "domcontentloaded" });
  // The route heading paints before the lazy Memories view on a cold build.
  await expect(page.locator(".grimoire-view")).toBeVisible({ timeout: 20_000 });
  return () => { failure = false; };
}
