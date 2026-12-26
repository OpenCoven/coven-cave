import { expect, test, type Page } from "@playwright/test";

import { openProject, openProjectsPage } from "./fixtures/projects-page";

// A project's Sources tab: what a person sees and where the keyboard goes when
// they add, change or cannot change a source.
test.use({ serviceWorkers: "block", timezoneId: "UTC" });

const AT = "2026-08-01T12:00:00.000Z";

async function openSources(page: Page) {
  const state = {
    fail: false,
    damaged: false,
    sources: [{ id: "s1", kind: "note", title: "Glossary", body: "AFS: agent file system", enabled: true, addedBy: { kind: "human" }, createdAt: AT, updatedAt: AT }],
  };
  await openProjectsPage(page);
  await page.route("**/api/projects/*/sources**", async (route) => {
    const method = route.request().method();
    if (state.damaged) return route.fulfill({ status: 500, json: { ok: false, code: "project_sources_unreadable", error: "The sources file is damaged. Cave left it as it is." } });
    if (state.fail && method !== "GET") return route.fulfill({ status: 500, json: { ok: false, error: "The disk is full." } });
    if (method === "GET") return route.fulfill({ json: { ok: true, sources: state.sources } });
    if (method === "DELETE") { state.sources = []; return route.fulfill({ json: { ok: true, removed: true } }); }
    const body = route.request().postDataJSON();
    if (method === "PATCH") {
      state.sources = state.sources.map((source) => (source.id === body.sourceId ? { ...source, ...body } : source));
      return route.fulfill({ json: { ok: true, source: state.sources[0] } });
    }
    const source = { ...state.sources[0], ...body, id: "s2" };
    state.sources = [source, ...state.sources];
    return route.fulfill({ status: 201, json: { ok: true, source } });
  });
  await openProject(page, "Coven Cave");
  const open = () => page.getByRole("tab", { name: "Sources", exact: true }).click();
  return { state, open };
}

test("a change that fails says so on screen", async ({ page }) => {
  const { state, open } = await openSources(page);
  await open();
  const row = page.getByRole("listitem", { name: "Glossary" });
  state.fail = true;
  await row.hover();
  await row.getByRole("button", { name: "Turn off “Glossary”" }).click();
  await expect(row.getByText("The disk is full.")).toBeVisible();
  await row.getByRole("button", { name: "Remove “Glossary”" }).click();
  await expect(row.getByText("The disk is full.")).toHaveCount(0);
  await row.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(row.getByText("The disk is full.")).toBeVisible();

  state.fail = false;
  await row.getByRole("button", { name: "Cancel" }).click();
  await row.getByRole("button", { name: "Turn off “Glossary”" }).click();
  await expect(row.getByText("Off", { exact: true })).toBeVisible();
  await expect(row.getByText("The disk is full.")).toHaveCount(0);
});

test("the keyboard stays where the person was working", async ({ page }) => {
  const { open } = await openSources(page);
  await open();
  const add = page.getByRole("button", { name: "Add source" });
  await add.click();
  await expect(page.getByRole("textbox", { name: /^Title/ })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();

  await add.click();
  await page.getByRole("textbox", { name: /^Title/ }).fill("Checklist");
  await page.getByRole("textbox", { name: /^Text/ }).fill("Bump the version first.");
  await page.getByRole("button", { name: "Add source" }).click();
  await expect(page.getByRole("listitem", { name: "Checklist" })).toBeVisible();
  await expect(add).toBeFocused();

  const edit = page.getByRole("button", { name: "Edit “Glossary”" });
  await edit.focus();
  await edit.press("Enter");
  await page.keyboard.press("Escape");
  await expect(edit).toBeFocused();
  await edit.press("Enter");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeFocused();

  const remove = page.getByRole("button", { name: "Remove “Checklist”" });
  await remove.focus();
  await remove.press("Enter");
  await page.keyboard.press("Enter");
  await expect(remove).toBeFocused();
});

test("a damaged file is named, not shown as an empty list", async ({ page }) => {
  const { state, open } = await openSources(page);
  state.damaged = true;
  await open();
  await expect(page.getByText("The sources file is damaged. Cave left it as it is.")).toBeVisible();
  await expect(page.getByText("No sources yet")).toHaveCount(0);
  state.damaged = false;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByRole("listitem", { name: "Glossary" })).toBeVisible();
});

for (const width of [1280, 390]) {
  test(`the introduction leaves room for the list at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const { open } = await openSources(page);
    await open();
    await expect(page.getByRole("listitem", { name: "Glossary" })).toBeVisible();
    const intro = await page.locator(".project-sources__intro").boundingBox();
    expect(intro!.height).toBeLessThan(width < 600 ? 260 : 140);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}
