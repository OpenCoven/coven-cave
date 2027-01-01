import { expect, test } from "@playwright/test";

test.describe.configure({ mode: "parallel" });
test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
  });
});

test("Backup accepts a file from the keyboard before a separate restore", async ({ page }, info) => {
  let restoreCalls = 0;
  await page.route("**/api/backup/restore", route => {
    restoreCalls++;
    return route.abort();
  });
  await page.goto("/settings#general", { waitUntil: "domcontentloaded" });
  const picker = page.getByLabel("Choose backup", { exact: true });
  const label = page.locator('[data-slot="file-picker-button"]').filter({ has: picker });
  await expect(picker).toBeEnabled();
  await expect(label).toHaveCSS("outline-style", "none");
  await page.getByLabel("Backup passphrase").focus();
  await page.keyboard.press("Tab");
  await expect(picker).toBeFocused();
  // The library draws keyboard focus as a solid outline, clear of the control.
  await expect(label).toHaveCSS("outline-style", "solid");
  await expect(label).toHaveCSS("outline-width", "2px");
  if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
    const box = await label.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.width).toBeGreaterThanOrEqual(44);
  }
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), picker.press("Enter")]);
  await chooser.setFiles({ name: "draft.ccbackup", mimeType: "application/octet-stream", buffer: Buffer.from("preview") });
  await expect(page.getByText("Selected draft.ccbackup")).toBeVisible();
  await expect(page.getByRole("button", { name: "Restore", exact: true })).toBeDisabled();
  expect(restoreCalls).toBe(0);
  await label.scrollIntoViewIfNeeded();
  await label.screenshot({ path: info.outputPath("choose-backup.png") });

  const passphrase = page.getByLabel("Backup passphrase");
  await expect(passphrase).toHaveAttribute("data-slot", "input");
  await expect(passphrase).toHaveAttribute("type", "password");
  await passphrase.fill("preview-only-phrase");
  await expect(page.getByRole("button", { name: "Restore", exact: true })).toBeEnabled();
  await passphrase.clear();
  await expect(page.getByRole("button", { name: "Restore", exact: true })).toBeDisabled();
  expect(restoreCalls).toBe(0);
});

test("Profile previews a chosen portrait and enables Save changes", async ({ page }) => {
  await page.route("**/api/profile", route => route.fulfill({ json: {
    ok: true, profile: { firstName: "Nova", links: [] }, avatar: { present: false },
  } }));
  await page.goto("/settings#profile", { waitUntil: "domcontentloaded" });
  const picker = page.getByLabel("Upload portrait", { exact: true });
  const label = page.locator('[data-slot="file-picker-button"]').filter({ has: picker });
  await expect(picker).toBeEnabled();
  await expect(page.getByRole("button", { name: "Save changes" })).toBeDisabled();
  await label.hover();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), label.click()]);
  const data = await page.evaluate(() => document.createElement("canvas").toDataURL("image/png").split(",")[1]);
  await chooser.setFiles({ name: "portrait.png", mimeType: "image/png", buffer: Buffer.from(data, "base64") });
  await expect(page.getByAltText("Current portrait preview")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save changes" })).toBeEnabled();
  await expect(picker).toHaveValue("");
});
