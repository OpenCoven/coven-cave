import { expect, test, type Page } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";
import { openPrimaryDestination } from "./fixtures/primary-navigation";

// Connect, check, sign in to and remove a connector from the Familiar page
// (#7172), against a pretend runtime that keeps what it was given.
test.use({ serviceWorkers: "block", timezoneId: "UTC" });

const FAMILIAR = { id: "nova", display_name: "Nova", role: "Orchestrator", harness: "claude", status: "active", icon: "ph:sparkle-fill", model: "" };
const DIRECTORY = [
  { id: "asana", transport: "stdio", title: "Asana", target: "npx asana-mcp@1.0.0", spec: { name: "asana", command: "npx", args: ["asana-mcp@1.0.0"] }, needs: [] },
  { id: "elevenlabs", transport: "stdio", title: "ElevenLabs", target: "uvx elevenlabs-mcp", spec: { name: "elevenlabs", command: "uvx", args: ["elevenlabs-mcp"], env: { ELEVENLABS_API_KEY: "${ELEVENLABS_API_KEY}" } },
    needs: [{ key: "ELEVENLABS_API_KEY", label: "ElevenLabs API Key", description: "From your ElevenLabs profile.", secret: true }] },
  { id: "linear", transport: "http", title: "Linear", target: "https://mcp.linear.app/mcp", spec: { name: "linear", url: "https://mcp.linear.app/mcp", transport: "http" }, needs: [] },
];
type Server = { name: string; transport: string; target: string; enabled: boolean; signIn?: "done" | "needed" };
type Check = { status: "connected" | "sign-in" | "failed"; detail: string };

async function open(page: Page, options: { servers?: Server[]; runtimeName?: string | null; canChange?: boolean; takesKeys?: boolean; harness?: string; directory?: object[]; stayInChat?: boolean; forbidden?: boolean } = {}) {
  const runtime = { servers: [...(options.servers ?? [])], check: { status: "connected", detail: "Connected, with 12 tools." } as Check, sent: [] as { method: string; path: string; body: Record<string, any> }[] };
  await page.context().addCookies([{ name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
    localStorage.setItem("cave:familiar-scope", JSON.stringify(["nova"]));
    localStorage.setItem("cave:active-familiar", "nova");
  });
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const ok = (json: object) => route.fulfill({ json: { ok: true, ...json } });
    if (pathname.startsWith("/api/mcp/servers")) {
      if (options.forbidden) return route.fulfill({ status: 403, json: { ok: false, error: "forbidden" } });
      if (request.method() === "GET") {
        return ok({ runtimeName: options.runtimeName === undefined ? "Claude" : options.runtimeName, canChange: options.canChange ?? true, takesKeys: options.takesKeys ?? true, servers: runtime.servers });
      }
      const body = request.postDataJSON() as Record<string, any>;
      runtime.sent.push({ method: request.method(), path: pathname, body });
      const refuse = (status: number, code: string, error: string) => route.fulfill({ status, json: { ok: false, code, error } });
      if (request.method() === "DELETE") {
        runtime.servers = runtime.servers.filter((server) => server.name !== body.name);
        return ok({});
      }
      if (pathname.endsWith("/check")) return ok({ check: runtime.check });
      if (pathname.endsWith("/sign-in")) {
        runtime.servers = runtime.servers.map((server) => (server.name === body.name ? { ...server, signIn: "done" as const } : server));
        return ok({});
      }
      const spec = body.spec ?? DIRECTORY.find((server) => server.id === body.server)!.spec;
      if (!body.replace && runtime.servers.some((server) => server.name === spec.name)) return refuse(409, "exists", `There's already a connector called ${spec.name}.`);
      if (runtime.check.status === "failed" && !body.anyway) return refuse(422, "check-failed", runtime.check.detail);
      runtime.servers = [...runtime.servers.filter((server) => server.name !== spec.name), {
        name: spec.name, transport: spec.url ? "http" : "stdio", target: spec.url ?? spec.command, enabled: true,
        ...(runtime.check.status === "sign-in" ? { signIn: "needed" as const } : {}),
      }];
      return ok({ name: spec.name, check: runtime.check });
    }
    if (pathname === "/api/mcp") return ok({ servers: options.directory ?? DIRECTORY, withdrawn: [{ id: "slack", displayName: "Slack", reason: "Its server is no longer maintained." }] });
    if (pathname === "/api/marketplace/install") { runtime.sent.push({ method: "POST", path: pathname, body: request.postDataJSON() }); return ok({}); }
    if (pathname === "/api/familiars") return ok({ familiars: [{ ...FAMILIAR, harness: options.harness ?? "claude" }] });
    if (pathname === "/api/sessions/list") return ok({ sessions: [] });
    if (pathname === "/api/roles") return ok({ roles: [] });
    if (pathname === "/api/skills/local") return ok({ skills: [] });
    if (pathname === "/api/capabilities") return ok({ harness_capabilities: [{ harness_id: options.harness ?? "claude", scanned_at: "2026-12-20T10:00:00Z", skills: [], plugins: [], warnings: [], global_instructions: { present: false } }] });
    if (pathname === "/api/harnesses") return ok({ harnesses: [{ id: "claude", label: "Claude Code", installed: true }, { id: "grok", label: "Grok", installed: true }] });
    return route.abort();
  });
  if (options.stayInChat) {
    const project = { id: "p1", name: "Demo", root: "/tmp/demo", access: "write" };
    await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [project] } }));
    await installCompletedFirstUse(page, { project, familiarIds: ["nova"], actingFamiliarId: "nova", permissionMode: "full", harness: "claude", seedWorkspaceScope: true });
  }
  await page.goto("/?mode=chat", { waitUntil: "domcontentloaded" });
  if (options.stayInChat) return runtime;
  await openPrimaryDestination(page, "Familiar");
  await page.getByRole("tablist", { name: "Familiar sections" }).getByRole("tab", { name: "Connectors" }).click();
  await expect(page.getByRole("region", { name: "Connected" })).not.toContainText("Loading", { timeout: 20_000 });
  return runtime;
}

