import { expect, test } from "@playwright/test";

test("a failed roster read only offers recovery and an empty roster opens the canonical circle", async ({ page }) => {
  let roster: "failed" | "empty" | "healthy" = "failed";
  const writes: string[] = [];
  await page.route("**/api/familiars", route => {
    if (route.request().method() !== "GET") writes.push(route.request().method());
    if (roster === "failed") return route.fulfill({ status: 503, json: { ok: false } });
    return route.fulfill({ json: { ok: true, familiars: roster === "empty" ? [] : [{ id: "nova", display_name: "Nova" }] } });
  });
  await page.goto("/settings");
  const gate = page.getByRole("dialog", { name: "Workspace setup" });
  const summon = gate.getByRole("button", { name: "Summon a familiar" });
  await expect(gate.getByRole("alert")).toBeVisible();
  await expect(summon).toHaveCount(0);
  roster = "empty";
  await gate.getByRole("button", { name: "Retry" }).click();
  await summon.click();
  const circle = page.getByRole("dialog", { name: "Summoning circle" });
  await expect(circle).toBeVisible();
  await expect(gate).toHaveCount(0);
  await circle.getByRole("button", { name: "Cancel" }).click();
  await expect(summon).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(summon).toBeVisible();
  roster = "healthy";
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await gate.getByRole("button", { name: "Open workspace" }).click();
  await expect(page.getByRole("navigation", { name: "Settings sections", exact: true })).toBeVisible();
  expect(writes).toEqual([]);
});
