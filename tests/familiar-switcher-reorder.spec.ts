import { expect, test } from "@playwright/test";
import { setup } from "./chat-context-fixture";
import { openChatFilter } from "./fixtures/chat-filter";

// The reorder list loads on demand so the drag-and-drop library stays out of
// first load (#6814). This holds the behaviour that has to survive that:
// Reorder still opens a draggable list, the keyboard still moves a row, and
// the new order is saved and shown when reorder mode closes.
test("familiars reorder by keyboard from the switcher and the order is saved", async ({ page }) => {
  await setup(page);
  const filter = await openChatFilter(page);
  await filter.controls.getByRole("button", { name: /^Switch familiar/ }).click();
  const menu = page.getByRole("dialog", { name: "Familiars", exact: true });
  await expect(menu.getByRole("option").filter({ hasText: /Cody|Sage/ })).toHaveText([/Cody/, /Sage/]);

  await menu.getByRole("button", { name: "Reorder", exact: true }).click();
  const rows = menu
    .getByRole("list", { name: "Reorder familiars", exact: true })
    .getByRole("button", { name: /^Drag to reorder / });
  await expect(rows).toHaveText(["Cody", "Sage"]);

  // dnd-kit's keyboard sensor marks the row picked up at once but adds its
  // arrow-key listener in a timeout, and nothing on the page shows when that
  // has happened. On a busy runner an ArrowDown sent right after pick-up
  // arrives first and is lost (#6830), so press it until the move is
  // announced. Once Cody is over Sage, a further press has no row below to go to.
  const cody = rows.filter({ hasText: "Cody" });
  await cody.focus();
  await page.keyboard.press("Space");
  await expect(cody).toHaveAttribute("aria-pressed", "true");
  const movedOverSage = page.getByText("Draggable item cody was moved over droppable area sage.");
  await expect(async () => {
    await page.keyboard.press("ArrowDown");
    await expect(movedOverSage).toBeAttached({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await page.keyboard.press("Space");

  await expect(rows).toHaveText(["Sage", "Cody"]);
  await expect
    .poll(() => page.evaluate(() => window.localStorage.getItem("cave:familiar-order:v1")))
    .toBe(JSON.stringify(["sage", "cody"]));

  await menu.getByRole("button", { name: "Done", exact: true }).click();
  await expect(menu.getByRole("option").filter({ hasText: /Cody|Sage/ })).toHaveText([/Sage/, /Cody/]);
});
