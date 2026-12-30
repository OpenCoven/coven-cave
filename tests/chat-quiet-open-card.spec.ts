import { expect, test } from "@playwright/test";
import { openQuietChat, replyTurn, tool, userTurn } from "./fixtures/chat-quiet";

test.use({ serviceWorkers: "block" });

test("an open call is one surface, and an edit names its file once (#7312)", async ({ page }) => {
  const main = await openQuietChat(page, { turns: [userTurn(), replyTurn("Changed.", { tools: [
    tool("e1", "Edit", { file_path: "/tmp/moonlight/src/import.ts", old_string: "const a = 1;", new_string: "const a = 2;" }, "The file was updated."),
  ] })] });
  const card = main.locator(".cave-edit-card").first();
  await card.locator("button.ui-disclosure__trigger").first().click();
  const body = card.locator(":scope > .ui-disclosure__body");
  await expect(body).toBeVisible();
  await expect(body).toHaveCSS("border-top-width", "0px");
  await expect(body).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(body.getByRole("button", { name: "src/import.ts" })).toBeVisible();
  const code = body.locator(".cave-code-wrap").first();
  await expect(code.getByText("const a = 2;")).toBeVisible();
  // The rows that repeat the path are hidden, not removed: Copy takes the
  // whole patch, and the block still knows its language.
  await expect(code.locator('.cave-line[data-line="1"]')).toBeHidden();
  await expect(code.locator('.cave-line[data-line="2"]')).toBeHidden();
  await expect(code.locator('.cave-line[data-line="1"]')).toHaveText("--- a/tmp/moonlight/src/import.ts");
  await expect(code.locator('.cave-line[data-line="3"]')).toBeVisible();
  await expect(code.locator(".cave-diff-add")).toHaveCount(1);
  await expect(code.getByText("4 lines")).toBeHidden();
});

test("an empty new file still shows its row, and a deleted file isn't a link (#7312)", async ({ page }) => {
  const main = await openQuietChat(page, { turns: [userTurn(), replyTurn("Changed.", { tools: [
    tool("w1", "Write", { file_path: "/tmp/moonlight/src/empty.ts", content: "" }, "The file was created."),
    tool("d1", "file_change", { changes: [{ path: "/tmp/moonlight/src/old.ts", kind: "delete", diff: "const a = 1;\n" }] }, "completed"),
  ] })] });
  const [empty, deleted] = [main.locator(".cave-edit-card").nth(0), main.locator(".cave-edit-card").nth(1)];
  await empty.locator("button.ui-disclosure__trigger").first().click();
  await expect(empty.locator('.cave-line[data-line="1"]')).toBeVisible();
  await deleted.locator("button.ui-disclosure__trigger").first().click();
  const body = deleted.locator(":scope > .ui-disclosure__body");
  await expect(body.getByText("src/old.ts", { exact: true })).toBeVisible();
  await expect(body.getByRole("button", { name: "src/old.ts" })).toHaveCount(0);
});
