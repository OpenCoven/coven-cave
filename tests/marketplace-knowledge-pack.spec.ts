import { expect, test, type Page } from "@playwright/test";

// These fixtures intercept writes and assert the requests that reach the page router.
test.use({ serviceWorkers: "block" });

async function openSeedDialog(page: Page) {
  const pack = { id: "worldbuilding", displayName: "Worldbuilding", version: "1.0.0", description: "Build a world." };
  const plugin = {
    ...pack, kind: "knowledge-pack", author: "OpenCoven", trust: "first-party", category: "Knowledge",
    policy: { installation: "available", authentication: "none" }, keywords: [], capabilities: [], roleAffinity: [],
    requiredConfig: [], installed: false, available: true, configured: true, requiresSetup: false, updateAvailable: false,
  };
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
  });
  await page.route("**/api/marketplace", route => route.fulfill({ json: { ok: true, plugins: [plugin] } }));
  await page.route("**/api/knowledge/packs", route => route.fulfill({ json: { ok: true, packs: [{
    ...pack, folders: [], templates: [], skills: ["worldbuilding"], workflows: [], prompts: [], defaultRoot: "world",
  }] } }));
  await page.route("**/api/projects", route => route.fulfill({ json: { ok: true, projects: [{
    id: "alpha", name: "Alpha", root: "/fixture/alpha",
  }] } }));
  await page.goto("/?mode=marketplace");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const details = page.getByRole("dialog", { name: /Worldbuilding Knowledge pack details/i });
  await details.getByRole("button", { name: "Install & seed…" }).click();
  const seed = page.getByRole("dialog", { name: /Marketplace.*Worldbuilding.*Seed/i });
  await expect(seed).toBeVisible();
  return { seed, details };
}

test("seed destination keeps project validation and failed skill installs recoverable", async ({ page }, info) => {
  const seeds: unknown[] = [];
  let installs = 0;
  const skillAttempt = Promise.withResolvers<void>();
  await page.route("**/api/marketplace/install", route => route.fulfill({ json: { ok: true } }));
  await page.route("**/api/knowledge/packs/seed", route => {
    seeds.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true, target: "project", created: ["lore"], skipped: [] } });
  });
  await page.route("**/api/skills/packages/install", async route => {
    installs += 1;
    await skillAttempt.promise;
    return route.fulfill({ status: 503, json: { ok: false, error: "Skill store is offline" } });
  });

  const { seed, details } = await openSeedDialog(page);
  const destinations = seed.getByRole("radiogroup", { name: "Seed destination" });
  const vault = destinations.getByRole("radio", { name: "Knowledge vault" });
  const project = destinations.getByRole("radio", { name: "Project folder" });
  await expect(vault).toBeChecked();
  await vault.focus();
  await page.keyboard.press("ArrowRight");
  await expect(project).toBeFocused();
  await expect(project).toBeChecked();

  const folder = seed.getByRole("textbox", { name: "Subfolder" });
  await expect(folder).toHaveValue("world");
  await folder.fill("Bad folder");
  await expect(folder).toHaveAttribute("aria-invalid", "true");
  await expect(seed.getByRole("button", { name: "Install & seed", exact: true })).toBeDisabled();
  await folder.fill("fiction/lore");
  await vault.click();
  await expect(folder).toHaveCount(0);
  await project.click();
  await expect(folder).toHaveValue("fiction/lore");
  await seed.screenshot({ path: info.outputPath("seed-project.png") });

  const skill = seed.getByRole("checkbox", { name: /Install the worldbuilding skill/ });
  await expect(skill).toHaveAttribute("data-slot", "checkbox");
  await expect(skill).toBeChecked();
  await seed.getByRole("button", { name: "Install & seed", exact: true }).click();
  try {
    await expect.poll(() => installs).toBe(1);
    await expect(skill).toBeDisabled();
  } finally {
    skillAttempt.resolve();
  }
  await expect(seed.getByRole("alert")).toContainText("Skill store is offline");
  await expect(seed.getByRole("button", { name: "Done" })).toHaveCount(0);
  await expect(skill).toBeEnabled();
  await skill.focus();
  await skill.press("Space");
  await expect(skill).not.toBeChecked();
  await seed.getByRole("button", { name: "Seed again", exact: true }).click();
  await expect(seed.getByText("1 created, 0 skipped")).toBeVisible();
  await expect(skill).toBeDisabled();
  await seed.getByRole("button", { name: "Done" }).click();
  await expect(seed).toHaveCount(0);
  await expect(details.getByRole("button", { name: "Seed again…" })).toBeFocused();
  const expectedSeed = { packId: "worldbuilding", target: "project", projectRoot: "/fixture/alpha", subfolder: "fiction/lore" };
  expect(seeds).toEqual([expectedSeed, expectedSeed]);
  expect(installs).toBe(1);
});

test("vault confirmation omits project context and bundled skills are optional", async ({ page }) => {
  let seedRequest: unknown;
  let skillRequests = 0;
  await page.route("**/api/marketplace/install", route => route.fulfill({ json: { ok: true } }));
  await page.route("**/api/knowledge/packs/seed", route => {
    seedRequest = route.request().postDataJSON();
    return route.fulfill({ json: { ok: true, target: "vault", created: [], skipped: ["lore"] } });
  });
  await page.route("**/api/skills/packages/install", route => {
    skillRequests += 1;
    return route.fulfill({ json: { ok: true } });
  });
  const { seed } = await openSeedDialog(page);
  await expect(seed.getByRole("radio", { name: "Knowledge vault" })).toBeChecked();
  await expect(seed.getByRole("textbox", { name: "Subfolder" })).toHaveCount(0);
  await seed.getByRole("checkbox", { name: /Install the worldbuilding skill/ }).uncheck();
  await seed.getByRole("button", { name: "Install & seed", exact: true }).click();
  await expect(seed.getByRole("link", { name: /Open the Grimoire/ })).toBeVisible();
  expect(seedRequest).toEqual({ packId: "worldbuilding", target: "vault" });
  expect(skillRequests).toBe(0);
});
