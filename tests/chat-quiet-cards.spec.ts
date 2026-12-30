import { expect, test } from "@playwright/test";
import { openQuietChat, replyTurn, tool, userTurn } from "./fixtures/chat-quiet";

test.use({ serviceWorkers: "block" });

test("every card in a reply is the same surface (#7312)", async ({ page }) => {
  const main = await openQuietChat(page, { turns: [userTurn(), replyTurn([
    "Three files changed.",
    "",
    "| File | Lines |",
    "| --- | --- |",
    "| import.ts | 12 |",
    "",
    '<coven:approve kind="questions" id="a" prompt="Where should the rows be kept?" options="In memory|In a local file" />',
  ].join("\n"), {
    tools: [
      tool("t1", "Bash", { command: "pnpm test import" }, "3 passed"),
      tool("t2", "Edit", { file_path: "/tmp/moonlight/src/import.ts", old_string: "readFile", new_string: "open" }, "The file was updated."),
    ],
  })] });
  const questions = main.locator(".cave-approve");
  await expect(questions).toBeVisible();
  const cards = { questions, call: main.locator(".cave-tool-block").first(), table: main.locator(".cave-table-scroll") };
  const surface = async (name: keyof typeof cards) => cards[name].evaluate((element) => {
    const { backgroundColor, borderTopColor, borderTopStyle, borderStartStartRadius } = getComputedStyle(element);
    return { backgroundColor, borderTopColor, borderTopStyle, borderStartStartRadius };
  });
  const shared = await surface("questions");
  expect(shared.borderStartStartRadius).toBe("12px");
  expect(await surface("call"), "a tool call").toEqual(shared);
  expect(await surface("table"), "a table").toEqual(shared);
});

test("what opens inside Run details stands apart from its card (#7312)", async ({ page }) => {
  // Calls saved without a place in the reply are listed in Run details.
  const main = await openQuietChat(page, { turns: [userTurn(), replyTurn("The import now reads each file once.", {
    tools: [tool("t1", "Bash", { command: "pnpm test import" }, "3 passed", { activity: undefined, textOffset: undefined })],
  })] });
  const details = main.locator(".streaming-turn-activity");
  const trigger = details.locator("> .ui-disclosure__header > .ui-disclosure__trigger");
  await expect(trigger).toBeVisible();
  // The hover fill follows the closed card's corners.
  const corner = (element: Element) => getComputedStyle(element).borderStartStartRadius;
  expect(await trigger.evaluate(corner)).toBe(await details.evaluate(corner));
  await trigger.click();
  const call = details.locator(".cave-tool-block").first();
  if (!(await call.isVisible())) await details.locator(".cave-work-line > .ui-disclosure__header > .ui-disclosure__trigger").click();
  await call.locator(".cave-tool-block__summary").click();
  await expect(call).toHaveAttribute("data-expanded", "true");
  const ground = (element: Element) => getComputedStyle(element).backgroundColor;
  await expect.poll(() => call.evaluate(ground)).not.toBe(await details.evaluate(ground));
  await expect.poll(() => call.evaluate(ground)).not.toMatch(/rgba\(.*, 0\)|\/ 0\)/);
});
