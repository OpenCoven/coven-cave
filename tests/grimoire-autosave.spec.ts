import { installOfflineDaemon } from "./fixtures/daemon-connection";
import { expect, test, type Page } from "@playwright/test";

// Grimoire MdEditor autosave — behavioral e2e (cave-78l, follow-up to cave-b2v).
//
// cave-b2v shipped debounced autosave for the Grimoire's knowledge and journal
// editors with source-scan tests only. This spec proves the runtime behavior:
//
//   1. Typing in a journal reflection fires a debounced POST /api/journal with
//      NO explicit Save click.
//   2. Typing in a knowledge entry fires a debounced POST /api/knowledge the
//      same way.
//   3. The memory editor stays explicit-save: typing never auto-PUTs
//      /api/memory/file (agents write those roots concurrently; a silent
//      autosave would race the mtime conflict guard).
//
// Daemon-less (COVEN_CAVE_E2E=1): every Grimoire data source is mocked via
// page.route. The editor is pinned to MARKDOWN mode through its
// `cave:md-editor:mode` preference so the spec drives the CodeMirror editor
// and never mounts Milkdown Crepe — the heavy visual editor whose cold
// compile made the crash-sweep flaky (cave-ae7).

const KNOWLEDGE_ENTRY = {
  id: "release-checklist",
  title: "Release checklist",
  tags: ["release"],
  scope: "global",
  enabled: true,
  body: [
    "Stamp the version everywhere.",
    "See [[Operations guide]] for the handoff.",
    ...Array.from({ length: 80 }, (_, index) => `Release note ${index + 1}: verify the packaged artifact.`),
  ].join("\n\n"),
};

const OPERATIONS_GUIDE = {
  id: "operations-guide",
  title: "Operations guide",
  tags: ["operations"],
  scope: "global",
  enabled: true,
  body: "Hand the release to the on-call operator.",
};

const INCIDENT_PLAYBOOK = {
  id: "incident-playbook",
  title: "Incident playbook",
  tags: ["operations"],
  scope: "global",
  enabled: true,
  body: "Stabilize the service before changing it.",
};

const MEMORY_ENTRY = {
  relPath: "memory/notes.md",
  fullPath: "/home/e2e/.coven/memory/notes.md",
  modified: new Date().toISOString(),
  sourceKindLabel: "Coven native memory",
  rootLabel: "Coven memory",
};

const JOURNAL_DAY = "2026-07-01";

const EMPTY_RUNNING_ACTIVITY = {
  ok: true,
  generatedAt: "2026-07-01T00:00:00.000Z",
  total: 0,
  items: [],
  sources: {
    sessions: { ok: true, count: 0 },
    board: { ok: true, count: 0 },
    automations: { ok: true, count: 0 },
    flows: { ok: true, count: 0 },
    workflows: { ok: true, count: 0 },
  },
  unavailable: [],
} as const;

