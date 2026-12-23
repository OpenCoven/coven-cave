import { expect, test, type Page } from "@playwright/test";

import { installCompletedFirstUse } from "./fixtures/first-use";

test.use({ serviceWorkers: "block" });

async function openRoom(page: Page, code = "not-connected") {
  const actions: string[] = [];
  const oauthStarts: Array<Record<string, unknown>> = [];
  let saved = false;
  let settingsReads = 0;
  let connected = false;
  let revoked = false;
  const draft = {
    id: "11111111-1111-4111-8111-111111111111", text: "A considered update.", status: "draft",
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", "echo");
    localStorage.setItem("cave:workspace:familiar-filter:v1", JSON.stringify(["echo"]));
  });
  await page.route("**/api/familiars**", route => route.fulfill({ json: { ok: true, familiars: [{
    id: "echo", display_name: "Echo", role: "Messenger", status: "active", icon: "ph:sparkle-fill", xPublishEnabled: true,
  }] } }));
  await page.route("**/api/sessions/list**", route => route.fulfill({ json: { ok: true, sessions: [] } }));
  await page.route(/\/api\/roles(?:\?|$)/, route => route.fulfill({ json: { roles: [] } }));
  await page.route("**/api/x/connection", route => {
    settingsReads++;
    return route.fulfill({ json: code === "capability-disabled" || code === "missing-scope"
      ? { configured: true, connected: true, activeFlow: false, account: { id: "val", username: "val", name: "Val" }, scopes: ["tweet.read", "users.read", "offline.access", ...(code === "missing-scope" ? [] : ["tweet.write"])] }
      : { configured: true, connected: false, activeFlow: false } });
  });
  await page.route("**/api/x/oauth/start", route => {
    if (route.request().method() === "POST") oauthStarts.push(route.request().postDataJSON());
    return route.fulfill({ status: 409, json: { ok: false, error: "Authorization stopped by test fixture." } });
  });
  await page.route("**/api/x/publish**", route => {
    if (route.request().method() === "GET") return revoked
      ? route.fulfill({ status: 403, json: { ok: false, code, error: "Enable X publishing for this familiar" } })
      : route.fulfill({ json: { ok: true, publications: saved ? [draft] : [] } });
    const body = route.request().postDataJSON();
    actions.push(body.action);
    if (body.action === "draft") {
      saved = true;
      return route.fulfill({ json: { ok: true, publication: draft, confirmationToken: connected ? "fresh-account-token" : "old-token", ...(connected ? { account: { username: "val" } } : {}) } });
    }
    revoked = code === "capability-disabled";
    return route.fulfill({ status: 409, json: { ok: false, code, error: "X account is not connected", retryAt: "2030-01-01T12:30:00.000Z" } });
  });
  const project = { id: "editorial", name: "Editorial", root: "/workspace/editorial" };
  await page.route("**/api/projects", route => route.fulfill({ json: { ok: true, projects: [project] } }));
  await installCompletedFirstUse(page, { project, actingFamiliarId: "echo", familiarIds: ["echo"] });
  await page.goto("/?mode=surface:x-comms");
  return { actions, oauthStarts, settingsReads: () => settingsReads, connect: () => { connected = true; revoked = false; } };
}

async function boot(page: Page, code = "not-connected") {
  const fixture = await openRoom(page, code);
  await page.getByRole("button", { name: "Live publishing", exact: true }).click();
  await expect(page.getByRole("button", { name: "Back to demo planning", exact: true })).toBeVisible();
  await page.getByRole("textbox", { name: "Post text" }).fill("A considered update.");
  await page.getByRole("button", { name: "Review this wording", exact: true }).click();
  await page.getByRole("button", { name: "Publish to X", exact: true }).click();
  return fixture;
}

