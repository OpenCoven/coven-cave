import { expect, test, type Page } from "@playwright/test";
import { openPrimaryDestination } from "./fixtures/primary-navigation";

// The familiar's own tabs: what they show has to be reachable at every size,
// said once, and counted the same way everywhere.
test.use({ serviceWorkers: "block", timezoneId: "UTC" });

const FAMILIAR = {
  id: "nova", display_name: "Nova", role: "Orchestrator", pronouns: "she/her",
  description: "Keeps the coven's work aligned.", harness: "claude", status: "active", icon: "ph:sparkle-fill", model: "",
};
const skill = (id: string, familiar: string, tags: string[] = []) => ({
  id, name: id, description: `What ${id} does.`, tags, familiar, path: `/skills/${id}/SKILL.md`,
});
const SKILLS = [skill("branch-to-merge", "global", ["git", "review"]), skill("weekly-plan", "nova"), ...Array.from({ length: 9 }, (_, i) => skill(`helper-${i + 1}`, "global"))];
const SERVERS = [
  { id: "activepieces", transport: "http", target: "https://mcp.activepieces.com" },
  { id: "asana", transport: "stdio", target: "npx asana-mcp" },
];
const check = (minute: number, over = {}) => ({
  id: `a${minute}`, familiarId: "nova", projectId: "p1", decision: "allow", reason: "grant", surface: "chat",
  at: `2026-12-20T10:${String(minute).padStart(2, "0")}:00Z`, ...over,
});

