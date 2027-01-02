import { expect, type Locator, type Page } from "@playwright/test";

// The message box's one project and model button (#7312) and the menu it opens.
type Row = "Project" | "Harness" | "Model" | "Thinking" | "Thinking and speed" | "Speed" | "Worktree" | "Branch";

/** Its name reads "Project and model: <project · access>, <harness>, <model>". */
export const contextButton = (scope: Page | Locator) => scope.getByRole("button", { name: /^Project and model: / });
export const contextMenu = (page: Page) => page.getByRole("menu", { name: "Project and model", exact: true });
/** A row's name reads "<Row>: <current value>". */
export const contextRow = (page: Page, row: Row) => contextMenu(page).getByRole("menuitem", { name: `${row}: ` });

/** By keyboard: on a phone a tap takes focus from the message box, which folds
 *  the button away before it can be reached. */
export async function openContextMenu(page: Page, scope: Page | Locator) {
  const button = contextButton(scope);
  await expect(button).toBeVisible({ timeout: 45_000 });
  await button.focus();
  await button.press("Enter");
  await expect(contextMenu(page)).toBeVisible();
}

/** Opens the picker behind a row. */
export async function openContext(page: Page, scope: Page | Locator, row: Row) {
  await openContextMenu(page, scope);
  await contextRow(page, row).press("Enter");
  await expect(contextMenu(page)).toBeHidden();
}

/** Reads a row's current value, then closes the menu again. */
export async function expectContext(page: Page, scope: Page | Locator, row: Row, value: string) {
  await openContextMenu(page, scope);
  await expect(contextRow(page, row)).toHaveAccessibleName(`${row}: ${value}`, { timeout: 10_000 });
  await page.keyboard.press("Escape");
  await expect(contextButton(scope)).toBeFocused();
}
