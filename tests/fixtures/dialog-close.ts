import { expect, test, type Locator } from "@playwright/test";

export async function checkDialogClose(opener: Locator, dialog: Locator, name: string, openKey: "Enter" | "Space" = "Enter") {
  await opener.press(openKey);
  const close = dialog.getByRole("button", { name, exact: true });
  await expect(close).toHaveAttribute("data-slot", "button");
  await close.focus();
  await expect(close).toBeFocused();
  await expect(close).toHaveCSS("outline-style", "solid");
  const { width, height, minimum } = await close.evaluate(button => {
    const bounds = button.getBoundingClientRect();
    return { width: bounds.width, height: bounds.height, minimum: matchMedia("(pointer: coarse)").matches ? 44 : 32 };
  });
  expect(width).toBeGreaterThanOrEqual(minimum);
  expect(height).toBeGreaterThanOrEqual(minimum);
  const title = (await dialog.getAttribute("aria-label")) ?? name;
  await dialog.screenshot({ path: test.info().outputPath(title.replace(/[^a-z0-9]+/gi, "-") + ".png"), animations: "disabled" });
  await close.click();
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  await opener.press("Enter");
  await expect(dialog).toBeVisible();
  await expect.poll(() => dialog.evaluate(element => element.contains(document.activeElement))).toBe(true);
  await dialog.page().keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
}