const connected = (page: Page) => page.getByRole("region", { name: "Connected" });
const dialog = (page: Page) => page.getByRole("dialog");

test("a pasted link connects in one step and signs in", async ({ page }) => {
  const runtime = await open(page);
  await expect(connected(page)).toContainText("Nothing connected yet.");
  runtime.check = { status: "sign-in", detail: "Sign in to finish." };
  await page.getByRole("button", { name: "Add your own" }).click();
  const paste = dialog(page).getByRole("textbox", { name: "Link, command or setup code" });
  await expect(paste).toBeFocused();
  await paste.fill("https://mcp.example.com/mcp");
  await expect(dialog(page)).toContainText("Hosted at mcp.example.com");
  await dialog(page).getByRole("button", { name: "Connect", exact: true }).click();
  await expect(dialog(page)).toContainText("Sign in to finish.");
  await expect(dialog(page)).toContainText("Every familiar that uses Claude on this computer can use it, from its next message.");
  await dialog(page).getByRole("button", { name: "Sign in" }).click();
  await expect(dialog(page)).toContainText("Connected and signed in.");
  await dialog(page).getByRole("button", { name: "Done" }).click();
  await expect(connected(page).getByRole("listitem")).toHaveCount(1);
  expect(runtime.sent.map(({ path, body }) => [path, body.spec?.name ?? body.name])).toEqual([["/api/mcp/servers", "example"], ["/api/mcp/servers/sign-in", "example"]]);
});

test("a server that needs a key asks for it by name, privately", async ({ page }) => {
  const runtime = await open(page);
  await page.getByRole("button", { name: "Connect ElevenLabs" }).click();
  const key = dialog(page).getByLabel("ElevenLabs API Key");
  await expect(key).toHaveAttribute("type", "password");
  await expect(key).toBeFocused();
  await dialog(page).getByRole("button", { name: "Connect", exact: true }).click();
  await expect(dialog(page)).toContainText("This is needed to connect.");
  expect(runtime.sent).toEqual([]);
  await key.fill("sk-test-value");
  await key.press("Enter");
  await expect(dialog(page)).toContainText("Connected, with 12 tools.");
  expect(runtime.sent[0]!.body).toMatchObject({ harness: "claude", server: "elevenlabs", values: { ELEVENLABS_API_KEY: "sk-test-value" } });
  await dialog(page).getByRole("button", { name: "Done" }).click();
  await expect(connected(page)).toContainText("Connected, with 12 tools");
  await expect(page.getByRole("button", { name: "Connect ElevenLabs" })).toHaveCount(0);
});

