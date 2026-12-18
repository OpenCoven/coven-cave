import { expect, test, type Page } from "@playwright/test";

import { checkDialogClose } from "./fixtures/dialog-close";

function plugin(
  id: string,
  displayName: string,
  logo?: {
    kind: "brand";
    title: string;
    monogram: string;
    assetPath: string;
  },
) {
  return {
    id,
    displayName,
    description: `${displayName} marketplace listing.`,
    category: "Developer Tools",
    author: "OpenCoven",
    trust: "reference-local",
    policy: { installation: "AVAILABLE", authentication: "NONE" },
    capabilities: ["tools"],
    keywords: [],
    roleAffinity: [],
    kind: "mcp",
    version: "1.0.0",
    installed: true,
    updateAvailable: false,
    requiresSetup: false,
    available: true,
    requiredConfig: [],
    configured: true,
    logo,
  };
}

async function openMarketplace(page: Page) {
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: [] } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
  await page.route("**/api/marketplace**", (route) => route.fulfill({
    json: {
      ok: true,
      plugins: [
        plugin("github", "GitHub"),
        plugin("gmail", "Gmail"),
        plugin("broken-brand", "Broken Brand", {
          kind: "brand",
          title: "Broken Brand",
          monogram: "BB",
          assetPath: "/marketplace-logos/missing-brand.png",
        }),
        plugin("custom-local-tool", "Custom Local Tool"),
      ],
    },
  }));
  await page.addInitScript(() => window.localStorage.setItem("cave:onboarding:dismissed", "1"));
  await page.goto("/?mode=marketplace");
  await expect(page.getByRole("heading", { name: "Marketplace" }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: /GitHub/ }).first()).toBeVisible({ timeout: 30_000 });
}

async function setTheme(page: Page, theme: string, mode: "dark" | "light") {
  await page.evaluate(
    ({ theme, mode }) => {
      document.documentElement.setAttribute("data-theme", theme);
      document.documentElement.setAttribute("data-mode", mode);
      window.dispatchEvent(
        new CustomEvent("cave:theme-changed", { detail: { themeId: theme, mode } }),
      );
    },
    { theme, mode },
  );
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await expect(page.locator("html")).toHaveAttribute("data-mode", mode);
}

test("marketplace cards and details show brand marks with resilient monograms", async ({ page }) => {
  await openMarketplace(page);

  const githubLogo = page.locator(
    '[data-marketplace-logo-id="github"][data-marketplace-logo-kind="brand"]',
  ).first();
  await expect(githubLogo).toBeVisible();
  await expect(githubLogo.locator('img[src="/marketplace-logos/github.png"]')).toBeVisible();

  const gmailLogoImage = page.locator(
    '[data-marketplace-logo-id="gmail"][data-marketplace-logo-kind="brand"] img',
  ).first();
  await expect(gmailLogoImage).toBeVisible();
  await gmailLogoImage.scrollIntoViewIfNeeded();
  await expect.poll(() => gmailLogoImage.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  const hasColoredPixel = await gmailLogoImage.evaluate((element) => {
    const image = element as HTMLImageElement;
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context) return false;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    for (let offset = 0; offset < pixels.length; offset += 4) {
      const [red, green, blue, alpha] = pixels.slice(offset, offset + 4);
      if (alpha > 0 && Math.max(red, green, blue) - Math.min(red, green, blue) > 20) {
        return true;
      }
    }
    return false;
  });
  expect(hasColoredPixel).toBe(true);

  const fallbackLogo = page.locator(
    '[data-marketplace-logo-id="custom-local-tool"][data-marketplace-logo-kind="monogram"]',
  ).first();
  await expect(fallbackLogo).toBeVisible();
  await expect(fallbackLogo).toHaveText("CT");

  const failedBrandLogo = page.locator('[data-marketplace-logo-id="broken-brand"]').first();
  await expect(failedBrandLogo).toHaveAttribute("data-marketplace-logo-kind", "monogram");
  await expect(failedBrandLogo).toHaveText("BB");

  for (const theme of [
    { id: "claymorphism", mode: "dark" as const },
    { id: "claymorphism", mode: "light" as const },
    { id: "ember", mode: "dark" as const },
  ]) {
    await setTheme(page, theme.id, theme.mode);
    await expect(githubLogo).toBeVisible();
    await expect(fallbackLogo).toBeVisible();
    const alpha = await githubLogo.evaluate((element) => {
      const color = getComputedStyle(element).color.trim().toLowerCase();
      if (color === "transparent") return 0;
      const channels = color.match(/[\d.]+/g)?.map(Number) ?? [];
      return color.startsWith("rgba") ? channels[3] ?? 1 : 1;
    });
    expect(alpha).toBeGreaterThan(0);
  }

  await page.getByRole("button", { name: /GitHub/ }).first().click();
  const detail = page.getByRole("dialog", { name: "GitHub details" });
  await expect(detail).toBeVisible();
  await expect(
    detail.locator(
      '[data-marketplace-logo-id="github"][data-marketplace-logo-kind="brand"] img[src="/marketplace-logos/github.png"]',
    ),
  ).toBeVisible();
});

