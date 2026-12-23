import type { Page } from "@playwright/test";

const MILESTONE_ITEM = {
  id: "toast-clearance-milestone",
  kind: "milestone",
  title: "Mission complete — Full roster at work",
  body: "Every familiar has run a working. Nobody is standing idle. +20 renown.",
  status: "fired",
  createdAt: "2026-08-22T00:00:00.000Z",
  updatedAt: "2026-08-22T00:00:00.000Z",
  firedAt: "2026-08-22T00:00:00.000Z",
  recurrence: { type: "none" },
  source: "system",
};

/** Deliver one real inbox event once the control under test is ready, plus one
 *  more for each extra title. */
export async function holdMilestoneToast(page: Page, extraTitles: string[] = []) {
  const items = [MILESTONE_ITEM, ...extraTitles.map((title, index) => ({ ...MILESTONE_ITEM, id: `${MILESTONE_ITEM.id}-${index}`, title }))];
  let releaseMilestone!: () => void;
  const milestoneReleased = new Promise<void>((resolve) => {
    releaseMilestone = resolve;
  });
  let streamed = false;
  await page.route("**/api/inbox/stream**", async (route) => {
    if (streamed) return route.fulfill({ status: 204, body: "" });
    streamed = true;
    await milestoneReleased;
    await route.fulfill({
      status: 200,
      headers: { "content-type": "text/event-stream", "cache-control": "no-cache" },
      body:
        `data: ${JSON.stringify({ type: "snapshot", items: [] })}\n\n` +
        items.map((item) => `data: ${JSON.stringify({ type: "created", item })}\n\n`).join(""),
    });
  });
  return releaseMilestone;
}
