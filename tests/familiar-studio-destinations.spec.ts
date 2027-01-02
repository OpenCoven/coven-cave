import { expect, test, type Page } from "@playwright/test";
import { openPrimaryDestination } from "./fixtures/primary-navigation";

// Production's service worker can bypass route fixtures after a document handoff.
test.use({ serviceWorkers: "block" });

const FAMILIAR = {
  id: "nova",
  display_name: "Nova",
  role: "Orchestrator",
  harness: "codex",
  status: "active",
  icon: "ph:sparkle-fill",
};

const CONTRACT = {
  ok: true,
  present: { soul: true, identity: true, ward: true, memory: true },
  report: { pass: true, violations: [] },
};

async function installFixtures(page: Page) {
  await page.context().addCookies([
    { name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" },
  ]);
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
    window.localStorage.setItem("cave:familiar-scope", JSON.stringify(["nova"]));
    window.localStorage.setItem("cave:active-familiar", "nova");
  });
  await page.route("**/api/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/api/familiars") {
      return route.fulfill({ json: { ok: true, familiars: [FAMILIAR] } });
    }
    if (/^\/api\/familiars\/[^/]+\/contract$/.test(pathname)) {
      return route.fulfill({ json: CONTRACT });
    }
    if (pathname === "/api/sessions/list") {
      return route.fulfill({ json: { ok: true, sessions: [] } });
    }
    if (pathname === "/api/roles") {
      return route.fulfill({ json: { ok: true, roles: [] } });
    }
    if (pathname === "/api/skills/local") {
      return route.fulfill({ json: { ok: true, skills: [] } });
    }
    if (pathname === "/api/capabilities") {
      return route.fulfill({ json: { ok: true, harness_capabilities: [] } });
    }
    if (pathname === "/api/harnesses") {
      return route.fulfill({ json: { ok: true, harnesses: [] } });
    }
    return route.abort();
  });
}

function waitForChatDocumentHandoff(page: Page) {
  return page.waitForRequest(
    (request) => {
      if (request.resourceType() !== "document") return false;
      const url = new URL(request.url());
      return url.pathname === "/" && url.searchParams.get("mode") === "familiar";
    },
    { timeout: 30_000 },
  );
}