async function openFamiliar(page: Page, tab: string) {
  await page.context().addCookies([{ name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
    localStorage.setItem("cave:familiar-scope", JSON.stringify(["nova"]));
    localStorage.setItem("cave:active-familiar", "nova");
  });
  await page.route("**/api/**", async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    const ok = (json: object) => route.fulfill({ json: { ok: true, ...json } });
    if (pathname === "/api/familiars") return ok({ familiars: [FAMILIAR] });
    if (pathname === "/api/sessions/list") return ok({ sessions: [] });
    if (pathname === "/api/roles") return ok({ roles: [{ id: "r1", name: "Orchestrator", familiar: "nova", active: true, skills: ["branch-to-merge"] }] });
    if (pathname === "/api/skills/local") return ok({ skills: SKILLS });
    if (pathname === "/api/skills/files") {
      return searchParams.get("file")
        ? ok({ text: "---\nname: branch-to-merge\n---\n\n# Land a branch\n\nCheck the head.\n", size: 60 })
        : ok({ entries: [{ name: "SKILL.md", kind: "file", size: 60 }] });
    }
    if (pathname === "/api/capabilities") {
      return ok({ harness_capabilities: [{ harness_id: "claude", scanned_at: "2026-12-20T10:00:00Z", skills: [{ id: "runtime-only", name: "runtime-only" }], plugins: [], warnings: [], global_instructions: { present: false } }] });
    }
    if (pathname === "/api/harnesses") return ok({ harnesses: [{ id: "claude", label: "Claude Code", installed: true }] });
    if (pathname === "/api/mcp/health") return ok({ servers: SERVERS.map(({ id }) => ({ id, status: "ready", detail: "Reachable", requires: [] })) });
    if (pathname === "/api/mcp") return ok({ servers: SERVERS, withdrawn: [] });
    if (pathname === "/api/projects") return ok({ projects: [{ id: "p1", name: "Coven Cave", root: "/work/cave", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", color: null }] });
    if (pathname === "/api/access-groups") return ok({ accessGroups: [] });
    if (pathname === "/api/grant-proposals") return ok({ proposals: [] });
    if (pathname === "/api/project-grants") {
      return ok({ grants: [], accessGroups: [], supremeFamiliarId: null, changes: [], integrity: { orphanProjectIds: [] },
        audit: [check(9), check(8), check(7), check(6, { decision: "deny", reason: "missing-grant" }), check(5)] });
    }
    return route.abort();
  });
  await page.goto("/?mode=chat", { waitUntil: "domcontentloaded" });
  await openPrimaryDestination(page, "Familiar");
  await page.getByRole("tablist", { name: "Familiar sections" }).getByRole("tab", { name: tab }).click();
}

test("the tab, the filter and the list agree on how many skills there are", async ({ page }) => {
  await openFamiliar(page, "Skills");
  const skills = page.getByRole("region", { name: "Skills", exact: true });
  await expect(page.getByRole("tab", { name: /^Skills/ })).toContainText("12");
  await expect(skills.getByText(/^All\s12$/)).toBeVisible();
  await expect(skills.getByRole("button", { name: /^Open skill/ })).toHaveCount(12);
  // Granted by a role and installed for everyone is still one skill.
  await expect(skills.getByRole("button", { name: "Open skill branch-to-merge" })).toHaveCount(1);
  await expect(skills.getByRole("region", { name: "From roles" }).getByRole("button")).toHaveCount(1);
});

test("a skill opens as formatted text, with its source one step away", async ({ page }) => {
  await openFamiliar(page, "Skills");
  await page.getByRole("button", { name: "Open skill branch-to-merge" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Land a branch" })).toBeVisible();
  await expect(dialog).not.toContainText("name: branch-to-merge");
  await dialog.getByText("Source", { exact: true }).click();
  await expect(dialog.locator("pre")).toContainText("name: branch-to-merge");
});

test("the connect window shows the config it will copy", async ({ page }) => {
  await openFamiliar(page, "MCP");
  await page.getByRole("button", { name: "Connect custom server" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Copy config" })).toBeDisabled();
  await expect(dialog).toContainText("Add a command or URL to see the config.");
  await dialog.getByRole("textbox", { name: /Command or URL/ }).fill("npx my-server");
  await expect(dialog.getByLabel("Config preview")).toContainText('"command": "npx"');
  await expect(dialog.getByRole("button", { name: "Copy config" })).toBeEnabled();
});

async function openChangedServers(page: Page) {
  await openFamiliar(page, "MCP");
  await page.route("**/api/mcp", (route) => route.fulfill({ json: { ok: true, withdrawn: [], servers: [
    SERVERS[0],
    { ...SERVERS[1], target: "npx -y --before=2026-12-17T00:00:00Z asana-mcp@1.0.0", launchChange: { plugin: "asana", from: "0.1.1", to: "0.1.2", known: true } },
  ] } }));
  await page.reload({ waitUntil: "domcontentloaded" });
  await openPrimaryDestination(page, "Familiar");
  await page.getByRole("tablist", { name: "Familiar sections" }).getByRole("tab", { name: "MCP" }).click();
}

test("a changed server says so and hands over its new command (#7149)", async ({ page }) => {
  await openChangedServers(page);
  // The changed server leads, ahead of its alphabetical place.
  await expect(page.locator(".familiar-mcp__catalog-rows > li").first()).toContainText("New command");
  await page.getByRole("button", { name: "Copy Asana again" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("This replaces the command you copied for 0.1.1");
  await expect(dialog.getByLabel("Config preview")).toContainText("--before=2026-12-17T00:00:00Z");
});

test.describe("touch", () => {
  test.use({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true });

  test("copying a changed command is a full-size touch target (#7149)", async ({ page }) => {
    await openChangedServers(page);
    const copy = page.getByRole("button", { name: "Copy Asana again" });
    expect((await copy.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });
});

test("repeated checks fold into one line and a refusal keeps its own", async ({ page }) => {
  await openFamiliar(page, "Projects");
  await page.getByRole("tablist", { name: "Project access panes" }).getByRole("tab", { name: "Activity" }).click();
  const pane = page.locator(".projects-access");
  await expect(pane.getByText(/3 times in a row/)).toHaveCount(1);
  await expect(pane.getByText(/^Denied/)).toHaveCount(1);
  await expect(pane.getByText(/^Allowed/)).toHaveCount(2);
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 664 } });

  test("every skill can be reached by scrolling the page", async ({ page }) => {
    await openFamiliar(page, "Skills");
    const last = page.getByRole("button", { name: "Open skill helper-9" });
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 1 });
    await last.click();
    await expect(page.getByRole("dialog")).toContainText("What helper-9 does.");
  });

  test("a link halfway down one tab opens the next at its top", async ({ page }) => {
    await openFamiliar(page, "Identity");
    const voice = page.getByRole("button", { name: "Choose a voice" });
    await voice.scrollIntoViewIfNeeded();
    await voice.click();
    await expect(page.getByRole("tab", { name: "Studio" })).toBeInViewport();
  });

  test("a server's name stays on one line beside its health", async ({ page }) => {
    await openFamiliar(page, "MCP");
    await page.getByRole("button", { name: "Check server health" }).click();
    await expect(page.locator(".familiar-mcp__health").first()).toBeVisible();
    const name = page.locator(".familiar-mcp__server-name", { hasText: "Activepieces" });
    // Fonts differ by system; the name needs room to spare, not an exact fit.
    await name.evaluate((el) => { el.style.letterSpacing = "1px"; });
    await name.scrollIntoViewIfNeeded();
    expect((await name.boundingBox())!.height).toBeLessThan(30);
  });
});
