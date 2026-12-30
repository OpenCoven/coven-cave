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
