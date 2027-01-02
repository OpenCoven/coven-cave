import { expect, test } from "@playwright/test";
import { openQuietChat, replyTurn, userTurn } from "./fixtures/chat-quiet";

test.use({ serviceWorkers: "block" });

// The phone header is the same at every phone width, so the desktop project
// checks it too instead of skipping.
for (const width of [320, 390, 430]) {
  test(`the phone header rests on the name, and offline gets its own line: ${width}px (#7312)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const turns = [userTurn(), replyTurn("The import now reads each file once.")];
    let main = await openQuietChat(page, { turns });
    const identity = main.locator(".cave-mobile-header-identity");
    await expect(identity.locator(".cave-mobile-header-familiar").getByText("Nova", { exact: true })).toBeVisible();
    await expect(identity.getByText("ready", { exact: true })).toHaveCount(0);
    const info = identity.getByRole("button", { name: /chat context/ });
    const target = (await info.boundingBox())!;
    expect(target.width).toBeGreaterThanOrEqual(44);
    expect(target.height).toBeGreaterThanOrEqual(44);
    await expect(info).toHaveCSS("border-top-width", "0px");
    await info.click();
    await expect(info).toHaveAttribute("aria-expanded", "true");
    await info.click();

    await page.unroute("**/api/daemon/connection**");
    // The same address again would keep the page, and its last answer.
    await page.goto("about:blank");
    main = await openQuietChat(page, { turns, offline: true });
    const offline = main.locator(".cave-mobile-offline");
    await expect(offline).toContainText("Server offline");
    const setup = offline.getByRole("button", { name: "Open setup" });
    await expect(setup).toBeVisible();
    // Nothing overlaps the name and nothing runs off the side.
    const name = (await main.locator(".cave-mobile-header-familiar").getByText("Nova", { exact: true }).boundingBox())!;
    const line = (await offline.boundingBox())!;
    expect(line.y).toBeGreaterThanOrEqual(name.y + name.height - 1);
    expect((await setup.boundingBox())!.x + (await setup.boundingBox())!.width).toBeLessThanOrEqual(width);
    expect((await main.locator(".cave-mobile-header-identity").getByRole("button", { name: /chat context/ }).boundingBox())!.x + 44).toBeLessThanOrEqual(width);
    // Offline and the last run share a line where both fit, so a short phone
    // keeps its space for the chat and its error card.
    if (width >= 390) {
      const run = main.locator(".cave-chat-header-status").getByRole("button").first();
      await expect(run).toBeVisible();
      const [offlineRow, runRow] = [(await offline.boundingBox())!, (await run.boundingBox())!];
      expect(runRow.y + runRow.height / 2).toBeGreaterThan(offlineRow.y);
      expect(runRow.y + runRow.height / 2).toBeLessThan(offlineRow.y + offlineRow.height);
      expect(runRow.x + runRow.width).toBeLessThanOrEqual(width);
    }
  });
}

test("the desktop offline line keeps a space between its facts (#7312)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const main = await openQuietChat(page, { turns: [userTurn(), replyTurn("Done.")], offline: true });
  await expect(main.locator(".cave-chat-meta-line").first()).toContainText(/Server offline\s*·\s*runtime not recorded/);
});