test("a server that doesn't answer isn't saved unless you say so", async ({ page }) => {
  const runtime = await open(page);
  runtime.check = { status: "failed", detail: "It stopped before it connected. It said: bad key" };
  await page.getByRole("button", { name: "Connect Asana" }).click();
  await dialog(page).getByRole("button", { name: "Connect", exact: true }).click();
  await expect(dialog(page).getByRole("alert")).toContainText("It said: bad key");
  expect(runtime.servers).toEqual([]);
  await dialog(page).getByRole("button", { name: "Connect anyway" }).click();
  await expect(dialog(page)).toContainText("Saved, but it didn’t answer");
  await dialog(page).getByRole("button", { name: "Done" }).click();
  await expect(connected(page)).toContainText("Asana");
});

test("a name in use is only replaced when asked", async ({ page }) => {
  const runtime = await open(page, { servers: [{ name: "tools", transport: "stdio", target: "npx old", enabled: true }] });
  await page.getByRole("button", { name: "Add your own" }).click();
  await dialog(page).getByRole("textbox", { name: "Link, command or setup code" }).fill('{"mcpServers":{"tools":{"command":"npx","args":["new"]}}}');
  await expect(dialog(page)).toContainText("This runs a program on your computer. Only connect one you trust.");
  await dialog(page).getByRole("button", { name: "Connect", exact: true }).click();
  await expect(dialog(page).getByRole("alert")).toContainText("already a connector called tools");
  // Agreeing once is enough, even when the new one then fails its check.
  runtime.check = { status: "failed", detail: "It didn't answer in a minute." };
  await dialog(page).getByRole("button", { name: "Replace it" }).click();
  await expect(dialog(page).getByRole("alert")).toContainText("It didn't answer in a minute.");
  await dialog(page).getByRole("button", { name: "Connect anyway" }).click();
  await expect(dialog(page)).toContainText("Saved, but it didn’t answer");
  expect(runtime.sent.map(({ body }) => Boolean(body.replace))).toEqual([false, true, true]);
});

test("a connected server can be checked, signed in to and removed", async ({ page }) => {
  const runtime = await open(page, { servers: [{ name: "linear", transport: "http", target: "https://mcp.linear.app/mcp", enabled: true, signIn: "needed" }] });
  await expect(connected(page)).toContainText("Needs you to sign in");
  await connected(page).getByRole("button", { name: "Sign in to Linear" }).click();
  await expect(connected(page)).toContainText("Connected and signed in");
  runtime.check = { status: "failed", detail: "Nothing answered at that link." };
  await connected(page).getByRole("button", { name: "More for Linear" }).click();
  await page.getByRole("menuitem", { name: "Check again" }).click();
  await expect(connected(page).getByRole("alert")).toContainText("Nothing answered at that link.");
  await connected(page).getByRole("button", { name: "More for Linear" }).click();
  await page.getByRole("menuitem", { name: "Remove" }).click();
  await expect(dialog(page)).toContainText("Every familiar that uses Claude on this computer stops using it.");
  await dialog(page).getByRole("button", { name: "Remove" }).click();
  await expect(connected(page)).toContainText("Nothing connected yet.");
  expect(runtime.servers).toEqual([]);
});

test("an update replaces the connected copy and keeps its key (#7149)", async ({ page }) => {
  const runtime = await open(page, {
    servers: [{ name: "elevenlabs", transport: "stdio", target: "uvx elevenlabs-mcp", enabled: true }],
    directory: [{ ...DIRECTORY[1]!, launchChange: { plugin: "elevenlabs", from: "0.1.1", to: "0.1.2", known: true } }],
  });
  await page.getByRole("button", { name: "Update ElevenLabs" }).click();
  await expect(dialog(page)).toContainText("Leave empty to keep the one you saved.");
  await dialog(page).getByRole("button", { name: "Update", exact: true }).click();
  await expect(dialog(page)).toContainText("Connected, with 12 tools.");
  await expect.poll(() => runtime.sent.map(({ path }) => path)).toEqual(["/api/mcp/servers", "/api/marketplace/install"]);
  expect(runtime.sent[0]!.body).toMatchObject({ server: "elevenlabs", replace: true });
});