async function gotoGrimoire(page: Page, readyTimeout = 60_000, extraDocuments = 0, extraMemories = 0) {
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
    window.localStorage.setItem("cave:first-use:suppressed", "1");
    // These fixtures are shared Coven memory and coven-wide journal entries,
    // so save the All projects / All familiars view rather than inheriting
    // the installation's configured default familiar scope.
    window.localStorage.setItem("cave:workspace:project-scope:v1", "null");
    window.localStorage.setItem("cave:workspace:familiar-scope-by-project:v1", JSON.stringify({ "__all-projects__": [] }));
    // Pin the shared MdEditor to MARKDOWN (CodeMirror) mode — typing goes
    // through the same updateRaw → debounce → save pipeline as VISUAL mode,
    // without Milkdown's cold-compile flake.
    window.localStorage.setItem("cave:md-editor:mode", "markdown");
  });
  await page.route(/\/api\/running-activity(?:\?.*)?$/, (route) => {
    expect(route.request().method()).toBe("GET");
    return route.fulfill({ json: EMPTY_RUNNING_ACTIVITY });
  });
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({ json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active" }] } }),
  );
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
  await page.route("**/api/knowledge**", (route) => {
    if (route.request().method() === "POST") {
      knowledgePosts.push(route.request().postDataJSON());
      return route.fulfill({ json: { ok: true, entry: { ...KNOWLEDGE_ENTRY } } });
    }
    return route.fulfill({ json: { ok: true, entries: [KNOWLEDGE_ENTRY, OPERATIONS_GUIDE, INCIDENT_PLAYBOOK,
      ...Array.from({ length: extraDocuments }, (_, index) => ({ ...OPERATIONS_GUIDE, id: `extra-${index}`, title: `Reference ${index}` })),
    ] } });
  });
  await page.route("**/api/memory", (route) => route.fulfill({ json: { ok: true, entries: [MEMORY_ENTRY,
    ...Array.from({ length: extraMemories }, (_, index) => ({ ...MEMORY_ENTRY, fullPath: `/home/e2e/.coven/memory/draft-${index}.md`, relPath: `memory/draft-${index}.md` })),
  ] } }));
  await page.route("**/api/memory/file**", (route) => {
    if (route.request().method() === "PUT") {
      memoryPuts.push(route.request().postDataJSON());
      return route.fulfill({ json: { ok: true, mtimeMs: 2000 } });
    }
    return route.fulfill({
      json: {
        ok: true,
        path: MEMORY_ENTRY.fullPath,
        revealed: true,
        text: "Remember the thing.",
        redactions: [],
        rawLength: 19,
        mtimeMs: 1000,
      },
    });
  });
  await page.route("**/api/journal**", (route) => {
    const req = route.request();
    if (req.method() === "POST") {
      return route.fulfill({ json: { ok: true, date: JOURNAL_DAY } });
    }
    if (new URL(req.url()).searchParams.get("date")) {
      return route.fulfill({
        json: {
          ok: true,
          date: JOURNAL_DAY,
          exists: true,
          entry: { reflectedBy: null, generatedAt: null, reflection: "Shipped the grimoire." },
          modified: null,
          stats: [],
          context: null,
        },
      });
    }
    return route.fulfill({
      json: { ok: true, days: [{ date: JOURNAL_DAY, preview: "Shipped the grimoire.", reflectedBy: null, modified: null }] },
    });
  });

  await page.goto("/?mode=grimoire");
  await page.waitForSelector(".grimoire-view", { timeout: readyTimeout });
}

/** The navigator rail. Row clicks scope here: with no open tabs the main pane
 *  shows the Knowledge launcher, whose recents duplicate the rail rows'
 *  accessible names (strict mode would reject the bare getByRole match). */
function rail(page: Page) {
  return page.locator(".grimoire-view aside");
}

// PUT bodies captured by the memory-file mock, reset per test (the negative
// case asserts none arrive while typing).
let memoryPuts: Array<Record<string, unknown>> = [];
let knowledgePosts: Array<Record<string, unknown>> = [];

test.beforeEach(() => {
  memoryPuts = [];
  knowledgePosts = [];
});

/** Documents open in the reader; switch the active one into the editor. */
async function startEditing(page: Page) {
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("button", { name: "Done", exact: true })).toBeVisible();
}

/** Click into the last CodeMirror line (the document body — below any
 *  frontmatter) and type there. */
async function typeInEditor(page: Page, text: string) {
  const lastLine = page.locator(".grimoire-view .cm-line").last();
  await lastLine.waitFor({ timeout: 30_000 });
  await lastLine.click();
  await page.keyboard.type(text);
}

