import { expect, test } from "@playwright/test";
import { askQuietly, openQuietChat, replyTurn, tool, userTurn, writeReply } from "./fixtures/chat-quiet";

test.use({ serviceWorkers: "block" });

const READ = tool("t1", "Read", { file_path: "/tmp/moonlight/import.ts" }, "export const rows = [];");
const RUN = tool("t2", "Bash", { command: "pnpm test import" }, "3 passed");
const FAILED = tool("t3", "Bash", { command: "pnpm lint" }, "1 problem", { status: "error" });

test("calls made one after another share one surface, and only trouble is spelled out (#7312)", async ({ page }) => {
  const main = await openQuietChat(page, { turns: [userTurn(), replyTurn("All done.", { tools: [READ, RUN, FAILED] })] });
  const calls = main.locator("[data-timeline-kind=tool] > .cave-tool-block");
  await expect(calls).toHaveCount(3);

  const boxes = await calls.evaluateAll((rows) => rows.map((row) => {
    const box = row.getBoundingClientRect();
    const style = getComputedStyle(row);
    return { top: box.top, bottom: box.bottom, above: style.borderTopLeftRadius, below: style.borderBottomLeftRadius };
  }));
  expect(boxes[1].top - boxes[0].bottom, "no gap between neighbours").toBeCloseTo(0, 0);
  expect(boxes[2].top - boxes[1].bottom, "no gap between neighbours").toBeCloseTo(0, 0);
  expect(boxes[0].above).not.toBe("0px");
  expect([boxes[0].below, boxes[1].above, boxes[1].below, boxes[2].above]).toEqual(["0px", "0px", "0px", "0px"]);
  expect(boxes[2].below).not.toBe("0px");

  // The word stays in the row's name for a screen reader; the eye sees a tick.
  const trigger = calls.nth(0).locator("button.ui-disclosure__trigger");
  await expect(trigger).toHaveAccessibleName(/Read import\.ts Succeeded/);
  expect((await calls.nth(0).getByText("Succeeded").boundingBox())?.width ?? 0).toBeLessThanOrEqual(1);
  await expect(calls.nth(2).getByText("Failed", { exact: true })).toBeVisible();
  expect((await calls.nth(2).getByText("Failed", { exact: true }).boundingBox())!.width).toBeGreaterThan(10);
});

test("a running call says so, and an open one stays open when the next arrives (#7312)", async ({ page }) => {
  const main = await openQuietChat(page);
  await askQuietly(page, main);
  await writeReply(page, { kind: "tool_use", ...READ });
  const reply = main.locator(".cave-linear-turn--assistant").last();
  const first = reply.locator(".cave-tool-block").first();
  await first.locator("button.ui-disclosure__trigger").first().click();
  await expect(first).toHaveAttribute("data-expanded", "true");
  await writeReply(page, { kind: "tool_use", ...tool("t4", "Bash", { command: "pnpm test import" }, undefined, { status: "running" }) });
  await expect(reply.locator(".cave-tool-block")).toHaveCount(2);
  await expect(reply.locator(".cave-tool-block").nth(1).getByText("Running", { exact: true })).toBeVisible();
  await expect(first).toHaveAttribute("data-expanded", "true");
});
