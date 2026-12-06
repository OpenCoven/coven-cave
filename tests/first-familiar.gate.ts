import { expect, test, type Page } from "@playwright/test";

async function installFixture(page: Page, initial: "failed" | "empty" | "healthy") {
  const fixture = { roster: initial, posts: 0, uncertain: false, refused: false };
  const harnesses = ["codex", "claude", "copilot"].map(id => ({ id, installed: true, chatSupported: true }));
  let release = () => {};
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/harnesses", route => route.fulfill({ json: { harnesses } }));
  await page.route("**/api/familiars", async route => {
    if (route.request().method() === "POST") {
      fixture.posts++;
      await pending;
      if (fixture.refused) return route.fulfill({ status: 409, json: { ok: false, error: "Choose another familiar name." } });
      return fixture.uncertain ? route.abort() : route.fulfill({ json: { ok: true, id: route.request().postDataJSON().familiar.id } });
    }
    if (fixture.roster === "failed") return route.fulfill({ status: 503, json: { ok: false } });
    const familiars = fixture.roster === "healthy" ? [{ id: "nova", display_name: "Nova" }] : [];
    return route.fulfill({ json: { ok: true, familiars } });
  });
  await page.goto("/settings");
  return { fixture, release };
}

test("retry recovers a roster while the local name, selection and focus survive", async ({ page }) => {
  const { fixture } = await installFixture(page, "failed");
  await expect(page.getByRole("heading", { name: "Connect a familiar" })).toBeVisible();
  await page.getByRole("button", { name: "Local setup" }).click();
  const name = page.getByRole("textbox", { name: "Familiar name" });
  await expect(name).toBeFocused();
  expect(await name.evaluate((el: HTMLInputElement) => el.value.slice(el.selectionStart!, el.selectionEnd!))).toBe("Sage");
  await name.pressSequentially("Nova");
  const preview = page.locator(".setup-id-preview");
  await expect(preview).toContainText("Nova");
  await page.getByRole("radio", { name: "Codex" }).press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Claude Code" })).toBeFocused();
  await expect(preview).toContainText("Claude Code");
  await name.focus();
  fixture.roster = "healthy";
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("button", { name: "Open existing workspace" })).toBeVisible();
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("Nova");
  await expect(page.getByRole("radio", { name: "Claude Code" })).toBeChecked();
});

test("offline roster allows one local creation under mixed repeated activation", async ({ page }) => {
  const { fixture, release } = await installFixture(page, "failed");
  await page.getByRole("button", { name: "Local setup" }).click();
  const name = page.getByLabel("Familiar name");
  await name.fill("Nova");
  const create = page.getByRole("button", { name: "Create familiar", exact: true });
  await expect(create).toBeEnabled();
  await name.press("Enter");
  await page.keyboard.press("Enter");
  await page.locator(".first-use-create-form").evaluate((form: HTMLFormElement) => {
    form.querySelector("button[type=submit]")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    form.requestSubmit();
  });
  await expect(page.getByRole("button", { name: "Creating familiar…" })).toBeDisabled();
  expect(fixture.posts).toBe(1);
  release();
  await expect(page.getByRole("button", { name: "Open workspace", exact: true })).toBeVisible();
  expect(fixture.posts).toBe(1);
});

test("empty roster opens creation directly and a lost acknowledgement reconciles without a second write", async ({ page }) => {
  const { fixture, release } = await installFixture(page, "empty");
  await expect(page.getByRole("heading", { name: "Create a familiar" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
  await page.getByLabel("Familiar name").fill("Nova");
  fixture.uncertain = true;
  release();
  await page.getByRole("button", { name: "Create familiar" }).click();
  await expect(page.getByLabel("Familiar name")).toHaveValue("Nova");
  fixture.roster = "healthy";
  await page.getByRole("button", { name: "Check creation" }).click();
  await expect(page.getByRole("button", { name: "Open workspace", exact: true })).toBeVisible();
  expect(fixture.posts).toBe(1);
});

test("an existing roster admits a first visit", async ({ page }) => {
  await installFixture(page, "healthy");
  await expect(page.getByRole("navigation", { name: "Settings sections", exact: true })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Workspace setup" })).toHaveCount(0);
});

for (const width of [390, 1000]) {
  for (const mode of ["light", "dark"] as const) {
    test(`the ${mode} creation form fits at ${width}px while editing`, async ({ page }) => {
      await page.setViewportSize({ width, height: 760 });
      await installFixture(page, "empty");
      await page.evaluate(mode => { document.documentElement.dataset.mode = mode; }, mode);
      const name = page.getByLabel("Familiar name");
      const fieldOffset = () => name.evaluate((el: HTMLInputElement) => el.offsetTop);
      const initialY = await fieldOffset();
      for (const value of ["", "Long familiar name ".repeat(18)]) {
        await name.fill(value);
        await expect(page.locator(".setup-id-preview strong")).toHaveText(value.trim() || "Your familiar");
        expect(await fieldOffset()).toBe(initialY);
      }
      const dialog = page.getByRole("dialog", { name: "Workspace setup" });
      expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await expect(dialog.getByRole("button", { name: "Create familiar" })).toBeInViewport();
    });
  }
}


test("a refused create preserves the draft and permits a corrected submission", async ({ page }) => {
  const { fixture, release } = await installFixture(page, "empty");
  release();
  fixture.refused = true;
  const name = page.getByLabel("Familiar name");
  await name.fill("Nova");
  const create = page.getByRole("button", { name: "Create familiar", exact: true });
  await create.click();
  await expect(page.getByRole("dialog", { name: "Workspace setup" }).getByRole("alert")).toContainText("Choose another familiar name");
  await expect(name).toHaveValue("Nova");
  fixture.refused = false;
  await name.fill("Birch");
  await create.click();
  await expect(page.getByRole("button", { name: "Open workspace", exact: true })).toBeVisible();
  expect(fixture.posts).toBe(2);
});
