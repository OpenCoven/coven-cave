import { expect, test, type Page } from "@playwright/test";
import { openPrimaryDestination } from "./fixtures/primary-navigation";

// Studio is one calm place to shape a familiar (#7112): a slim section bar in
// the heading row, one heading per section, and nothing that only looks empty.
test.use({ serviceWorkers: "block", timezoneId: "UTC" });

const FAMILIAR = {
  id: "nova", display_name: "Nova", role: "Orchestrator", pronouns: "she/her",
  description: "Keeps the coven's work aligned.",
  harness: "codex", status: "active", icon: "ph:sparkle-fill", model: "", voiceProvider: "openai",
};
const SECTIONS = ["Identity", "Brain", "Memory", "Vault", "Chat"];

type Options = { config?: (body: unknown) => { status: number; json: unknown } };

async function openStudio(page: Page, options: Options = {}) {
  await page.context().addCookies([{ name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
    localStorage.setItem("cave:familiar-scope", JSON.stringify(["nova"]));
    localStorage.setItem("cave:active-familiar", "nova");
  });
  const root = "/workspace/nova/memory";
  const entry = (relPath: string, modified: string) => ({
    root, rootPath: root, rootLabel: "Nova", relPath, fullPath: `${root}/${relPath}`, sourceId: "nova",
    sourceKind: "coven-origin", sourceKindLabel: "Coven", familiarId: "nova", size: 4200, modified,
  });
  await page.route("**/api/**", async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    const ok = (json: object) => route.fulfill({ json: { ok: true, ...json } });
    if (pathname === "/api/familiars") return ok({ familiars: [FAMILIAR] });
    if (pathname === "/api/sessions/list") return ok({ sessions: [] });
    if (pathname === "/api/roles") return ok({ roles: [] });
    if (pathname === "/api/skills/local") return ok({ skills: [] });
    if (pathname === "/api/capabilities") return ok({ harness_capabilities: [] });
    if (pathname === "/api/harnesses") return ok({ harnesses: [{ id: "codex", label: "Codex", installed: true }] });
    if (pathname === "/api/memory") {
      return ok({ entries: [
        entry("2026-12-16.md", "2026-12-16T18:34:00Z"),
        entry("2026-12-17.md", "2026-12-17T05:15:00Z"),
        entry("2026-12-17-release-notes.md", "2026-12-17T04:00:00Z"),
      ] });
    }
    if (pathname === "/api/memory/file") {
      return ok({ text: `Opened ${searchParams.get("path")?.split("/").pop()}`, mtimeMs: 1 });
    }
    if (pathname === "/api/vault" && route.request().method() === "GET") {
      return ok({ mappings: [
        { key: "OPENAI_API_KEY", ref: null, storage: "encrypted", scope: "shared", description: null, required: false, status: "encrypted", hasValue: true },
        { key: "LINEAR_TOKEN", ref: null, storage: "encrypted", scope: ["sage"], description: null, required: false, status: "encrypted", hasValue: true },
      ] });
    }
    if (pathname === "/api/config") {
      if (route.request().method() === "PATCH" && options.config) {
        const { status, json } = options.config(route.request().postDataJSON());
        return route.fulfill({ status, json });
      }
      return ok({ config: {} });
    }
    return route.abort();
  });
  await page.goto("/?mode=chat", { waitUntil: "domcontentloaded" });
  await openPrimaryDestination(page, "Familiar");
  await page.getByRole("tablist", { name: "Familiar sections" }).getByRole("tab", { name: "Studio", exact: true }).click();
  const studio = page.getByRole("region", { name: "Studio for Nova" });
  await expect(studio.getByRole("textbox", { name: "Display name" })).toBeVisible({ timeout: 30_000 });
  const bar = studio.getByRole("tablist", { name: "Studio sections" });
  const go = async (name: string) => {
    await bar.getByRole("tab", { name, exact: true }).click();
    return studio.getByRole("tabpanel", { name, exact: true });
  };
  return { studio, bar, go };
}

