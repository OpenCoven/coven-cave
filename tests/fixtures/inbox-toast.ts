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

/** Deliver one real inbox event once the control under test is ready. */
export async function holdMilestoneToast(page: Page) {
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
        `data: ${JSON.stringify({ type: "created", item: MILESTONE_ITEM })}\n\n`,
    });
  });
  return releaseMilestone;
}
