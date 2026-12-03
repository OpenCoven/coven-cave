import { expect, test } from "@playwright/test";

test("the records table announces a partial selection and supports selecting all from the keyboard", { tag: "@canonical-checkbox" }, async ({ page }, info) => {
  await page.goto("/aesthetic/beautiful#records-table");
  const table = page.locator("#records-table");
  const all = table.getByRole("checkbox", { name: "Select all companies" });
  const rows = table.getByRole("checkbox").filter({ visible: true });
  await expect(all).toHaveAttribute("data-slot", "checkbox");
  const first = rows.nth(1);
  await first.focus();
  await first.press("Space");
  await expect(all).toHaveAttribute("aria-checked", "mixed");
  if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
    expect(await first.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  }
  expect(await table.evaluate(el => el.getBoundingClientRect().right <= window.innerWidth)).toBe(true);
  const scroller = table.getByLabel("Companies table.", { exact: false });
  if (await scroller.evaluate(el => el.clientWidth <= 512)) {
    await scroller.evaluate(el => { el.scrollLeft = el.scrollWidth; });
    await expect(table.getByRole("columnheader", { name: "Links" })).toBeInViewport();
    await expect(all).not.toBeInViewport();
    await scroller.evaluate(el => { el.scrollLeft = 0; });
  }
  await all.focus();
  await table.screenshot({ path: info.outputPath("records-mixed.png"), animations: "disabled" });
  await all.press("Space");
  await expect(all).toBeChecked();
  await expect(table.getByRole("checkbox", { checked: false })).toHaveCount(0);
  await all.press("Space");
  await expect(table.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(all).toBeFocused();
});
