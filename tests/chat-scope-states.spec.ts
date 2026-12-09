import { expect, test, type Page } from "@playwright/test";
import { filterByFamiliar } from "./chat-context-fixture";
import { openChatFilter } from "./fixtures/chat-filter";
import { setupChatScope } from "./fixtures/chat-scope";

// #5585: a project-scoped chat list tells loading apart from failure, and the
// open chat stays reachable when the familiar filter would hide it.

const rail = (page: Page) => page.locator('aside[aria-label="Chat threads"] .chat-sidebar');

test("All chats remains readable while the saved actor project is loading", async ({ page }) => {
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  await setupChatScope(page, { includeSage: true, project: "beta", scopedProjects: "hold", release: released });
  await expect(rail(page).locator(".cnav__thread-main").filter({ hasText: "Scope thread B" })).toBeVisible({ timeout: 30_000 });
  await expect(rail(page).getByText("Loading this project's chats…")).toHaveCount(0);
  const filter = await openChatFilter(page);
  await filter.controls.getByRole("button", { name: /^Switch familiar/ }).click();
  await expect(page.getByRole("option").filter({ hasText: "Sage" })).toBeVisible();
  release();
});

test("All chats remains readable when the saved actor project fetch fails", async ({ page }) => {
  await setupChatScope(page, { includeSage: true, project: "beta", scopedProjects: "fail" });
  await expect(rail(page).locator(".cnav__thread-main").filter({ hasText: "Scope thread B" })).toBeVisible({ timeout: 30_000 });
  await expect(rail(page).getByText("Project context is unavailable. Choose another project or retry.")).toHaveCount(0);
});

test("the open chat stays reachable when the familiar filter would hide it (#5585)", async ({ page }) => {
  await setupChatScope(page, { includeSage: true });
  await rail(page).locator(".cnav__thread-main").filter({ hasText: "Scope thread A" }).first().click();
  await expect(page.getByTestId("chat-main").getByText("scope-a opened")).toBeVisible({ timeout: 30_000 });

  await filterByFamiliar(page, "Sage");
  const outside = rail(page).getByRole("region", { name: "Open chat outside these filters" });
  await expect(outside.getByText("Outside these filters")).toBeVisible({ timeout: 30_000 });
  await expect(outside.locator(".cnav__thread-main").filter({ hasText: "Scope thread A" })).toBeVisible();
  await expect(rail(page).locator(".cnav__thread-main").filter({ hasText: "Scope thread B" })).toBeVisible();
});
