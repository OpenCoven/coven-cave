import { expect, test, type Locator, type Page } from "@playwright/test";

import { installCompletedFirstUse } from "./fixtures/first-use";

// Files a familiar attaches to a reply (#7073): cards next to the reply, a
// reader that names the sender and can copy or save the file, tables that keep
// words whole and show there is more, and plain words for a shortened preview.
// Fully routed session, so service workers must not answer for the routes.
test.use({ serviceWorkers: "block" });

const ISO = "2026-12-16T10:00:00.000Z";
const DOC_NAME = "Coven House — Concept and Design.md";
const DOC = `# Coven House · A home you can find your way around

Status: complete

Nova · 2026-12-16 · Product exploration for OpenCoven/coven-cave.

## Purpose

${"Let me find the right familiar, recognize their place and pick up our conversation even as my Coven grows. ".repeat(4)}

## Scope matrix

| Workstream | Repository | Owner | Authority boundary | Dependency | Status |
| --- | --- | --- | --- | --- | --- |
| Membership | OpenCoven/coven | Coven owner | Explicit roster and registry | Valid Orders limit | Proposed |
| House | OpenCoven/coven-cave | Nova, concept | Local presentation and navigation | Reads the roster and installed identity layout | Exploring |
| Tour | OpenCoven/coven-landing | Separate future work | Fictional examples only | Same visual language | Later |

## Three approaches

${"Rooms off a shared hall, districts by Order, or one long hall with alcoves. ".repeat(12)}

## How placement works

${"A small House feels intimate and a large one keeps the same front door. ".repeat(12)}

## Decision ledger

Val decides whether a House is the right frame before any build.
`;
const LOG_TEXT = "line 1\nline 2\n";
const SESSION = {
  id: "s-familiar-files",
  title: "Coven House",
  status: "idle",
  project_root: "/tmp/coven-cave",
  harness: "claude",
  familiarId: "nova",
  exit_code: null,
  archived_at: null,
  attention: { state: "none", since: null, reason: null },
  created_at: ISO,
  updated_at: ISO,
};

