import { expect, test } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";

// The two contexts share the disposable server’s saved Calendar view and anchor.
test.describe.configure({ mode: "default" });

for (const [zone, width] of [
  ["America/Chicago", 1440],
  ["Asia/Tokyo", 1180],
] as const) {
  test.describe(zone, () => {
    test.use({ timezoneId: zone, viewport: { width, height: 900 } });

    test("a persisted Gantt deadline opens the original task in Calendar", async ({
      page,
    }, info) => {
      await page.clock.setFixedTime(new Date("2026-11-01T12:00:00Z"));
      page.setDefaultTimeout(10_000);
      const title = "Scheduling round trip " + crypto.randomUUID();
      await page
        .context()
        .addCookies([
          {
            name: "cave_onboarding_dismissed",
            value: "1",
            domain: "127.0.0.1",
            path: "/",
          },
        ]);
      await installCompletedFirstUse(page, {
        project: { id: "e2e-project", name: "Workspace", root: "/workspace" },
        familiarIds: ["nova"],
        actingFamiliarId: "nova",
      });
      await page.route("**/api/familiars**", (r) =>
        r.fulfill({
          json: {
            ok: true,
            familiars: ["nova", "sage"].map((id) => ({
              id,
              display_name: id,
              status: "active",
              harness: "codex",
            })),
          },
        }),
      );
      await page.addInitScript(() => {
        if (
          !localStorage.getItem("cave:workspace:familiar-scope-by-project:v1")
        ) {
          localStorage.setItem("cave:workspace:project-scope:v1", "null");
          localStorage.setItem(
            "cave:workspace:familiar-scope-by-project:v1",
            JSON.stringify({ "__all-projects__": ["nova"] }),
          );
        }
        localStorage.setItem("cave:onboarding:dismissed", "1");
        localStorage.setItem("cave:first-use:suppressed", "1");
      });
      await page.goto("/?mode=board", { waitUntil: "domcontentloaded" });
      await page
        .getByRole("button", { name: "New task", exact: true })
        .first()
        .click();
      const form = page.getByRole("dialog", { name: "New task" });
      await form.getByRole("textbox", { name: "Title" }).fill(title);
      await form.getByRole("button", { name: /^Project:/ }).click();
      await page.getByRole("menuitemradio", { name: "E2E Project" }).click();
      const created = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === "/api/board" &&
          r.request().method() === "POST",
      );
      await form
        .getByRole("button", { name: "Create task", exact: true })
        .click();
      const response = await created;
      expect(response.ok()).toBe(true);
      const { card } = await response.json();
      try {
        expect(card.projectId).toBe("e2e-project");
        expect(card.startDate).toBeNull();
        expect(card.endDate).toBeNull();
        expect(card.familiarId).toBe("nova");
        await page.getByRole("button", { name: "Timeline view" }).click();
        const due = page.getByLabel("End date for " + title, { exact: true });
        const patch = page.waitForResponse(
          (r) =>
            r.url().endsWith("/api/board/" + card.id) &&
            r.request().method() === "PATCH",
        );
        const date = await page.evaluate(() =>
          new Date().toLocaleDateString("en-CA"),
        );
        await due.fill(date);
        expect((await patch).ok()).toBe(true);
        await page
          .getByRole("button", { name: "Calendar", exact: true })
          .filter({ visible: true })
          .first()
          .click();
        const calendar = page.getByRole("region", {
          name: "Calendar",
          exact: true,
        });
        const panel = calendar.getByRole("tabpanel");
        const marker = panel.getByRole("button", { name: new RegExp(title) });
        async function verifyDay(day: 1 | 2) {
          for (const name of ["Week", "Month", "Agenda"]) {
            await calendar.getByRole("tab", { name, exact: true }).click();
            await expect(marker).toHaveCount(1);
            if (name === "Week") {
              await expect
                .poll(() =>
                  marker.evaluate((el) =>
                    Array.from(
                      el.parentElement!.parentElement!.children,
                    ).indexOf(el.parentElement!),
                  ),
                )
                .toBe(day - 1);
            } else if (name === "Month") {
              await expect(
                panel
                  .getByRole("gridcell")
                  .filter({
                    has: page.getByRole("button", { name: new RegExp(title) }),
                  }),
              ).toHaveAttribute(
                "aria-label",
                new RegExp("Nov.* " + day + "\\b"),
              );
            } else {
              await expect(
                panel
                  .locator(".cal-agenda-group")
                  .filter({
                    has: page.getByRole("button", { name: new RegExp(title) }),
                  })
                  .locator(".cal-agenda-dnum"),
              ).toHaveText(String(day));
            }
            await page.screenshot({
              path: info.outputPath(name + "-" + day + ".png"),
            });
          }
        }
        const inspector = page.getByRole("dialog", { name: "Card inspector" });
        let priorPeriod = "";
        async function openTask() {
          priorPeriod = await calendar
            .locator(".calendar-heading-button")
            .innerText();
          const original = page.waitForResponse(
            (r) =>
              r.url().endsWith("/api/board/" + card.id) &&
              r.request().method() === "GET",
          );
          await marker.click();
          expect((await (await original).json()).card.id).toBe(card.id);
          await expect(inspector.getByLabel("Card title")).toHaveValue(title);
        }
        async function back() {
          await inspector
            .getByRole("button", { name: "Close", exact: true })
            .first()
            .click();
          await page
            .getByRole("button", { name: "Go back", exact: true })
            .filter({ visible: true })
            .click();
          await expect(
            calendar.getByRole("tab", { name: "Agenda", exact: true }),
          ).toHaveAttribute("aria-selected", "true");
          await expect(calendar.locator(".calendar-heading-button")).toHaveText(
            priorPeriod,
          );
        }
        async function setEndDate(value: string) {
          const update = page.waitForResponse(
            (r) =>
              r.url().endsWith("/api/board/" + card.id) &&
              r.request().method() === "PATCH",
          );
          await inspector.getByLabel("End date", { exact: true }).fill(value);
          expect((await (await update).json()).card.endDate).toBe(
            value || null,
          );
        }
        await verifyDay(1);
        await openTask();
        await setEndDate("2026-11-02");
        await back();
        await verifyDay(2);
        await page.reload();
        await verifyDay(2);
        for (const [familiar, count] of [
          ["sage", 0],
          ["nova", 1],
        ] as const) {
          await page
            .getByRole("button", { name: /^Switch familiar/ })
            .filter({ visible: true })
            .click();
          await page
            .getByRole("option", { name: new RegExp(familiar) })
            .click();
          await expect(
            page
              .getByRole("button", {
                name: new RegExp("Switch familiar — current: " + familiar),
              })
              .filter({ visible: true }),
          ).toBeVisible();
          await expect(marker).toHaveCount(count);
        }
        await page.route("**/api/board", (route) =>
          route.fulfill({ status: 503, json: { ok: false } }),
        );
        await page.reload();
        await expect(
          calendar.getByText("Task deadlines unavailable."),
        ).toBeVisible();
        await page.unroute("**/api/board");
        await calendar.getByRole("button", { name: "Retry deadlines" }).click();
        await verifyDay(2);
        await calendar.locator(".calendar-heading-button").click();
        await calendar.getByRole("button", { name: /November 2\b/ }).click();
        await openTask();
        await setEndDate("");
        await back();
        await page.reload();
        for (const name of ["Week", "Month", "Agenda"]) {
          await calendar.getByRole("tab", { name, exact: true }).click();
          await expect(calendar.getByText("Loading calendar…")).toHaveCount(0);
          await expect(marker).toHaveCount(0);
        }
        await page
          .getByRole("button", { name: /^Tasks(?: \d+)?$/ })
          .filter({ visible: true })
          .first()
          .click();
        await expect(
          page
            .getByRole("region", { name: /without dates/ })
            .getByRole("button", { name: title }),
        ).toBeVisible();
      } finally {
        await page.request.delete("/api/board/" + card.id);
      }
    });
  });
}
