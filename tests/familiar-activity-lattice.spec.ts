import { expect, test, type Page } from "@playwright/test";

import { installFamiliarAnalyticsRoutes, novaSessionsForDay } from "./fixtures/familiar-analytics";

const NOW = Date.now();

const SESSIONS = [
  ...novaSessionsForDay(NOW, 11, 1),
  ...novaSessionsForDay(NOW, 8, 4),
  ...novaSessionsForDay(NOW, 5, 12),
  ...novaSessionsForDay(NOW, 2, 24),
  ...novaSessionsForDay(NOW, 0, 100),
];

async function uniqueNonZeroSteps(page: Page): Promise<string[]> {
  return page.locator('[data-testid="familiar-activity-lattice"]').evaluate((host) => {
    const steps = [...host.querySelectorAll<HTMLElement>(".fa-lattice__day")]
      .map((cell) => cell.dataset.step ?? "")
      .filter((step) => step !== "0" && step !== "");
    return [...new Set(steps)].sort((left, right) => Number(left) - Number(right));
  });
}

async function latticeMetrics(page: Page) {
  return page.locator('[data-testid="familiar-activity-lattice"]').evaluate((host) => {
    const views = host.querySelector<HTMLElement>(".fa-lattice__views");
    const year = host.querySelector<HTMLElement>(".fa-lattice__cell--year");
    const quarter = host.querySelector<HTMLElement>(".fa-lattice__cell--quarter");
    const trend = host.querySelector<HTMLElement>(".fa-lattice__trend");
    const spark = trend?.querySelector<HTMLElement>(".spark");
    const caption = trend?.querySelector<HTMLElement>("figcaption");
    const fortnight = host.querySelector<HTMLElement>(".fa-lattice__cell--fortnight");
    const grid = year?.querySelector<HTMLElement>(".fa-lattice__grid");
    const cell = grid?.querySelector<HTMLElement>(".fa-lattice__day[data-step='4'], .fa-lattice__day");

    if (!views) throw new Error("Missing .fa-lattice__views");
    if (!year) throw new Error("Missing .fa-lattice__cell--year");
    if (!quarter) throw new Error("Missing .fa-lattice__cell--quarter");
    if (!trend) throw new Error("Missing .fa-lattice__trend");
    if (!spark) throw new Error("Missing .spark");
    if (!caption) throw new Error("Missing quarter figcaption");
    if (!fortnight) throw new Error("Missing .fa-lattice__cell--fortnight");
    if (!grid) throw new Error("Missing .fa-lattice__grid");
    if (!cell) throw new Error("Missing .fa-lattice__day cell");

    const rect = (element: HTMLElement) => {
      const box = element.getBoundingClientRect();
      return {
        top: box.top,
        left: box.left,
        right: box.right,
        bottom: box.bottom,
        width: box.width,
        height: box.height,
      };
    };

    return {
      quarter: rect(quarter),
      spark: rect(spark),
      caption: rect(caption),
      fortnight: rect(fortnight),
      viewsFits: views.scrollWidth <= views.clientWidth,
      gridColumnCount: getComputedStyle(views).gridTemplateColumns.trim().split(/\s+/).filter(Boolean).length,
      yearCellRadius: getComputedStyle(cell).borderTopLeftRadius,
      yearCellWidth: cell.getBoundingClientRect().width,
      yearGridScrollWidth: grid.scrollWidth,
      yearGridClientWidth: grid.clientWidth,
    };
  });
}

async function setLatticeHostWidth(page: Page, width: string) {
  await page.getByTestId("familiar-activity-lattice").evaluate((element, nextWidth) => {
    const host = element as HTMLElement;
    host.style.inlineSize = nextWidth;
    host.style.maxInlineSize = nextWidth;
  }, width);
}

test("activity lattice keeps its browser geometry in wide and narrow layouts", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await installFamiliarAnalyticsRoutes(page, { now: NOW, sessions: SESSIONS });

  await page.goto("/dashboard/familiars/nova/analytics");
  await page.getByRole("button", { name: "Expand the activity detail" }).click();

  const lattice = page.getByTestId("familiar-activity-lattice");
  await expect(lattice).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => uniqueNonZeroSteps(page)).toEqual(["1", "2", "3", "4"]);

  await setLatticeHostWidth(page, "760px");
  await expect.poll(async () => (await latticeMetrics(page)).gridColumnCount).toBe(2);

  const wide = await latticeMetrics(page);
  expect(wide.yearCellRadius).toBe("2px");
  expect(wide.caption.top, "quarter figcaption should start at or below the Sparkline").toBeGreaterThanOrEqual(wide.spark.bottom);
  expect(Math.abs(wide.quarter.top - wide.fortnight.top), "quarter and fortnight should align on the same row in wide layout").toBeLessThanOrEqual(2);
  expect(wide.fortnight.left, "fortnight should sit to the right of the quarter in wide layout").toBeGreaterThanOrEqual(wide.quarter.right);

  await setLatticeHostWidth(page, "320px");
  await expect.poll(async () => (await latticeMetrics(page)).gridColumnCount).toBe(1);
  await expect.poll(async () => (await latticeMetrics(page)).viewsFits).toBe(true);

  const narrow = await latticeMetrics(page);
  expect(Math.abs(narrow.quarter.left - narrow.fortnight.left), "quarter and fortnight should share the same left edge in narrow layout").toBeLessThanOrEqual(2);
  expect(narrow.fortnight.top, "fortnight should stack below the quarter in narrow layout").toBeGreaterThanOrEqual(narrow.quarter.bottom);
  expect(narrow.viewsFits, "the lattice views container should not overflow when stacked").toBe(true);
  expect(narrow.yearGridScrollWidth, "the year grid should scroll horizontally instead of collapsing cells").toBeGreaterThan(narrow.yearGridClientWidth);
  const yearGridCanScroll = await lattice.evaluate((host) => {
    const grid = host.querySelector(".fa-lattice__grid") as HTMLElement | null;
    if (!grid) throw new Error("Missing .fa-lattice__grid");
    grid.scrollLeft = grid.scrollWidth;
    return grid.scrollLeft > 0;
  });
  expect(yearGridCanScroll, "the overflowing year grid must remain horizontally scrollable").toBe(true);
  expect(narrow.yearCellWidth, "year cells should keep the reviewed minimum width").toBeGreaterThanOrEqual(6);
});