async function openChat(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:shell:min-applied:cave.shell.widths.v3", "1");
    localStorage.setItem("cave:shell:min-applied:cave.shell.widths.v3.two-pane", "1");
    const copied: string[] = [];
    (window as unknown as { __copied: string[] }).__copied = copied;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text: string) => { copied.push(text); } },
    });
  });
  await page.route("**/api/familiars**", (route) => route.fulfill({
    json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" }] },
  }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [SESSION] } }));
  await page.route("**/api/chat/conversation/**", (route) => route.fulfill({
    json: {
      ok: true,
      conversation: {
        activeLeafId: "a1",
        turns: [
          { id: "u1", role: "user", text: "Write up the Coven House concept", createdAt: ISO, attachments: [{ name: "notes.txt", type: "text/plain", size: 5, text: "Notes" }] },
          {
            id: "a1",
            parentId: "u1",
            role: "assistant",
            text: "Here is the concept, with the roster export and the raw log.",
            createdAt: ISO,
            attachments: [
              { name: DOC_NAME, type: "text/markdown", size: 6963, text: DOC },
              { name: "roster.json", type: "application/json", size: 812, text: '{\n  "familiars": ["nova", "cody"]\n}' },
              { name: "session.log", type: "text/plain", size: 482113, text: LOG_TEXT, truncated: true },
            ],
          },
        ],
      },
    },
  }));
  await installCompletedFirstUse(page, { project: { id: "cave", name: "Cave", root: SESSION.project_root }, familiarIds: ["nova"], actingFamiliarId: "nova", harness: SESSION.harness });
  await page.goto(`/?mode=chat#chat-${SESSION.id}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByTitle(`View ${DOC_NAME}`)).toBeVisible({ timeout: 60_000 });
}

function familiarFiles(page: Page): Locator {
  return page.getByRole("list", { name: "Files from Nova" });
}

async function openReader(page: Page, name: string): Promise<Locator> {
  await page.getByTitle(`View ${name}`).click();
  const reader = page.getByRole("dialog", { name: `Preview ${name}` });
  await expect(reader).toBeVisible();
  return reader;
}

test.beforeEach(async ({ page }) => {
  await openChat(page);
});

test("a familiar's files sit under its reply as cards that say what each file is", async ({ page }) => {
  const files = familiarFiles(page);
  const cards = files.getByRole("button");
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(0)).toContainText(DOC_NAME);
  await expect(cards.nth(0)).toContainText("Markdown · 6.8 KB · 5 sections");
  await expect(cards.nth(1)).toContainText("JSON · 812 B");
  await expect(cards.nth(2)).toContainText("Log · 471 KB · Preview shortened");

  // Aligned with the reply it belongs to, not pushed to the far edge.
  const reply = page.getByText("Here is the concept, with the roster export and the raw log.", { exact: true });
  const replyBox = (await reply.boundingBox())!;
  const firstCard = (await cards.nth(0).boundingBox())!;
  expect(Math.abs(firstCard.x - replyBox.x)).toBeLessThanOrEqual(24);
  // Your own file stays on your side.
  await expect(page.getByRole("list", { name: "Attached files" }).getByTitle("View notes.txt")).toBeVisible();
});

test("the reader names the sender and copies or saves the file", async ({ page }) => {
  const reader = await openReader(page, DOC_NAME);
  await expect(reader.locator(".document-reader__kicker")).toHaveText("From Nova");
  await expect(reader).not.toContainText(/Markdown attachment/i);

  await reader.getByRole("button", { name: `Copy ${DOC_NAME}` }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __copied: string[] }).__copied)).toEqual([DOC]);
  await expect(page.getByText(`${DOC_NAME} copied.`)).toBeAttached();

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    reader.getByRole("button", { name: `Download: ${DOC_NAME}` }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(DOC_NAME);
});

test("the reading preferences button scrolls with the document instead of covering it", async ({ page }) => {
  const reader = await openReader(page, DOC_NAME);
  const trigger = reader.getByRole("button", { name: "Reading preferences" });
  const column = reader.locator(".document-reader__column");
  const before = (await trigger.boundingBox())!;
  const card = (await column.boundingBox())!;
  // It starts inside the document, clear of the title.
  expect(before.x).toBeGreaterThanOrEqual(card.x - 1);
  expect(before.x + before.width).toBeLessThanOrEqual(card.x + card.width + 1);
  const title = (await reader.locator(".document-reader__title").boundingBox())!;
  expect(before.y + before.height <= title.y || before.x >= title.x + title.width).toBe(true);

  await reader.locator(".document-reader__scroll").evaluate((scroller) => { scroller.scrollTop = 400; });
  await expect.poll(async () => before.y - (await trigger.boundingBox())!.y).toBeGreaterThan(300);
});

test("tables keep names whole and show when there are more columns", async ({ page }) => {
  const reader = await openReader(page, DOC_NAME);
  const table = reader.getByRole("region", { name: "Scrollable table" });
  await table.scrollIntoViewIfNeeded();
  const lines = await table.locator("td", { hasText: /^OpenCoven\/coven-cave$/ }).evaluate((cell) => {
    const range = document.createRange();
    range.selectNodeContents(cell);
    return new Set(Array.from(range.getClientRects(), (rect) => Math.round(rect.top))).size;
  });
  expect(lines).toBe(1);

  await expect(table).toHaveAttribute("data-more-after", "");
  await expect(table).not.toHaveAttribute("data-more-before", "");
  await table.evaluate((frame) => { frame.scrollLeft = frame.scrollWidth; });
  await expect(table).toHaveAttribute("data-more-before", "");
  await expect(table).not.toHaveAttribute("data-more-after", "");
});

test("the contents summary counts the sections it lists and the reading time", async ({ page }) => {
  const reader = await openReader(page, DOC_NAME);
  const contents = reader.getByRole("navigation", { name: "Contents" });
  test.skip(!(await contents.isVisible()), "the contents rail is a wide-screen layout");
  await expect(contents.getByRole("button")).toHaveCount(5);
  const meta = contents.locator(".document-reader__toc-meta");
  await expect(meta).toContainText("5 sections");
  await expect(meta).toContainText(/\d+ words · \d+ min read/);
  await expect(meta).not.toContainText("KB");
});

test("a shortened preview says how much of the file it shows", async ({ page }) => {
  const reader = await openReader(page, "session.log");
  await expect(reader.getByRole("note")).toHaveText("Cave kept the first 14 B of this 471 KB file, so the preview ends early.");
  await expect(reader.getByRole("button", { name: "Save preview: session.log" })).toBeVisible();
  await expect(reader.getByRole("button", { name: "Download: session.log" })).toHaveCount(0);
  await expect(reader.locator("pre")).toHaveText(LOG_TEXT);
});