test("Memories Library opens familiar-scoped files and saves against the version that was read", async ({ page }) => {
  await gotoGrimoire(page);
  await page.route("**/api/memory?familiarId=nova", route =>
    route.fulfill({ json: { ok: true, entries: [{ ...MEMORY_ENTRY, familiarId: "nova" }] } }),
  );
  await page.getByRole("button", { name: "More Memories actions" }).click();
  await page.getByRole("menuitem", { name: "Familiar memory", exact: true }).click();
  const inspector = page.getByRole("dialog", { name: "Familiar memory" });
  await expect(inspector).toContainText("Remember the thing.");
  await inspector.getByText("Edit", { exact: true }).click();
  const edit = inspector.getByRole("textbox", { name: "Edit memory file" });
  await edit.fill("Keep the Library and familiar memory in sync.");
  await edit.press("Tab");
  await expect.poll(() => memoryPuts).toEqual([expect.objectContaining({
    path: MEMORY_ENTRY.fullPath, expectedMtimeMs: 1000, text: "Keep the Library and familiar memory in sync.",
  })]);
  await page.keyboard.press("Escape");
  await expect(inspector).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Library", exact: true })).toHaveAttribute("aria-selected", "true");
});

test.describe("grimoire autosave (desktop)", () => {
  test("Memories reading surfaces fit narrow panes across supported theme modes", async ({ page }, testInfo) => {
    await gotoGrimoire(page);
    const capture = async (surface: string) => {
      for (const [mode, theme] of [["dark", "coven"], ["light", "coven"], ["dark", "claymorphism"]]) {
        await page.evaluate(({ mode, theme }) => {
          document.documentElement.dataset.mode = mode;
          document.documentElement.dataset.theme = theme;
        }, { mode, theme });
        await page.screenshot({ path: testInfo.outputPath(`${surface}-${mode}-${theme}.png`), animations: "disabled" });
      }
      await page.setViewportSize({ width: 640, height: 900 });
      await expect(page.locator(".grimoire-view")).toBeVisible();
      expect(await page.locator(".grimoire-view").evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`${surface}-narrow.png`), animations: "disabled" });
      await page.setViewportSize({ width: 1280, height: 720 });
    };
    await capture("library");
    await rail(page).getByRole("button", { name: /Release checklist/ }).click();
    await expect(page.getByRole("region", { name: "Document reader" })).toContainText("Stamp the version");
    await capture("stitch-reader");
    await rail(page).getByRole("button", { name: /notes\.md/ }).click();
    await expect(page.getByRole("region", { name: "Document reader" })).toContainText("Remember the thing");
    await capture("memory-reader");
    await page.getByRole("tablist", { name: "Memories view" }).getByRole("tab", { name: "Journal", exact: true }).click();
    await expect(page.getByRole("region", { name: "Journal entry" })).toBeVisible();
    await capture("journal");
  });

  test("Memories home separates Continue, Recall, and Weave", async ({ page }) => {
    await gotoGrimoire(page);

    await expect(page.getByRole("heading", { name: "Continue", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Recall", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Weave", exact: true })).toBeVisible();
    await expect(page.locator(".gl-thread")).toHaveCount(1);
    await expect(page.locator(".gl-banner, .gl-bento")).toHaveCount(0);

    await expect(page.getByRole("tab", { name: "Library", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("searchbox", { name: "Search memories" })).toHaveCount(1);
    await expect(page.getByRole("textbox", { name: "URL to capture" })).toBeVisible();
    await expect(rail(page).getByRole("region", { name: "Journal" })).toHaveCount(0);

    await page.getByRole("button", { name: "More Memories actions" }).click();
    await expect(page.getByRole("menuitem", { name: "Weaves" })).toHaveAttribute("href", "/weaves");
    await expect(page.getByRole("menuitem", { name: "Blank entry" })).toBeVisible();
  });

  test("journal reflections autosave after the debounce — no Save click", async ({ page }) => {
    await gotoGrimoire(page);
    await page
      .getByLabel("Recall")
      .getByRole("button", { name: /Journal.*Shipped the grimoire\./ })
      .click();
    await startEditing(page);

    const posted = page.waitForRequest(
      (req) => req.method() === "POST" && req.url().includes("/api/journal"),
      { timeout: 15_000 },
    );
    await typeInEditor(page, " More reflection.");
    const req = await posted;

    const body = req.postDataJSON() as { date?: string; reflection?: string };
    expect(body.date).toBe(JOURNAL_DAY);
    expect(body.reflection).toContain("More reflection.");
  });

  test("knowledge entries autosave after the debounce — no Save click", async ({ page }) => {
    await gotoGrimoire(page);
    await rail(page).getByRole("button", { name: /Release checklist/ }).click();
    await startEditing(page);

    const posted = page.waitForRequest(
      (req) => req.method() === "POST" && req.url().includes("/api/knowledge"),
      { timeout: 15_000 },
    );
    await typeInEditor(page, " Tag the release.");
    const req = await posted;

    const body = req.postDataJSON() as { id?: string; body?: string };
    expect(body.id).toBe(KNOWLEDGE_ENTRY.id);
    expect(body.body).toContain("Tag the release.");
  });

  test("documents open in the reader; Edit and Escape switch modes over the live draft", async ({ page }) => {
    test.setTimeout(120_000);
    await gotoGrimoire(page, 90_000);
    await rail(page).getByRole("button", { name: /Release checklist/ }).click();

    // Reading is the default: the shared document reader, no editor.
    const reader = page.getByRole("region", { name: "Document reader" });
    await expect(reader).toBeVisible({ timeout: 30_000 });
    await expect(reader.getByText("Stamp the version everywhere.")).toBeVisible();
    await expect(page.locator(".grimoire-view .cm-editor")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();

    // E from the reader enters the editor.
    await reader.focus();
    await page.keyboard.press("e");
    await expect(page.getByRole("button", { name: "Done", exact: true })).toBeVisible();
    const titleLine = page.locator(".grimoire-view .cm-line").filter({ hasText: "title: Release checklist" });
    await titleLine.click();
    await page.keyboard.press("Home");
    await page.keyboard.press("Shift+End");
    await page.keyboard.type("title: Release readiness");
    // This link exists only in the editor's draft until autosave lands; the
    // reader must follow the live draft, not the persisted entry.
    await typeInEditor(page, " See [[Incident playbook]].");

    // Escape returns to reading with the draft rendered.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
    await expect(reader).toBeVisible();
    await expect(reader.getByRole("heading", { name: "Release readiness" })).toBeVisible();
    await expect(reader.getByText(/See\s+Incident playbook/)).toBeVisible();
    await expect(page.locator(".grimoire-view .cm-editor")).toBeHidden();
    // Autosave still owns the write; reading never adds one.
    await expect.poll(() => knowledgePosts.length, { timeout: 10_000 }).toBe(1);
    await page.waitForTimeout(1_500);
    expect(knowledgePosts).toHaveLength(1);

    // The links strip keeps both the stored link and the one the draft added.
    await expect(page.locator(".grimoire-doc-links")).toContainText("Operations guide");
    await expect(page.locator(".grimoire-doc-links")).toContainText("Incident playbook");

    // A resolved [[wiki-link]] inside the reader's prose opens its document in
    // place. (This mock never applies the autosaved POST, so once the draft is
    // released the reader shows the fixture's stored body and its link.)
    await reader.getByRole("button", { name: "Operations guide", exact: true }).click();
    await expect(
      page.getByRole("region", { name: "Document reader" }).getByRole("heading", { name: "Operations guide" }),
    ).toBeVisible();

    await page.setViewportSize({ width: 320, height: 720 });
    const compactHeader = page.locator(".grimoire-header");
    await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "More Memories actions" })).toBeVisible();
    expect(await compactHeader.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  });

  test("Focus reading gives the active document the full canvas and returns with Escape", async ({ page }) => {
    test.setTimeout(120_000);
    await gotoGrimoire(page, 90_000);
    await page.getByRole("button", { name: "Focus Memories", exact: true }).click();
    await rail(page).getByRole("button", { name: /Release checklist/ }).click();
    await expect(page.getByRole("region", { name: "Document reader" })).toBeVisible({ timeout: 30_000 });

    await page.getByRole("button", { name: "More Memories actions" }).click();
    await page.getByRole("menuitem", { name: "Focus reading" }).click();
    await expect(page.locator(".grimoire-view")).toHaveClass(/grimoire-view--reader/);
    await expect(page.locator(".grimoire-view aside")).toBeHidden();
    await expect(page.getByRole("button", { name: "Exit focus reading" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Document reader" }).getByText("Stamp the version everywhere.")).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(page.locator(".grimoire-view")).not.toHaveClass(/grimoire-view--reader/);
    await expect(page.locator(".grimoire-view aside")).toBeVisible();
    const exitPageFocus = page.getByRole("button", { name: "Exit Memories focus", exact: true });
    await expect(exitPageFocus).toBeVisible();
    await exitPageFocus.press("Escape");
    await expect(page.getByRole("button", { name: "Focus Memories", exact: true })).toBeFocused();
    expect(knowledgePosts).toHaveLength(0);
  });

  test("closing an unsaved title draft restores the persisted Reader title on reopen", async ({ page }) => {
    await gotoGrimoire(page);
    await rail(page).getByRole("button", { name: /Release checklist/ }).click();
    await startEditing(page);

    const titleLine = page.locator(".grimoire-view .cm-line").filter({ hasText: "title: Release checklist" });
    await titleLine.click();
    await page.keyboard.press("Home");
    await page.keyboard.press("Shift+End");
    await page.keyboard.type("title: Discard this title");
    await page.getByRole("button", { name: "Close Release checklist (unsaved changes)" }).click();
    await page.getByRole("button", { name: "Close tab", exact: true }).click();

    // Reopening reads the persisted entry, not the discarded draft.
    await rail(page).getByRole("button", { name: /Release checklist/ }).click();
    const reader = page.getByRole("region", { name: "Document reader" });
    await expect(reader.getByRole("heading", { name: "Release checklist" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Discard this title" })).toHaveCount(0);
    expect(knowledgePosts).toHaveLength(0);
  });

  test("opening a ninth document retains an older unsaved memory tab", async ({ page }) => {
    await gotoGrimoire(page, 60_000, 8);
    await rail(page).getByRole("button", { name: /notes\.md/ }).click();
    await startEditing(page);
    await typeInEditor(page, " Keep my oldest draft.");
    await expect(page.getByText("Unsaved changes")).toBeVisible();
    for (let index = 0; index < 8; index++) {
      await rail(page).getByRole("button", { name: new RegExp(`Reference ${index}`) }).click();
    }
    await expect(page.getByRole("tab", { name: "notes.md", exact: true })).toBeVisible();
    await expect(page.getByRole("tablist", { name: "Open documents" }).getByRole("tab")).toHaveCount(8);
    await page.getByRole("tab", { name: "notes.md", exact: true }).click();
    await expect(page.locator(".cm-content:visible")).toContainText("Keep my oldest draft.");
    expect(memoryPuts).toHaveLength(0);
  });

  test("a full set of dirty tabs refuses another document without losing drafts", async ({ page }) => {
    await gotoGrimoire(page, 60_000, 0, 8);
    for (let index = 0; index < 8; index++) {
      await rail(page).getByRole("button", { name: new RegExp(`draft-${index}\\.md`) }).click();
      await startEditing(page);
      await typeInEditor(page, ` Keep draft ${index}.`);
      await expect(page.getByRole("button", { name: `Close draft-${index}.md (unsaved changes)` })).toBeVisible();
    }
    await rail(page).getByRole("button", { name: /Release checklist/ }).click();
    await expect(page.locator(".grimoire-view").getByRole("alert")).toContainText("Save or close an unsaved document");
    await expect(page.getByRole("tablist", { name: "Open documents" }).getByRole("tab")).toHaveCount(8);
    await expect(page.getByRole("tab", { name: "Release checklist", exact: true })).toHaveCount(0);
    await page.getByRole("tab", { name: "draft-0.md", exact: true }).click();
    await expect(page.locator(".cm-content:visible")).toContainText("Keep draft 0.");
    expect(memoryPuts).toHaveLength(0);
  });

  test("unsaved memory survives switching to Relations and Journal", async ({ page }) => {
    await gotoGrimoire(page);
    await rail(page).getByRole("button", { name: /notes\.md/ }).click();
    await startEditing(page);
    await typeInEditor(page, " Retain this unsaved decision.");
    await expect(page.getByText("Unsaved changes")).toBeVisible();
    for (const view of ["Relations", "Journal"]) {
      await page.getByRole("tablist", { name: "Memories view" }).getByRole("tab", { name: view, exact: true }).click();
      await page.getByRole("tablist", { name: "Memories view" }).getByRole("tab", { name: "Library", exact: true }).click();
      await expect(page.locator(".cm-content:visible")).toContainText("Retain this unsaved decision.");
      await expect(page.getByText("Unsaved changes")).toBeVisible();
    }
    expect(memoryPuts).toHaveLength(0);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => memoryPuts.length).toBe(1);
    expect(memoryPuts[0].text).toContain("Retain this unsaved decision.");
  });

  for (const choice of ["Keep my draft", "Take disk version", "Merge both", "Back to editing"]) {
    test(`memory conflict: ${choice}`, async ({ page }) => {
      await installOfflineDaemon(page);
      await gotoGrimoire(page);
      await expect(page.getByRole("button", { name: /^Connection status — Daemon offline/ })).toBeVisible();
      const disk = "A concurrent disk revision.";
      await page.route("**/api/memory/file", async route => {
        if (route.request().method() !== "PUT") return route.fallback();
        memoryPuts.push(route.request().postDataJSON());
        if (memoryPuts.length === 1) {
          return route.fulfill({ status: 409, json: { ok: false, currentText: disk, currentMtimeMs: 2000 } });
        }
        return route.fulfill({ json: { ok: true, mtimeMs: 3000 } });
      });
      await rail(page).getByRole("button", { name: /notes\.md/ }).click();
      await startEditing(page);
      await typeInEditor(page, " Local observation.");
      await page.getByRole("button", { name: "Save", exact: true }).click();
      const action = page.getByRole("button", { name: choice, exact: true });
      await action.click();
      await expect(action).toHaveCount(0);
      const editor = page.locator(".grimoire-view .cm-content");
      if (choice === "Keep my draft") {
        await expect.poll(() => memoryPuts.length).toBe(2);
        expect(memoryPuts[1]).toMatchObject({ expectedMtimeMs: 2000, text: memoryPuts[0].text });
      } else {
        await expect(editor).toContainText(choice === "Take disk version" ? disk : "Local observation.");
        if (choice === "Merge both") await expect(editor).toContainText(disk);
        expect(memoryPuts).toHaveLength(1);
      }
    });
  }

  test("memory files never autosave — typing leaves the draft unsaved", async ({ page }) => {
    await gotoGrimoire(page);
    await rail(page).getByRole("button", { name: /notes\.md/ }).click();
    await startEditing(page);

    await typeInEditor(page, " A new fact.");
    // The editor tracks the draft as dirty (manual-save surface)…
    await expect(page.getByText("Unsaved changes")).toBeVisible();
    // …and well past the 1.2s autosave debounce, still nothing was written.
    await page.waitForTimeout(3_500);
    expect(memoryPuts).toHaveLength(0);
    await expect(page.getByText("Unsaved changes")).toBeVisible();

    // The explicit Save path still works and is the only write.
    await page.getByRole("button", { name: /^Save$/ }).click();
    await expect.poll(() => memoryPuts.length, { timeout: 10_000 }).toBe(1);
    const body = memoryPuts[0] as { path?: string; text?: string; expectedMtimeMs?: number };
    expect(body.path).toBe(MEMORY_ENTRY.fullPath);
    expect(body.text).toContain("A new fact.");
    expect(body.expectedMtimeMs).toBe(1000);
  });
});
