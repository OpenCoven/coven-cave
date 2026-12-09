import { expect, test } from "@playwright/test";

import { openStorageSettings } from "./fixtures/settings-storage";

test.use({ serviceWorkers: "block" });

test("Storage ranks Cave's folders largest first, with capped areas as lower bounds", async ({ page }) => {
  await openStorageSettings(page);
  const storage = page.getByRole("group", { name: "Storage", exact: true });
  const chart = storage.getByRole("img", { name: /^Bar chart, storage by area, 3 areas, largest first/ });
  await expect(chart).toBeVisible();
  await expect(chart).toHaveAttribute(
    "aria-label",
    "Bar chart, storage by area, 3 areas, largest first, total at least 174 MB: Familiar workspaces at least 120 MB, Chat transcripts 48 MB, Familiar memory 6.0 MB.",
  );
  await expect(storage.getByText("Cave's folders use at least 174 MB on this computer. Largest first.")).toBeVisible();

  await storage.getByRole("button", { name: /Data table/ }).click();
  const rows = storage.getByRole("table").getByRole("row");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(1)).toContainText("Familiar workspaces");
  await expect(rows.nth(1)).toContainText("at least 5,000 files");
  await expect(storage.getByRole("link", { name: "Review sessions" })).toHaveAttribute("href", "/?mode=agents");
});

test("a failed scan says so, and Retry recovers the chart", async ({ page }) => {
  const mock = await openStorageSettings(page, { fail: true });
  const storage = page.getByRole("group", { name: "Storage", exact: true });
  await expect(storage.getByRole("alert")).toContainText("Couldn't load storage");
  await expect(storage.getByRole("img")).toHaveCount(0);
  mock.fail(false);
  await storage.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(storage.getByRole("img", { name: /^Bar chart, storage by area/ })).toBeVisible();
  await expect(storage.getByRole("alert")).toHaveCount(0);
});

test("nothing stored reads as an empty state with a next step, and Rescan reads again", async ({ page }) => {
  const mock = await openStorageSettings(page, { areas: [] });
  const storage = page.getByRole("group", { name: "Storage", exact: true });
  await expect(storage.getByText("Nothing stored yet")).toBeVisible();
  await expect(storage.getByRole("button", { name: /Data table/ })).toHaveCount(0);
  const before = mock.reads();
  await storage.getByRole("button", { name: "Rescan", exact: true }).click();
  await expect.poll(() => mock.reads()).toBeGreaterThan(before);
});
