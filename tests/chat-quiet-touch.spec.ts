import { expect, test, type Locator } from "@playwright/test";
import { openQuietChat, replyTurn, tool, userTurn } from "./fixtures/chat-quiet";

// A touch phone on every project: `pointer: coarse` is what the rules read.
test.use({ serviceWorkers: "block", hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

// Another spec's reminder would open over the top of the chat.
test.beforeEach(async ({ page }) => {
  await page.route("**/api/inbox**", (route) => route.fulfill({ json: { ok: true, items: [] } }));
});

/** How far a tap can land from a control's middle and still reach it, both ways. */
async function reach(control: Locator): Promise<{ width: number; height: number }> {
  await expect(control).toBeVisible();
  return control.evaluate((element) => {
    element.scrollIntoView({ block: "center", behavior: "instant" });
    const box = element.getBoundingClientRect();
    const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
    const hits = (px: number, py: number) => {
      const top = document.elementFromPoint(px, py);
      return top !== null && element.contains(top);
    };
    const run = (dx: number, dy: number) => {
      let steps = 0;
      while (steps < 200 && hits(x + dx * steps, y + dy * steps)) steps += 1;
      return steps;
    };
    return { width: run(1, 0) + run(-1, 0), height: run(0, 1) + run(0, -1) };
  });
}

/** Waits out the page's own opening motion, which can cover a control briefly. */
async function expectFullTarget(control: Locator, name: string) {
  await expect.poll(async () => {
    const { width, height } = await reach(control);
    return Math.min(width, height);
  }, { message: name }).toBeGreaterThanOrEqual(43);
}

test("the small controls around a reply take a full-size tap on a phone (#7312)", async ({ page }) => {
  const main = await openQuietChat(page, { turns: [userTurn(), replyTurn("Changed the read.\n\n```ts\nconst rows = await read(file);\nreturn rows;\n```\n", {
    tools: [tool("t1", "Edit", { file_path: "/tmp/moonlight/src/import.ts", old_string: "readFile", new_string: "open" }, "The file was updated.")],
  })] });
  await expectFullTarget(main.getByRole("button", { name: "Run summary" }), "Run summary");
  await expectFullTarget(main.locator(".cave-code-collapse-btn").first(), "Collapse code");
  await expectFullTarget(main.getByRole("button", { name: "Open profile settings" }).first(), "Your picture");
  await expectFullTarget(main.locator(".cave-linear-turn-avatar-btn").first(), "The familiar's picture");
  await expectFullTarget(main.locator(".streaming-turn-current__copy").first(), "Copy");
  await expectFullTarget(main.locator(".cave-edit-card__review").first(), "Review");
  await expectFullTarget(main.locator(".cave-composer-input").first(), "Message box");
});

test("your own photo takes a full-size tap too (#7312)", async ({ page }) => {
  await page.route("**/api/profile", (route) => route.fulfill({ json: { ok: true, profile: {}, avatar: { present: true, updatedAt: "2026-12-01T00:00:00.000Z" } } }));
  await page.route("**/api/profile/avatar**", (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#888"/></svg>' }));
  const main = await openQuietChat(page, { turns: [userTurn(), replyTurn("Done.")] });
  await expectFullTarget(main.locator("button.cave-linear-turn-avatar--human").first(), "Your photo");
});

test("questions from a familiar take a full-size tap on a phone (#7312)", async ({ page }) => {
  const main = await openQuietChat(page, { turns: [userTurn(), replyTurn('Which way?\n<coven:approve kind="questions" id="a" prompt="Where should the rows be kept?" options="In memory|In a local file" />')] });
  await main.getByText("In memory", { exact: true }).click();
  for (const name of ["Send answers", "Skip"]) {
    const box = (await main.getByRole("button", { name }).boundingBox())!;
    expect(Math.min(box.width, box.height), name).toBeGreaterThanOrEqual(43.5);
  }
});