test("collection layout follows keyboard selection and survives a new visit", async ({ page }) => {
  await page.route("**/api/skills/directory**", route => route.fulfill({ json: { ok: true, entries: [] } }));
  await openMarketplace(page);
  const group = page.getByRole("group", { name: "Card layout" });
  const grid = group.getByRole("button", { name: "Grid view" });
  const list = group.getByRole("button", { name: "List view" });
  await expect(group).toHaveAttribute("data-slot", "segmented-control");
  await grid.focus();
  await grid.press("ArrowRight");
  await expect(list).toBeFocused();
  await list.press("Space");
  await expect(list).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".marketplace-category-grid--rows").first()).toBeVisible();
  await page.goto("/?mode=marketplace");
  await expect(list).toHaveAttribute("aria-pressed", "true");
  await grid.click();
  await expect(grid).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".marketplace-category-grid--rows")).toHaveCount(0);
});

test("catalog entry buttons open details, return focus and keep item actions separate", async ({ page }) => {
  const writes: string[] = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (/^\/api\/(marketplace|skills)(?:\/|$)/.test(path) && request.method() !== "GET") writes.push(path);
  });
  await page.route("**/api/skills/directory**", route => route.fulfill({ json: { ok: true, entries: [{
    id: "fixture-notes", name: "Field Notes", description: "Organize a research note.", source: "local",
    local: { installed: true, scope: "coven" },
  }] } }));
  await openMarketplace(page);
  await page.getByTitle("Grid view").click();
  for (const [name, key] of [["GitHub", "Enter"], ["Field Notes", "Space"]] as const) {
    const card = page.locator(".marketplace-card").filter({ has: page.getByRole("button", { name: new RegExp(name) }) });
    const entry = card.getByRole("button", { name: new RegExp(name) }).first();
    await expect(entry).toHaveAttribute("data-slot", "button");
    await expect(entry.locator("button, a")).toHaveCount(0);
    if (name === "GitHub") expect(await card.getByRole("button").count()).toBeGreaterThan(1);
    expect((await entry.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const detail = page.getByRole("dialog", { name: name + " details" });
    await checkDialogClose(entry, detail, name === "GitHub" ? "Close listing details" : "Close skill details", key);
  }
  expect(writes).toEqual([]);
});

test("unavailable inventory recovers each source and preserves partial results", async ({ page }, info) => {
  const diagnostic = "forbidden peer: missing trusted local peer or verified remote ingress";
  let toolsAvailable = false, skillsAvailable = false, toolReads = 0;
  await page.addInitScript(() => { localStorage.setItem("cave:onboarding:dismissed", "1"); localStorage.setItem("cave:first-use:suppressed", "1"); });
  await page.route("**/api/marketplace", route => {
    toolReads++;
    return route.fulfill(toolsAvailable ? { json: { ok: true, plugins: [plugin("local-mcp", "Local connector")] } } : { status: 403, json: { ok: false, error: diagnostic } });
  });
  await page.route("**/api/skills/directory**", route => route.fulfill(skillsAvailable ? { json: { ok: true, entries: [] } } : { status: 403, json: { ok: false, error: diagnostic } }));
  await page.goto("/?mode=marketplace");
  const panel = page.getByRole("tabpanel", { name: /Yours/ });
  const recovery = panel.getByRole("region", { name: "Collection availability" });
  await expect(recovery.getByRole("heading", { name: "Couldn’t load your collection" })).toBeVisible();
  await expect(panel.getByRole("group", { name: "Card layout" })).toHaveCount(0);
  await expect(panel.getByText("Build your first skill")).toHaveCount(0);
  await recovery.locator("button.ui-disclosure__trigger").click();
  await expect(recovery.getByText(diagnostic, { exact: false }).first()).toBeVisible();
  await recovery.locator("button.ui-disclosure__trigger").click();
  await panel.screenshot({ path: info.outputPath("marketplace-recovery.png"), animations: "disabled" });
  toolsAvailable = true;
  await recovery.getByRole("button", { name: "Retry" }).click();
  await expect(recovery.getByText("Some items are unavailable")).toBeVisible();
  await expect(panel.getByRole("button", { name: /Local connector/ }).first()).toBeVisible();
  const reads = toolReads;
  skillsAvailable = true;
  await recovery.getByRole("button", { name: "Retry" }).click();
  await expect(recovery).toHaveCount(0);
  expect(toolReads).toBe(reads);
  await expect(panel.getByText("1 item", { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "List view" }).click();
  await panel.screenshot({ path: info.outputPath("marketplace-collection.png"), animations: "disabled" });
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});