async function expectFamiliarSettings(page: Page) {
  const familiarSections = page.getByRole("tablist", { name: "Familiar sections" });
  await expect(familiarSections).toBeVisible({ timeout: 60_000 });
  await expect(familiarSections.getByRole("tab", { name: "Studio", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  const settings = page.getByRole("region", { name: "Studio for Nova" });
  await expect(settings).toBeVisible({ timeout: 30_000 });
  await expect(
    settings.getByRole("tab", { name: "Identity", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  return settings;
}

test("Familiar profile Edit in Studio reaches Chat Familiar Settings Identity", async ({ page }) => {
  await installFixtures(page);
  await page.goto("/?mode=agents", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".familiars-view")).toBeVisible({ timeout: 60_000 });

  await page.getByRole("button", { name: "Open Nova", exact: true }).click();
  await page.getByRole("button", { name: "Nova options", exact: true }).click();
  const options = page.getByRole("dialog", { name: "Familiar options" });
  await expect(options).toBeVisible();

  const handoff = waitForChatDocumentHandoff(page);
  await options.getByRole("menuitem", { name: "Edit in Studio", exact: true }).click();
  const request = await handoff;
  expect(new URL(request.url()).pathname).toBe("/");
  expect(new URL(request.url()).searchParams.get("mode")).toBe("familiar");

  await expectFamiliarSettings(page);
});

test("Familiar Identity Open Contract reaches the focused Grimoire section", async ({ page }) => {
  await installFixtures(page);
  await page.goto("/?mode=chat", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".chat-surface")).toBeVisible({ timeout: 60_000 });

  // Chat is ready once its Group button shows (the section strip folds away
  // on desktop when Group is all it would carry).
  await expect(page.locator(".chat-surface .chat-scope-group-btn:visible").first()).toBeVisible({ timeout: 60_000 });
  await openPrimaryDestination(page, "Familiar");
  const familiarSections = page.getByRole("tablist", { name: "Familiar sections" });
  await expect(familiarSections).toBeVisible({ timeout: 60_000 });
  await familiarSections.getByRole("tab", { name: "Identity", exact: true }).click();

  const contract = page.getByRole("region", { name: "Identity contract" });
  await expect(contract).toBeVisible({ timeout: 30_000 });
  await expect(contract).toContainText("SOUL.md", { timeout: 30_000 });

  const handoff = waitForChatDocumentHandoff(page);
  await contract.getByRole("button", { name: "Open contract", exact: true }).click();
  const request = await handoff;
  expect(new URL(request.url()).pathname).toBe("/");
  expect(new URL(request.url()).searchParams.get("mode")).toBe("familiar");

  const settings = await expectFamiliarSettings(page);
  const grimoire = settings.locator(".familiar-studio-grimoire");
  await expect(grimoire).toBeVisible({ timeout: 30_000 });
  await expect(grimoire).toBeFocused({ timeout: 30_000 });
  await expect(grimoire.getByRole("heading", { name: "Grimoire files" })).toBeVisible();
});

test("settings defers identity details and retains a draft through section history", async ({ page }) => {
  await installFixtures(page);
  let contracts = 0;
  let completedContracts = 0;
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/api/familiars/nova/contract") contracts += 1;
  });
  page.on("requestfinished", request => {
    if (new URL(request.url()).pathname === "/api/familiars/nova/contract") completedContracts += 1;
  });
  await page.goto("/?mode=chat", { waitUntil: "domcontentloaded" });
  await openPrimaryDestination(page, "Familiar");
  await page.getByRole("tablist", { name: "Familiar sections" }).getByRole("tab", { name: "Studio", exact: true }).click();
  const settings = await expectFamiliarSettings(page);
  const name = settings.getByRole("textbox", { name: /^Display name/i });
  await expect(name).toBeVisible();
  expect(contracts).toBe(0);
  await expect(settings.getByRole("searchbox", { name: "Search cat, wand, sparkle…" })).toHaveCount(0);
  await name.fill("Draft name");
  await settings.getByRole("tab", { name: "Chat", exact: true }).click();
  await page.getByRole("button", { name: "Go back", exact: true }).click();
  await expect(settings.getByRole("tab", { name: "Identity", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(name).toHaveValue("Draft name");
  await page.getByRole("button", { name: "Go forward", exact: true }).click();
  await expect(settings.getByRole("tab", { name: "Chat", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Go back", exact: true }).click();
  await expect(name).toHaveValue("Draft name");
  await page.screenshot({ path: test.info().outputPath("settings-desktop-dark.png"), animations: "disabled" });
  await settings.getByRole("button", { name: "Grimoire files", exact: true }).click();
  await expect(settings.locator(".familiar-studio-grimoire")).toContainText("4 of 4 found");
  // Development effect replay aborts the first attempt; only one completes.
  await expect.poll(() => completedContracts).toBe(1);
  const requestsAtFirstOpen = contracts;
  await settings.getByRole("button", { name: "Grimoire files", exact: true }).click();
  await expect(settings.locator(".familiar-studio-grimoire")).toBeHidden();
  await settings.getByRole("button", { name: "Grimoire files", exact: true }).click();
  await expect(settings.locator(".familiar-studio-grimoire")).toBeVisible();
  await expect(settings.locator(".familiar-studio-grimoire")).toContainText("4 of 4 found");
  expect(contracts).toBe(requestsAtFirstOpen);
  expect(completedContracts).toBe(1);
});


test("narrow settings keeps section selection and disclosure keyboard access visible", async ({ page }) => {
  await installFixtures(page);
  await page.addInitScript(() => window.localStorage.setItem("cave:glyph-overrides:v1", JSON.stringify({ nova: "ph:moon" })));
  await page.setViewportSize({ width: 760, height: 940 });
  await page.goto("/?mode=chat", { waitUntil: "domcontentloaded" });
  await openPrimaryDestination(page, "Familiar");
  await page.getByRole("tablist", { name: "Familiar sections" }).getByRole("tab", { name: "Studio", exact: true }).click();
  const settings = page.getByRole("region", { name: "Studio for Nova" });
  // #7112: the section bar replaces the narrow-pane picker.
  const bar = settings.getByRole("tablist", { name: "Studio sections" });
  const section = bar.getByRole("tab", { selected: true });
  await expect(section).toBeVisible();
  await expect(settings.getByRole("textbox", { name: "Display name", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit Nova in the Familiar Studio" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Runtime", exact: true })).toHaveCount(0);
  const appearance = settings.getByRole("button", { name: "Appearance", exact: true });
  await appearance.focus();
  await page.keyboard.press("Enter");
  await expect(appearance).toHaveAttribute("aria-expanded", "true");
  await expect(settings.locator('[data-glyph-button="true"]').first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(appearance).toHaveAttribute("aria-expanded", "false");
  await expect(appearance).toBeFocused();
  const name = settings.getByRole("textbox", { name: "Display name", exact: true });
  await name.fill("Draft text");
  await name.press("Meta+Backspace");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("cave:glyph-overrides:v1") || "{}").nova)).toBe("ph:moon");
  await bar.getByRole("tab", { name: "Chat", exact: true }).click();
  await expect(settings.getByRole("heading", { name: "Chat", exact: true })).toBeVisible();
  await bar.getByRole("tab", { name: "Identity", exact: true }).click();
  const bounds = await settings.boundingBox();
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(761);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(section).toBeVisible();
  await settings.locator(".familiar-tab__settings-body").evaluate(element => { element.scrollTop = 0; });
  for (const [theme, mode] of [["coven", "dark"], ["coven", "light"], ["claymorphism", "dark"]]) {
    await page.evaluate(({ theme, mode }) => {
      document.documentElement.dataset.theme = theme;
      document.documentElement.dataset.mode = mode;
    }, { theme, mode });
    await expect(settings.getByRole("textbox", { name: "Display name", exact: true })).toBeVisible();
    for (const tab of await bar.getByRole("tab").all()) {
      await expect(tab).toBeInViewport({ ratio: 0.99 });
      expect((await tab.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    // Fractional tab widths can leave a subpixel edge at WebKit's scroll limit.
    await expect(page.getByRole("tablist", { name: "Familiar sections" }).getByRole("tab", { name: "Studio", exact: true })).toBeInViewport({ ratio: 0.99 });
    await expect(section).toHaveText("Identity");
    const narrow = await settings.boundingBox();
    expect(narrow!.x + narrow!.width).toBeLessThanOrEqual(391);
    await page.screenshot({ path: test.info().outputPath(`settings-phone-${theme}-${mode}.png`), animations: "disabled" });
  }
  // Five tabs can be wider than the pane (#6731): the strip scrolls and keeps
  // the selected tab in view rather than clipping it.
  await page.setViewportSize({ width: 320, height: 844 });
  await expect(page.getByRole("tablist", { name: "Familiar sections" }).getByRole("tab", { name: "Studio", exact: true })).toBeInViewport({ ratio: 0.99 });
  // Tabs use manual activation: resizing must not hide keyboard focus while
  // the user explores a destination that has not been selected yet.
  const familiarTabs = page.getByRole("tablist", { name: "Familiar sections" });
  await page.setViewportSize({ width: 760, height: 940 });
  await familiarTabs.getByRole("tab", { name: "Studio", exact: true }).focus();
  await page.keyboard.press("Home");
  const identityTab = familiarTabs.getByRole("tab", { name: "Identity", exact: true });
  await expect(identityTab).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(identityTab).toBeInViewport({ ratio: 0.99 });
  await expect(identityTab).toBeFocused();
  await expect(familiarTabs.getByRole("tab", { name: "Studio", exact: true })).toHaveAttribute("aria-selected", "true");
});

test("Appearance opens the portrait and backdrop choosers from the keyboard", { tag: "@canonical-file-picker" }, async ({ page }) => {
  await installFixtures(page);
  await page.goto("/?mode=chat", { waitUntil: "domcontentloaded" });
  await openPrimaryDestination(page, "Familiar");
  await page.getByRole("tablist", { name: "Familiar sections" }).getByRole("tab", { name: "Studio", exact: true }).click();
  const settings = page.getByRole("region", { name: "Studio for Nova" });
  const appearance = settings.getByRole("button", { name: "Appearance", exact: true });
  await appearance.click();
  const avatar = settings.getByLabel("Choose file", { exact: true });
  const backdrop = settings.getByLabel("Choose image", { exact: true });
  const backdropSwitch = settings.getByRole("switch", { name: "Show backdrop while this familiar is active" });
  for (const [previous, picker] of [[appearance, avatar], [backdropSwitch, backdrop]]) {
    await expect(picker).toBeEnabled();
    await previous.focus();
    await page.keyboard.press("Tab");
    await expect(picker).toBeFocused();
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), picker.press("Space")]);
    expect(await chooser.element().getAttribute("accept")).toContain("image/png");
    await chooser.setFiles([]);
    await expect(picker).toHaveValue("");
  }
});

test("Vault stages the required flag and preserves it on a failed save", { tag: "@canonical-checkbox" }, async ({ page }) => {
  await installFixtures(page);
  const writes: unknown[] = [];
  await page.route("**/api/vault", async route => {
    if (route.request().method() === "POST") {
      writes.push(route.request().postDataJSON());
      if (writes.length === 1) return route.fulfill({ status: 503, json: { ok: false, error: "Please retry." } });
    }
    await route.fulfill({ json: { ok: true, mappings: [] } });
  });
  await page.goto("/?mode=chat");
  await openPrimaryDestination(page, "Familiar");
  await page.getByRole("tablist", { name: "Familiar sections" }).getByRole("tab", { name: "Studio", exact: true }).click();
  const settings = page.getByRole("region", { name: "Studio for Nova" });
  await settings.getByRole("tab", { name: "Vault", exact: true }).click();
  const vault = settings.getByRole("tabpanel", { name: "Vault" });
  await vault.getByRole("button", { name: "Add key", exact: true }).first().click();
  await vault.getByText("Storage and other options (optional)", { exact: true }).click();
  await vault.getByRole("button", { name: "Environment", exact: true }).click();
  await vault.getByRole("textbox", { name: "Variable name" }).fill("CAVE_FIXTURE_REQUIRED");
  const required = vault.getByRole("checkbox", { name: "Required", exact: true });
  await expect(required).toHaveAttribute("data-slot", "checkbox");
  await required.focus();
  await required.press("Space");
  await expect(required).toBeChecked();
  if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
    expect(await required.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  }
  expect(writes).toEqual([]);
  const save = vault.getByRole("button", { name: "Save variable", exact: true });
  await save.click();
  await expect(vault.getByRole("alert")).toHaveText("Please retry.");
  await expect(required).toBeChecked();
  await save.click();
  await expect(save).toBeHidden();
  const entry = { key: "CAVE_FIXTURE_REQUIRED", storage: "environment", required: true, scope: ["nova"] };
  expect(writes).toEqual([entry, entry]);
});

test("familiar memory preserves the selected file through pagination, display changes and fullscreen reading", async ({ page }) => {
  await installFixtures(page);
  const root = "/workspace/nova/memory";
  const text = "## Field observations\n\nA durable note for Nova.";
  const entries = Array.from({ length: 81 }, (_, index) => {
    const relPath = `note-${String(index).padStart(2, "0")}.md`;
    return {
      root, rootPath: root, rootLabel: "Nova", relPath, fullPath: `${root}/${relPath}`,
      sourceId: "nova", sourceKind: "coven-origin", sourceKindLabel: "Coven", familiarId: "nova",
      size: text.length, modified: "2026-01-01T12:00:00Z",
    };
  });
  await page.route("**/api/memory", route => route.fulfill({ json: { ok: true, entries } }));
  await page.route("**/api/memory/file?*", route => route.fulfill({ json: { ok: true, text, mtimeMs: 1 } }));
  await page.goto("/?mode=chat", { waitUntil: "domcontentloaded" });
  await openPrimaryDestination(page, "Familiar");
  await page.getByRole("tablist", { name: "Familiar sections" }).getByRole("tab", { name: "Studio", exact: true }).click();
  const settings = page.getByRole("region", { name: "Studio for Nova" });
  await settings.getByRole("tab", { name: "Memory", exact: true }).click();
  const more = settings.getByRole("button", { name: /Show more.*80 of 81/ });
  await more.click();
  await expect(more).toHaveCount(0);
  const row = settings.getByRole("button", { name: /^note-80\.md/ });
  await row.click();
  const display = settings.getByRole("group", { name: "Memory display" });
  await display.getByRole("button", { name: "Raw" }).click();
  await expect(settings.locator("pre").filter({ hasText: "## Field observations" })).toBeVisible();
  await display.getByRole("button", { name: "Rendered" }).click();
  await expect(settings.getByRole("heading", { name: "Field observations" })).toBeVisible();
  const expand = settings.getByRole("button", { name: "Expand to fullscreen reader" });
  await expand.focus();
  await expand.press("Enter");
  const reader = page.getByRole("dialog", { name: "Memory reader: note-80.md" });
  await expect(reader.getByRole("heading", { name: "Field observations" })).toBeVisible();
  await reader.getByRole("button", { name: "Close memory reader" }).press("Escape");
  await expect(reader).toHaveCount(0);
  await expect(expand).toBeFocused();
  await expect(settings.getByRole("heading", { name: "note-80.md", level: 3 })).toBeVisible();
});

test.describe("familiar memory timeline", () => {
  // Day names depend on the clock and zone: pin both so midnight can't flip them.
  test.use({ timezoneId: "UTC", locale: "en-US" });

  test("the Studio tab shows a familiar's memories as a timeline of days (#7095)", async ({ page }, testInfo) => {
    await page.clock.install({ time: new Date("2026-12-17T15:00:00Z") });
    await installFixtures(page);
    const root = "/workspace/nova/memory";
    const entry = (relPath: string, modified: string) => ({
      root, rootPath: root, rootLabel: "Nova", relPath, fullPath: `${root}/${relPath}`,
      sourceId: "nova", sourceKind: "coven-origin", sourceKindLabel: "Coven", familiarId: "nova",
      size: 2048, modified,
    });
    const entries = [
      entry("early.md", "2026-12-17T01:00:00Z"),
      entry("2026-12-17.md", "2026-12-17T09:30:00Z"),
      entry("2026-12-16.md", "2026-12-16T22:00:00Z"),
      entry("release-notes.md", "2026-12-14T12:00:00Z"),
      entry("archive.md", "2025-12-31T12:00:00Z"),
    ];
    await page.route("**/api/memory", route => route.fulfill({ json: { ok: true, entries } }));
    await page.route("**/api/memory/file?*", route => route.fulfill({ json: { ok: true, text: "## Today\n\nNotes.", mtimeMs: 1 } }));
    await page.goto("/?mode=chat", { waitUntil: "domcontentloaded" });
    await openPrimaryDestination(page, "Familiar");
    await page.getByRole("tablist", { name: "Familiar sections" }).getByRole("tab", { name: "Studio", exact: true }).click();
    const studio = page.getByRole("region", { name: "Studio for Nova" });
    await studio.getByRole("tab", { name: "Memory", exact: true }).click();

    const timeline = studio.getByRole("list", { name: "Memory timeline" });
    await expect(timeline).toBeVisible();
    await expect(timeline.getByRole("heading", { level: 4 })).toHaveText([
      /^Today/, /^Yesterday/, /^Monday/, /^Wednesday, Dec 31, 2025/,
    ]);
    // Newest first within a day, each with its time of day. A dated file is
    // named for what it is, since its heading already says the day (#7112).
    const today = timeline.getByRole("list", { name: /^Today/ });
    await expect(today.getByRole("button", { name: /^(Daily note|\S+\.md)/ })).toHaveText([/^Daily note.*9:30 AM/, /^early\.md.*1:00 AM/]);
    await page.screenshot({ path: testInfo.outputPath("memory-timeline.png") });

    // Opening one still reads it.
    await today.getByRole("button", { name: /^Daily note/ }).click();
    await expect(studio.getByRole("heading", { name: "2026-12-17.md", level: 3 })).toBeVisible();
    const back = studio.getByRole("button", { name: "Back to list", exact: true });
    if (await back.isVisible()) await back.click();

    // A timeline only reads in date order: sorting by name gives the plain list.
    await studio.getByRole("button", { name: /Filters/ }).click();
    await page.getByRole("button", { name: "Sort", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "Name", exact: true }).click();
    await page.keyboard.press("Escape");
    const list = studio.getByRole("button", { name: /^\S+\.md/ });
    await expect(list.first()).toBeVisible();
    await expect(list).toHaveText([/^2026-12-16\.md/, /^2026-12-17\.md/, /^archive\.md/, /^early\.md/, /^release-notes\.md/]);
    await expect(studio.locator(".fm-timeline")).toHaveCount(0);
  });
});

test("the Skills tab says when the directory can't be reached, and trying again lists real skills (#7312)", async ({ page }) => {
  await installFixtures(page);
  let reachable = false;
  await page.route("**/api/skills/directory", (route) => route.fulfill({ json: reachable
    ? { ok: true, source: "live", entries: [{ id: "find-skills", name: "find-skills", owner: "vercel-labs", repo: "skills", source: "registry", installsAllTime: 12 }] }
    : { ok: true, source: "unavailable", reason: "Directory source unavailable.", entries: [] } }));
  await page.goto("/?mode=chat", { waitUntil: "domcontentloaded" });
  await openPrimaryDestination(page, "Familiar");
  await page.getByRole("tablist", { name: "Familiar sections" }).getByRole("tab", { name: /^Skills/ }).click();
  const skills = page.getByRole("region", { name: "Skills", exact: true });
  await skills.locator("button, [role=radio]").filter({ hasText: /^Familiar/ }).click();
  await expect(skills.getByText("Couldn't reach the marketplace directory.")).toBeVisible();
  await expect(skills.getByText("No uninstalled skills in the directory right now.")).toHaveCount(0);
  reachable = true;
  await skills.getByRole("button", { name: "Try again" }).click();
  await expect(skills.getByRole("button", { name: "Install find-skills" })).toBeVisible();
});