test("the section bar is one row with every section in reach", async ({ page }) => {
  const { studio, bar } = await openStudio(page);
  const boxes = [];
  for (const name of SECTIONS) {
    const tab = bar.getByRole("tab", { name, exact: true });
    await expect(tab).toBeInViewport({ ratio: 0.99 });
    boxes.push((await tab.boundingBox())!);
  }
  // One row, not a side list.
  expect(Math.max(...boxes.map((box) => box.y)) - Math.min(...boxes.map((box) => box.y))).toBeLessThan(2);
  if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
    for (const box of boxes) {
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
    }
  }
  // Nothing at the side: the editor starts at Studio's own left edge.
  const name = (await studio.getByRole("textbox", { name: "Display name" }).boundingBox())!;
  const area = (await studio.boundingBox())!;
  expect(name.x - area.x).toBeLessThan(40);

  await bar.getByRole("tab", { name: "Identity", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(bar.getByRole("tab", { name: "Brain", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(studio.getByRole("heading", { name: "Brain", exact: true })).toBeVisible();
});

test("each section has one heading, and the crown is only decoration", async ({ page }) => {
  const { studio, go } = await openStudio(page);
  // Wait for the editor itself: its own heading is what would double up.
  const ready: Record<string, Parameters<typeof studio.getByRole>> = {
    Identity: ["textbox", { name: "Display name" }],
    Brain: ["switch", { name: "Auto self-report" }],
    Memory: ["list", { name: "Memory timeline" }],
    Vault: ["button", { name: /LINEAR_TOKEN/ }],
    Chat: ["switch", { name: "Auto-archive" }],
  };
  for (const name of SECTIONS) {
    const panel = await go(name);
    await expect(panel.getByRole(...ready[name]).first()).toBeVisible({ timeout: 20_000 });
    await expect(studio.getByRole("heading", { name, exact: true })).toHaveCount(1);
    // The old second headings inside a section stay gone.
    await expect(studio.getByRole("heading", { name: /^(Secret Vault|Familiar Memory|Memories|Chat settings)$/ })).toHaveCount(0);
  }
  const crown = page.locator(".familiar-studio-crown");
  await expect(crown).toHaveAttribute("aria-hidden", "true");
  expect(await crown.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(Math.min(innerWidth - 2, box.right - 8), Math.min(innerHeight - 2, box.bottom - 8));
    return { events: getComputedStyle(element).pointerEvents, hit: Boolean(hit && element.contains(hit)) };
  })).toEqual({ events: "none", hit: false });
});

test("Identity shows saved values, and one Save keeps every change", async ({ page }) => {
  const writes: unknown[] = [];
  const { studio } = await openStudio(page, { config: (body) => { writes.push(body); return { status: 200, json: { ok: true } }; } });
  const name = studio.getByRole("textbox", { name: "Display name" });
  const role = studio.getByRole("textbox", { name: "Role" });
  await expect(name).toHaveValue("Nova");
  await expect(role).toHaveValue("Orchestrator");
  await expect(studio.getByRole("textbox", { name: "Pronouns" })).toHaveValue("she/her");
  await expect(studio.getByRole("textbox", { name: "Description" })).toHaveValue("Keeps the coven's work aligned.");
  const save = studio.getByRole("button", { name: "Save changes", exact: true });
  await expect(save).toHaveCount(0);
  await expect(studio.getByRole("button", { name: /^(Reset|Use )/ })).toHaveCount(0);

  await name.fill("Nova Prime");
  await role.fill("Conductor");
  await expect(save).toHaveCount(1);
  await studio.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(name).toHaveValue("Nova");
  await expect(name).toBeFocused();
  await expect(save).toHaveCount(0);

  await name.fill("Nova Prime");
  await role.fill("Conductor");
  await save.click();
  await expect(save).toHaveCount(0);
  await expect(name).toHaveValue("Nova Prime");
  await expect(role).toHaveValue("Conductor");
  const saved = await page.evaluate(() => JSON.stringify(localStorage));
  expect(saved).toContain("Nova Prime");
  expect(saved).toContain("Conductor");

  // Only a field that differs offers the way back, and says what it is.
  await studio.getByRole("button", { name: "Reset Role to Orchestrator", exact: true }).click();
  await expect(role).toHaveValue("Orchestrator");
  await expect(studio.getByRole("button", { name: /^Reset Role/ })).toHaveCount(0);
  await expect(name).toHaveValue("Nova Prime");
});

test("Brain says at the top when a change could not be saved", async ({ page }) => {
  const { studio, go } = await openStudio(page, { config: () => ({ status: 500, json: { ok: false, error: "disk full" } }) });
  const brain = await go("Brain");
  const report = brain.getByRole("switch", { name: "Auto self-report" });
  await report.click();
  const alert = brain.getByRole("alert").filter({ hasText: "Couldn't save" });
  await expect(alert).toBeVisible();
  await expect(alert).toBeInViewport();
  await expect(report).not.toBeChecked();
  await expect(studio.getByRole("textbox", { name: "Instructions", exact: true })).toBeVisible();
});

test("Memory opens the newest note when there is room, and names dated files", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-17T12:00:00Z") });
  const { go } = await openStudio(page);
  const memory = await go("Memory");
  const timeline = memory.getByRole("list", { name: "Memory timeline" });
  await expect(timeline).toBeVisible();
  await expect(timeline.getByText("Daily note", { exact: true }).first()).toBeVisible();
  await expect(timeline.getByText("Release notes", { exact: true })).toBeVisible();
  await expect(timeline.getByText("2026-12-17.md", { exact: true })).toHaveCount(0);
  await expect(timeline.getByText("1 memory", { exact: true })).toHaveCount(0);
  await expect(timeline.getByText("2 memories", { exact: true })).toBeVisible();
  const opened = memory.getByText("Opened 2026-12-17.md");
  if ((page.viewportSize()?.width ?? 0) >= 1024) await expect(opened).toBeVisible();
  else await expect(opened).toHaveCount(0);
  await expect(memory.getByRole("button", { name: "Add note", exact: true })).toBeVisible();
});

test("Vault says who can use a key in words, without hovering", async ({ page }) => {
  const { go } = await openStudio(page);
  const vault = await go("Vault");
  await expect(vault.getByText("Every familiar can use this", { exact: true })).toBeVisible();
  await expect(vault.getByText("Nova can't use this yet", { exact: true })).toBeVisible();
  const grant = vault.getByRole("button", { name: "Grant LINEAR_TOKEN to Nova", exact: true });
  await expect(grant).toHaveText("Grant");
  expect(await grant.evaluate((element) => {
    let opacity = 1;
    for (let node: Element | null = element; node; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity);
    return opacity;
  })).toBe(1);
});

test("Chat folds a feature's options away while it is off", async ({ page }) => {
  let fail = false;
  const { go } = await openStudio(page, {
    config: () => fail ? { status: 500, json: { ok: false, error: "disk full" } } : { status: 200, json: { ok: true } },
  });
  const chat = await go("Chat");
  const archive = chat.getByRole("switch", { name: "Auto-archive" });
  const option = chat.getByRole("switch", { name: "Archive after PR merge" });
  if (!(await archive.isChecked())) await archive.click();
  await expect(option).toBeVisible();
  await archive.click();
  await expect(option).toBeHidden();
  fail = true;
  await archive.click();
  await expect(chat.getByRole("alert")).toContainText("Couldn't save");
  await expect(archive).not.toBeChecked();
  await expect(option).toBeHidden();
});
