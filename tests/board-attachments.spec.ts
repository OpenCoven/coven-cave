import { test, expect } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

test("Chat composer files stage and display as chips with remove controls", async ({ page, isMobile }) => {
  const project = { id: "alpha", name: "Alpha", root: "/workspace/alpha" };
  const familiar = { id: "cody", display_name: "Cody", role: "assistant", status: "active" };
  await installCompletedFirstUse(page, { project, familiarIds: [familiar.id], actingFamiliarId: familiar.id });
  await page.route("**/api/projects", route => route.fulfill({ json: { ok: true, projects: [project] } }));
  await page.route("**/api/familiars**", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, familiars: [familiar] }) }),
  );
  await page.route("**/api/sessions/list**", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, sessions: [] }) }),
  );
  await page.route("**/api/escalations**", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, count: 0 }) }),
  );
  await page.addInitScript(() => window.localStorage.setItem("cave:onboarding:dismissed", "1"));

  await page.goto("/", { waitUntil: "domcontentloaded" });
  if (isMobile) await page.getByRole("button", { name: "New session", exact: true }).click();

  // ── Stage two files ──────────────────────────────────────────────────────────
  await page.getByTestId("chat-main").getByRole("button", { name: "Tools", exact: true }).click();
  const attach = page.getByRole("menuitem", { name: "Attach images, videos, or files", exact: true });
  await expect(attach).toBeVisible();
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    attach.click(),
  ]);
  await chooser.setFiles([
    {
      name: "spec.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("# Spec\n- do the thing\n"),
    },
    {
      name: "shot.png",
      mimeType: "image/png",
      buffer: Buffer.from("fake image bytes"),
    },
  ]);

  const markdown = page.getByRole("button", { name: "Remove spec.md", exact: true });
  const screenshot = page.getByRole("button", { name: "Remove shot.png", exact: true });
  await expect(markdown).toBeVisible();
  await expect(screenshot).toBeVisible();
  await markdown.click();
  await expect(markdown).toHaveCount(0);
  await expect(screenshot).toBeVisible();
  await screenshot.click();
  await expect(screenshot).toHaveCount(0);
});