for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 768, height: 1024 }]) {
  test(`connection recovery preserves the draft and modal focus at ${viewport.width}px`, async ({ page, browserName }, testInfo) => {
    await page.setViewportSize(viewport);
    const fixture = await boot(page);
    await page.evaluate(({ theme, mode }) => {
      document.documentElement.dataset.theme = theme;
      document.documentElement.dataset.mode = mode;
    }, { theme: viewport.width === 768 ? "claymorphism" : "coven", mode: viewport.width === 390 ? "light" : "dark" });
    const confirm = page.getByRole("dialog", { name: "Confirm X post", exact: true });
    await expect(confirm.getByText("Connect X to publish", { exact: true })).toBeVisible();
    expect(fixture.settingsReads()).toBe(0);
    const openSettings = confirm.getByRole("button", { name: "Open X settings" });
    await openSettings.click();
    const settings = page.getByRole("dialog", { name: "X connection settings", exact: true });
    await expect(settings.getByRole("button", { name: "Connect X", exact: true })).toBeVisible();
    await expect.poll(() => settings.evaluate(el => el.contains(document.activeElement))).toBe(true);
    // Keyboard navigation stays in the top modal; closing returns to its trigger.
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
      await expect.poll(() => settings.evaluate(el => el.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(settings).toHaveCount(0);
    await expect(openSettings).toBeFocused();
    await expect(confirm.getByRole("button", { name: "Review again" })).toBeVisible();
    expect(fixture.actions).toEqual(["draft", "publish"]);
    await expect(page.getByRole("textbox", { name: "Post text" })).toHaveValue("A considered update.");
    await expect.poll(() => confirm.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`recovery-${viewport.width}.png`), fullPage: true });
    fixture.connect();
    await confirm.getByRole("button", { name: "Review again" }).click();
    await expect(confirm.getByText("@val", { exact: true })).toBeVisible();
    await expect(confirm.getByRole("button", { name: "Publish to X", exact: true })).toBeEnabled();
    expect(fixture.actions).toEqual(["draft", "publish", "draft"]);
    await confirm.getByRole("button", { name: "Publish to X", exact: true }).click();
    await expect(confirm.getByText("Connect X to publish", { exact: true })).toBeVisible();
    await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(confirm).toHaveCount(0);
    await expect(page.getByText("Connect X to publish", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Open X settings" }).click();
    await expect(settings.getByRole("button", { name: "Connect X", exact: true })).toBeVisible();
    await settings.getByRole("button", { name: "Back to draft" }).click();
    await expect(page.getByRole("button", { name: "Open X settings" })).toBeFocused();
    await expect(page.getByRole("textbox", { name: "Post text" })).toHaveValue("A considered update.");
    expect(fixture.actions).toEqual(["draft", "publish", "draft", "publish"]);
    await page.screenshot({ path: testInfo.outputPath(`inline-recovery-${viewport.width}.png`), fullPage: true });
  });
}


test("a revoked grant keeps recovery reachable and connected settings styled on fresh entry", async ({ page }, testInfo) => {
  const fixture = await boot(page, "capability-disabled");
  await expect(page.getByText("Allow publishing on X", { exact: true })).toBeVisible();
  await expect(page.getByText("Your draft wording", { exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Post text" })).toHaveCount(0);
  await page.getByRole("button", { name: "Open X settings" }).click();
  const settings = page.getByRole("dialog", { name: "X connection settings", exact: true });
  const toggle = settings.getByRole("switch", { name: "Allow X publishing for Echo", exact: true });
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute("data-slot", "switch");
  if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
    const bounds = await toggle.boundingBox();
    expect(bounds?.height).toBeGreaterThanOrEqual(44);
    expect(bounds?.width).toBeGreaterThanOrEqual(44);
  }
  await expect.poll(() => toggle.evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThanOrEqual(30);
  await expect.poll(() => toggle.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(18);
  await expect.poll(() => toggle.locator('[data-slot="switch-thumb"]').evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThanOrEqual(12);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(() => toggle.evaluate(el => parseFloat(getComputedStyle(el).transitionDuration))).toBeLessThanOrEqual(0.001);
  await page.screenshot({ path: testInfo.outputPath("connected-settings.png"), fullPage: true });
  await settings.getByRole("button", { name: "Back to draft" }).click();
  fixture.connect();
  await page.getByRole("button", { name: "Refresh post history" }).click();
  const confirm = page.getByRole("dialog", { name: "Confirm X post", exact: true });
  await expect(confirm.getByRole("button", { name: "Review again", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Post text" })).toHaveValue("A considered update.");
  expect(fixture.actions).toEqual(["draft", "publish"]);
});


test("reconnecting with a missing write scope requests publishing access without reposting", async ({ page }) => {
  const fixture = await boot(page, "missing-scope");
  await page.getByRole("button", { name: "Open X settings" }).click();
  const settings = page.getByRole("dialog", { name: "X connection settings", exact: true });
  await expect(settings.getByRole("switch", { name: "Allow X publishing for Echo" })).toBeChecked();
  await settings.getByRole("button", { name: "Reconnect", exact: true }).click();
  await expect.poll(() => fixture.oauthStarts.length).toBe(1);
  expect(fixture.oauthStarts[0].capability).toBe("publish");
  await expect(settings.getByText("Authorization stopped by test fixture.")).toBeVisible();
  await settings.getByRole("button", { name: "Back to draft" }).click();
  await expect(page.getByRole("textbox", { name: "Post text" })).toHaveValue("A considered update.");
  expect(fixture.actions).toEqual(["draft", "publish"]);
});

test("X planning radio choices keep the active draft and require explicit publication", async ({ page }, info) => {
  const fixture = await openRoom(page);
  const group = (name: string) => page.getByRole("radiogroup", { name, exact: true });
  const selected = (name: string) => group(name).getByRole("radio", { checked: true });
  async function choose(name: string, key: string, label: string) {
    await selected(name).press(key);
    const radio = group(name).getByRole("radio", { name: label, exact: true });
    await expect(radio).toBeFocused();
    await expect(radio).toBeChecked();
    await expect(group(name)).toHaveAttribute("data-slot", "segmented-radio-group");
    await expect(group(name).getByRole("radio", { checked: true })).toHaveCount(1);
    const rect = await radio.boundingBox();
    expect(rect!.x).toBeGreaterThanOrEqual(0);
    expect(rect!.x + rect!.width).toBeLessThanOrEqual(await page.evaluate(() => innerWidth + 1));
    if (info.project.use.isMobile) {
      // Chromium can report a 44 CSS-pixel target as 43.99997 after scaling.
      const touchTarget = Math.round(Math.min(rect!.width, rect!.height) * 1000) / 1000;
      expect(touchTarget).toBeGreaterThanOrEqual(44);
    }
  }
  // The room is always compact, so there is no density to choose.
  await expect(group("Density")).toHaveCount(0);
  const accountState = group("Demo account state");
  if (await accountState.isVisible()) {
    await choose("Demo account state", "ArrowRight", "disconnected");
    await choose("Demo account state", "Home", "connected");
  } else {
    await expect(page.getByText("Live publishing requires confirmation", { exact: true })).toBeVisible();
    await expect(accountState).toHaveCount(0);
  }
  await choose("Post type", "Home", "post");
  await choose("Who can reply", "End", "mentioned");
  const draft = page.getByRole("textbox", { name: "Post text", exact: true });
  if (info.project.use.isMobile) {
    await expect.poll(async () => (await draft.boundingBox())?.width ?? 0).toBeGreaterThan(250);
    const budget = page.getByTitle("Connected X account · click for API budget");
    const box = await budget.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(await page.evaluate(() => innerWidth + 1));
    const queue = page.getByRole("button", { name: "Work queue", exact: true });
    await queue.click();
    await expect(page.getByRole("complementary", { name: "Work queue" })).toBeVisible();
    await queue.click();
    await expect(page.getByRole("complementary", { name: "Work queue" })).toBeHidden();
  }
  await draft.fill("Keep this draft while changing the preview.");
  await page.getByRole("button", { name: "+generate", exact: true }).click();
  await choose("Media kind", "End", "video");
  await choose("Composer view", "End", "Preview");
  await expect(page.getByRole("region", { name: "Composer" }).getByRole("paragraph").filter({ hasText: "Keep this draft while changing the preview." })).toBeVisible();
  await choose("Composer view", "Home", "Compose");
  await expect(draft).toHaveValue("Keep this draft while changing the preview.");
  await expect(selected("Who can reply")).toHaveAccessibleName("mentioned");
  if (info.project.use.isMobile) {
    const queue = page.getByRole("button", { name: "Work queue", exact: true });
    await queue.click();
    await page.getByRole("complementary", { name: "Work queue" }).getByRole("button", { name: /Keep this draft/ }).click();
    await expect(queue).toBeFocused();
    await expect(queue).toHaveAttribute("aria-expanded", "false");
    await expect(draft).toHaveValue("Keep this draft while changing the preview.");
  }
  expect(fixture.actions).toEqual([]);
  expect(fixture.oauthStarts).toEqual([]);
  await draft.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("x-planning-radio-groups.png"), animations: "disabled" });
});

test("a narrow desktop pane keeps the editor usable and restores the queue when widened", async ({ page }, info) => {
  test.skip(Boolean(info.project.use.isMobile), "Exercises desktop pane resizing.");
  await page.setViewportSize({ width: 1440, height: 900 });
  const fixture = await openRoom(page);
  const room = page.locator(".x-comms");
  const draft = room.getByRole("textbox", { name: "Post text", exact: true });
  const toggle = room.getByRole("button", { name: "Work queue", exact: true });
  const queue = room.getByRole("complementary", { name: "Work queue" });
  await expect(draft).toBeVisible();
  await expect(queue).toBeVisible();
  await room.evaluate(node => { node.style.width = "560px"; });
  await expect(queue).toBeHidden();
  await expect.poll(async () => (await draft.boundingBox())?.width ?? 0).toBeGreaterThan(420);
  await toggle.click();
  await queue.getByRole("button", { name: "New post", exact: true }).click();
  await expect(toggle).toBeFocused();
  await expect(draft).toHaveValue("");
  await room.evaluate(node => node.style.removeProperty("width"));
  await expect(toggle).toBeHidden();
  await expect(queue).toBeVisible();
  expect(fixture.actions).toEqual([]);
});

test("dispatch and approval cards describe their state and keep draft actions separate @canonical-dispatch", async ({ page }) => {
  const fixture = await openRoom(page);
  const dispatch = page.getByRole("complementary", { name: "Dispatch", exact: true });
  const rail = page.getByRole("navigation", { name: "Dispatch tabs" });
  const editor = page.getByRole("textbox", { name: "Post text", exact: true });
  await editor.fill("Keep this draft while reading dispatch.");
  for (const [tab, title] of [["Approval", "Approval"], ["Control", "Human in control"], ["Trends", "Trends & timing"], ["Analytics", "Analytics"]]) {
    if (!(await dispatch.isVisible())) {
      await rail.getByRole("button", { name: tab, exact: true }).click();
    } else {
      await dispatch.getByRole("tab", { name: new RegExp("^" + tab) }).click();
    }
    const card = dispatch.getByRole("region", { name: title, exact: true });
    const collapse = card.getByRole("button", { name: "Collapse " + title, exact: true });
    await expect(collapse).toHaveAttribute("data-slot", "button");
    await expect(collapse).toHaveAccessibleDescription(/\S/);
    const panelId = await collapse.getAttribute("aria-controls");
    expect(panelId).toBeTruthy();
    const panel = card.locator('[id="' + panelId + '"]');
    await expect(panel).toBeVisible();
    await collapse.press("Enter");
    const expand = card.getByRole("button", { name: "Expand " + title, exact: true });
    await expect(expand).toBeFocused();
    await expect(panel).toHaveCount(0);
    await expand.click();
    await expect(panel).toBeVisible();
    if (tab === "Control") {
      const why = card.getByRole("button", { name: "why" });
      await why.click();
      await expect(why).toHaveAttribute("aria-expanded", "true");
      await expect(collapse).toHaveAttribute("aria-expanded", "true");
      await card.screenshot({ path: test.info().outputPath("dispatch-control.png"), animations: "disabled" });
    }
    await expect.poll(() => card.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  }
  await page.getByTitle("Connected X account · click for API budget").click();
  const budget = page.getByRole("dialog", { name: "API budget" });
  await expect(budget).toBeVisible();
  await expect(page.locator(".x-comms-scrim")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(budget).toBeHidden();
  await expect(editor).toHaveValue("Keep this draft while reading dispatch.");
  expect(fixture.actions).toEqual([]);
});

test("draft actions add poll choices and thread posts and open a cover prompt", async ({ page }, info) => {
  const fixture = await openRoom(page);
  const queue = page.getByRole("complementary", { name: "Work queue" });
  const showQueue = async () => {
    const toggle = page.getByRole("button", { name: "Work queue", exact: true });
    await expect(queue.or(toggle).filter({ visible: true }).first()).toBeVisible();
    if (!await queue.isVisible()) await toggle.click();
  };
  const editor = page.getByRole("region", { name: "Composer" });
  const activate = async (name: RegExp, key: string) => {
    const action = editor.getByRole("button", { name });
    await expect(action).toHaveAttribute("data-slot", "button");
    if (info.project.use.isMobile) expect((await action.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await action.press(key);
  };
  await showQueue();
  await queue.getByRole("button", { name: "New post", exact: true }).click();
  await editor.getByTitle("Add poll (2–4 options)").click();
  await activate(/^Add option$/, "Space");
  await expect(editor.getByRole("textbox", { name: "Option 3" })).toBeVisible();
  await activate(/^Add option$/, "Enter");
  await expect(editor.getByRole("textbox", { name: "Option 4" })).toBeVisible();
  await expect(editor.getByRole("button", { name: "Add option" })).toHaveCount(0);
  await editor.getByRole("radio", { name: "thread", exact: true }).click();
  const posts = editor.getByRole("textbox", { name: /^Post \d+ of \d+$/ });
  const count = await posts.count();
  expect(count).toBeGreaterThan(0);
  await activate(/^Add post \d+$/, "Enter");
  await expect(posts).toHaveCount(count + 1);
  await showQueue();
  await queue.getByRole("button", { name: "Article", exact: true }).click();
  const title = editor.getByRole("textbox", { name: "Article title" });
  await title.fill("Cover draft");
  await activate(/^Generate cover/, "Space");
  const prompt = editor.getByRole("region", { name: "Generate image" });
  await expect(prompt.getByRole("textbox", { name: "Prompt" })).toBeVisible();
  await prompt.getByRole("button", { name: "Cancel" }).click();
  await expect(prompt).toHaveCount(0);
  await expect(title).toHaveValue("Cover draft");
  expect(fixture.actions).toEqual([]);
  expect(fixture.oauthStarts).toEqual([]);
});
