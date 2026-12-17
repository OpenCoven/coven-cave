import { expect, test, type Page } from "@playwright/test";

import { openProject, openProjectsPage } from "./fixtures/projects-page";

// Project settings (#7130): the window says where the folder is and asks for
// Touch ID only when that changed. Runs on phones too (MOBILE_SURFACE_SPECS).
test.use({ serviceWorkers: "block", timezoneId: "UTC" });

const folderRow = (page: Page) => page.getByRole("region", { name: "Project folder" });

/** The settings window, from a familiar's own Projects list. */
async function openSettingsWindow(page: Page, project: string) {
  await openProject(page, project);
  await page.getByRole("tab", { name: /^Access/ }).click();
  await page.getByRole("button", { name: "Per-familiar access" }).click();
  // The Familiar page opens on everyone until the saved familiar is read, then
  // swaps to them. Only the second page is the one a person would use.
  await expect(page.getByRole("tablist", { name: "Familiar sections" }).getByRole("tab", { name: "Studio" })).toBeVisible();
  await page.getByRole("button", { name: `Project settings — ${project}` }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

test("a folder still in its place is stated, never asked about", async ({ page }) => {
  const store = await openProjectsPage(page);
  const dialog = await openSettingsWindow(page, "Coven Cave");
  const folder = dialog.getByRole("region", { name: "Project folder" });
  await expect(folder).toContainText("Folder confirmed");
  await expect(folder).toContainText("Chats start only inside this folder.");
  await expect(folder.getByRole("button")).toHaveCount(1);
  await expect(folder.getByRole("button", { name: "Copy folder path" })).toBeVisible();
  expect(store.requests.filter((request) => request.method === "PUT")).toEqual([]);

  // The face and the name are one thing, side by side, and nothing scrolls sideways.
  const name = (await dialog.getByRole("textbox", { name: "Name" }).boundingBox())!;
  const face = (await dialog.locator(".project-settings__avatar").boundingBox())!;
  expect(face.x + face.width).toBeLessThan(name.x);
  expect(face.y).toBeLessThan(name.y + name.height);
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});

test("help and warnings appear only when they say something", async ({ page }) => {
  await openProjectsPage(page);
  const dialog = await openSettingsWindow(page, "Coven Cave");
  await expect(dialog).not.toContainText("Saving");
  await expect(dialog).not.toContainText("revokes its access grants");
  const repository = dialog.getByRole("textbox", { name: /^GitHub repository/ });
  await repository.fill("acme/elsewhere");
  await expect(dialog).toContainText("Saving links acme/elsewhere.");
  await repository.fill("");
  await expect(dialog).toContainText("Saving unlinks the repository.");

  await dialog.getByRole("button", { name: "Remove project" }).click();
  await expect(dialog).toContainText("The folder on disk is untouched.");
  await expect(dialog.getByRole("button", { name: "Keep project" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("button", { name: "Remove project" })).toBeFocused();
});

test("a moved folder shows its new place and confirms it once, on the Settings tab", async ({ page }) => {
  const store = await openProjectsPage(page, { folders: { "repo-cave": "/volumes/new/coven-cave" } });
  await openProject(page, "Coven Cave");
  await page.getByRole("tab", { name: /^Settings/ }).click();
  await expect(folderRow(page)).toContainText("This folder moved");
  await expect(folderRow(page)).toContainText("/volumes/new/coven-cave");
  await folderRow(page).getByRole("button", { name: "Confirm new place" }).click();
  await expect(folderRow(page)).toContainText("Folder confirmed");
  await expect(folderRow(page).getByRole("button", { name: /^Confirm/ })).toHaveCount(0);
  expect(store.requests.filter((request) => request.method === "PUT")).toEqual([
    { method: "PUT", path: "/api/projects/repo-cave", body: { confirmRoot: true } },
  ]);
});

test("a missing folder says what to do and can be checked again", async ({ page }) => {
  const store = await openProjectsPage(page, { folders: { "repo-cave": null } });
  await openProject(page, "Coven Cave");
  await page.getByRole("tab", { name: /^Settings/ }).click();
  await expect(folderRow(page)).toContainText("Folder not found");
  delete store.folders["repo-cave"];
  await folderRow(page).getByRole("button", { name: "Check again" }).click();
  await expect(folderRow(page)).toContainText("Folder confirmed");
});

test("choosing the last tab scrolls the tabs, not the page", async ({ page }) => {
  await openProjectsPage(page);
  await openProject(page, "Coven Cave");
  const tab = page.getByRole("tab", { name: /^Settings/ });
  await tab.click();
  await expect(folderRow(page)).toBeVisible();
  // The page clips its overflow, so a shifted page looks fine to the document.
  expect(await page.locator(".cave-projects__detail").evaluate((el) => {
    const shifted: number[] = [];
    for (let node = el as HTMLElement | null; node; node = node.parentElement) shifted.push(node.scrollLeft);
    return Math.max(...shifted);
  })).toBe(0);
  const box = (await tab.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  const back = (await page.getByRole("navigation", { name: "Breadcrumb" }).boundingBox())!;
  expect(back.x).toBeGreaterThan(0);
});
