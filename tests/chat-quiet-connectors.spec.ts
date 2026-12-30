import { expect, test, type Page } from "@playwright/test";
import { openQuietChat } from "./fixtures/chat-quiet";

test.use({ serviceWorkers: "block" });

const LINEAR = { id: "linear", transport: "http", title: "Linear", target: "https://mcp.linear.app/mcp", spec: { name: "linear", url: "https://mcp.linear.app/mcp", transport: "http" }, needs: [] };

async function runtime(page: Page, servers: Array<Record<string, unknown>>, list: { fails?: boolean } = {}) {
  await page.route("**/api/mcp", (route) => route.fulfill({ json: { ok: true, servers: [LINEAR], withdrawn: [] } }));
  await page.route(/\/api\/mcp\/servers/, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === "GET") return list.fails
      ? route.fulfill({ status: 500, json: { ok: false } })
      : route.fulfill({ json: { ok: true, runtimeName: "Claude", canChange: true, takesKeys: true, servers } });
    if (path.endsWith("/sign-in")) { servers.forEach((server) => { if (server.signIn) server.signIn = "done"; }); return route.fulfill({ json: { ok: true } }); }
    servers.push({ name: "linear", transport: "http", target: LINEAR.target, enabled: true });
    return route.fulfill({ json: { ok: true, name: "linear", check: { status: "connected", detail: "Connected, with 12 tools." } } });
  });
}

async function find(page: Page) {
  await page.getByRole("button", { name: /^(Tools|Chat options)$/ }).filter({ visible: true }).first().click();
  await page.getByRole("menuitem", { name: "Connectors" }).click();
  await page.getByRole("menuitem", { name: "Find a connector…" }).click();
  return page.getByRole("dialog", { name: "Connectors" });
}

test("connect one and use it without leaving the chat (#7312)", async ({ page }) => {
  const servers = [{ name: "github", transport: "http", target: "https://example.com/mcp", enabled: true, signIn: "needed" }];
  await runtime(page, servers);
  const main = await openQuietChat(page);
  const box = main.locator(".cave-composer-input").first();
  await box.fill("list open issues");
  const dialog = await find(page);
  await expect(dialog.getByText("Sign in before a familiar can use it")).toBeVisible();
  await dialog.getByRole("button", { name: "Sign in to GitHub" }).click();
  await expect(dialog.getByRole("button", { name: "Use GitHub" })).toBeVisible();

  await dialog.getByRole("searchbox", { name: "Search connectors" }).or(dialog.getByRole("textbox", { name: "Search connectors" })).fill("lin");
  const connect = dialog.getByRole("button", { name: "Connect Linear" });
  const own = dialog.getByRole("button", { name: "Add your own" });
  if (test.info().project.name !== "desktop") expect(await own.evaluate((button: HTMLElement) => button.offsetHeight), "easy to tap").toBeGreaterThanOrEqual(44);
  if (test.info().project.name !== "desktop") expect(await connect.evaluate((button: HTMLElement) => button.offsetHeight), "easy to tap").toBeGreaterThanOrEqual(44);
  await connect.click();
  await page.getByRole("dialog").getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  await dialog.getByRole("button", { name: "Use Linear" }).click();

  await expect(dialog).toHaveCount(0);
  await expect(box).toHaveValue("Use Linear to list open issues");
  await expect(page).toHaveURL(/quiet-chat/);
  await expect(box).toBeFocused();
});

test("one already connected under another name isn't offered again, and sign-ins don't mix (#7312)", async ({ page }) => {
  await runtime(page, [
    { name: "work-tracker", transport: "http", target: "https://mcp.linear.app/mcp", enabled: true },
    { name: "github", transport: "http", target: "https://example.com/a", enabled: true, signIn: "needed" },
    { name: "notion", transport: "http", target: "https://example.com/b", enabled: true, signIn: "needed" },
  ]);
  // GitHub refuses at once; Notion is still waiting for its browser window.
  await page.route("**/api/mcp/servers/sign-in", async (route) => {
    if (JSON.stringify(route.request().postDataJSON()).includes("notion")) return;
    await route.fulfill({ status: 502, json: { ok: false, code: "failed", error: "GitHub said no." } });
  });
  await openQuietChat(page);
  const dialog = await find(page);
  await expect(dialog.getByText("Everything here is connected.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Connect Linear" })).toHaveCount(0);
  const notion = dialog.getByRole("button", { name: "Sign in to Notion" });
  await notion.click();
  await expect(notion).toBeDisabled();
  await dialog.getByRole("button", { name: "Sign in to GitHub" }).click();
  await expect(dialog.getByText("GitHub said no.")).toBeVisible();
  await expect(notion, "Notion is still signing in").toBeDisabled();
});

test("a list that can't load says so and offers another try (#7312)", async ({ page }) => {
  const list = { fails: true };
  await runtime(page, [], list);
  await openQuietChat(page);
  const dialog = await find(page);
  await expect(dialog.getByRole("alert")).toContainText("Connectors couldn't be loaded.");
  await expect(dialog.getByText("Nothing connected yet.")).toHaveCount(0);
  list.fails = false;
  await dialog.getByRole("button", { name: "Try again" }).click();
  await expect(dialog.getByText("Nothing connected yet.")).toBeVisible();
});
