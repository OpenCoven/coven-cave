import { test, expect } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

// Home-composer attachment staging, end to end (originally arc #2219→#2234,
// updated for consolidated toolbar where Task destination moved to board view).
// Use an introduced workspace so setup cannot intercept attachment actions.

test("home composer files stage and display as chips with remove controls", async ({ page }) => {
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

  await page.goto("/?mode=home", { waitUntil: "domcontentloaded" });

  // ── Stage two files ──────────────────────────────────────────────────────────
  await page.getByRole("button", { name: "Composer actions" }).click();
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

  // Both chips appear
  await expect(page.locator(".hc-attachment-name")).toHaveText(["spec.md", "shot.png"]);

  // Count header reads "2/50 attached"
  await expect(page.locator(".hc-attachments-count")).toHaveText("2/50 attached");

  // ── Per-chip remove ──────────────────────────────────────────────────────────
  await page.getByRole("button", { name: "Remove spec.md" }).click();
  await expect(page.locator(".hc-attachment-name")).toHaveText(["shot.png"]);
  await expect(page.locator(".hc-attachments-count")).toHaveText("1/50 attached");

  // ── Clear all ────────────────────────────────────────────────────────────────
  await page.locator(".hc-attachments-clear").click();
  await expect(page.locator(".hc-attachments")).not.toBeVisible();
});