test("a runtime Cave can't change gets setup text to copy, and a failed copy says so", async ({ page }) => {
  const runtime = await open(page, { harness: "grok", runtimeName: null, canChange: false, takesKeys: false });
  await page.addInitScript(() => {});
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("blocked")) } }));
  await page.getByRole("button", { name: "Connect Asana" }).click();
  await expect(dialog(page)).toContainText("Cave can’t change Grok’s connectors itself.");
  await expect(dialog(page)).toContainText("~/.grok/config.toml");
  await dialog(page).getByRole("button", { name: "Copy setup" }).click();
  await expect(dialog(page).getByRole("alert")).toContainText("couldn’t be copied");
  await expect(dialog(page).getByLabel("Setup", { exact: true })).toContainText('[mcp_servers."asana"]');
  expect(runtime.sent).toEqual([]);
});

test("a phone is told where its connectors can be seen", async ({ page }) => {
  await open(page, { forbidden: true });
  await expect(connected(page).getByRole("alert")).toHaveText("Open Cave on the computer that runs this familiar to see its connectors.");
  await page.getByRole("button", { name: "Connect Asana" }).click();
  await expect(dialog(page)).toContainText("Cave can’t add this from here.");
  await expect(dialog(page).getByRole("button", { name: "Copy setup" })).toBeEnabled();
});

test("mistakes are said beside the field, and a withdrawn server explains itself", async ({ page }) => {
  await open(page);
  await page.getByRole("searchbox", { name: "Search the directory" }).fill("slack");
  await expect(page.getByText("Slack was withdrawn.")).toBeVisible();
  await page.getByRole("searchbox", { name: "Search the directory" }).fill("");
  await page.getByRole("button", { name: "Add your own" }).first().click();
  const paste = dialog(page).getByRole("textbox", { name: "Link, command or setup code" });
  await paste.fill('npx "my server');
  await expect(dialog(page)).toContainText("A quote in that command is never closed.");
  await paste.fill("npx -y some-server --root \"/My Files\"");
  await expect(dialog(page)).toContainText("Runs on this computer");
  await dialog(page).getByRole("button", { name: /Details/ }).click();
  await expect(dialog(page).getByRole("textbox", { name: "Name" })).toHaveValue("some");
  await dialog(page).getByRole("textbox", { name: "Name" }).fill("not ok!");
  await expect(dialog(page)).toContainText("Use letters, numbers, hyphens or underscores for the name.");
});

test("the chat menu lists what is connected and leads to adding one", async ({ page }, info) => {
  await open(page, { stayInChat: true, servers: [{ name: "linear", transport: "http", target: "https://mcp.linear.app/mcp", enabled: true, signIn: "needed" }] });
  // A phone opens on the chat list, so start a chat to reach the message box.
  if (info.project.name !== "desktop") await page.getByRole("button", { name: /^New (session|chat)$/ }).click();
  await page.getByRole("button", { name: "Tools", exact: true }).first().click();
  await page.getByRole("menuitem", { name: "Connectors" }).click();
  await expect(page.getByRole("menuitem", { name: /^Linear/ })).toContainText("Sign in");
  await expect(page.getByRole("menuitem", { name: /ElevenLabs/ })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Find a connector…" }).click();
  await dialog(page).getByRole("button", { name: "Add your own" }).click();
  await expect(dialog(page).getByRole("textbox", { name: "Link, command or setup code" })).toBeVisible();
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(connected(page)).toContainText("Linear");
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true });

  test("everything fits, and every control is a full-size target", async ({ page }) => {
    await open(page, { servers: [{ name: "linear", transport: "http", target: "https://mcp.linear.app/mcp", enabled: true, signIn: "needed" }] });
    const targets = [
      connected(page).getByRole("button", { name: "Sign in to Linear" }),
      connected(page).getByRole("button", { name: "More for Linear" }),
      page.getByRole("button", { name: "Connect Asana" }),
      page.getByRole("button", { name: "Add your own" }),
    ];
    for (const target of targets) expect(Math.round((await target.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
    const name = page.locator(".familiar-mcp__server-name", { hasText: "ElevenLabs" });
    await name.scrollIntoViewIfNeeded();
    expect((await name.boundingBox())!.height, "a name stays on one line").toBeLessThan(30);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
});
