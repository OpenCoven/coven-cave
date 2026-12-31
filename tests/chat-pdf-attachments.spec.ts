import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";

import { installCompletedFirstUse } from "./fixtures/first-use";
import { japanesePdf, lockedPdf, scannedPdf, textPdf } from "./fixtures/pdf-files";

// Reading a PDF attachment in Chat (#7352): its pages, text, zoom and download,
// and plain words when it can't be shown. The PDFs are real and pdf.js reads
// them; only Cave's API answers are routed.
test.use({ serviceWorkers: "block" });
// The first PDF of a run also starts pdf.js's worker.
test.describe.configure({ timeout: 120_000 });

const ISO = "2026-12-30T10:00:00.000Z";
const SESSION = {
  id: "s-pdf", title: "Read the brief", status: "idle", project_root: "/tmp/coven-cave", harness: "claude",
  familiarId: "nova", exit_code: null, archived_at: null, attention: { state: "none", since: null, reason: null },
  created_at: ISO, updated_at: ISO,
};
const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000.pdf`;
const BRIEF = textPdf(["FIRST PAGE", "SECOND PAGE", "THIRD PAGE"]);
const LONG = textPdf(Array.from({ length: 120 }, (_, index) => `PAGE NUMBER ${index + 1}`));
const FILES: Record<string, Buffer> = {
  [id(1)]: BRIEF,
  [id(2)]: LONG,
  [id(3)]: scannedPdf(),
  [id(4)]: lockedPdf(),
  [id(5)]: Buffer.from("%PDF-1.4\nthis is not a PDF"),
  [id(8)]: textPdf(["TURNED PAGE"], "", [], 90),
  [id(9)]: japanesePdf(),
};
const REFUSED = "00000010-0000-4000-8000-000000000000.pdf";
const MISSING = id(6);
const FLAKY = id(7);

type Traffic = { failFlaky: boolean; stall: boolean; pdfjs: string[] };

async function openChat(page: Page): Promise<Traffic> {
  const traffic: Traffic = { failFlaky: true, stall: false, pdfjs: [] };
  page.on("request", (request) => {
    if (/pdf\.worker|\/pdfjs\//.test(request.url())) traffic.pdfjs.push(new URL(request.url()).pathname);
  });
  await page.addInitScript(() => {
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:shell:min-applied:cave.shell.widths.v3", "1");
    localStorage.setItem("cave:shell:min-applied:cave.shell.widths.v3.two-pane", "1");
  });
  await page.route("**/api/familiars**", (route) => route.fulfill({
    json: { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" }] },
  }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [SESSION] } }));
  const pdf = (name: string, storedId?: string) => ({ name, type: "application/pdf", size: 24_000, ...(storedId ? { storedId } : {}) });
  await page.route("**/api/chat/conversation/**", (route) => route.fulfill({
    json: {
      ok: true,
      conversation: {
        activeLeafId: "a1",
        turns: [
          {
            id: "u1", role: "user", text: "Read these for me", createdAt: ISO,
            attachments: [
              pdf("brief.pdf", id(1)), pdf("handbook.pdf", id(2)), pdf("receipt.pdf", id(3)), pdf("locked.pdf", id(4)),
              pdf("damaged.pdf", id(5)), pdf("gone.pdf", MISSING), pdf("flaky.pdf", FLAKY), pdf("before-this-release.pdf"),
              pdf("japanese.pdf", id(9)), pdf("on-a-phone.pdf", REFUSED),
              { ...pdf("just-sent.pdf"), dataUrl: `data:application/pdf;base64,${BRIEF.toString("base64")}` },
            ],
          },
          { id: "a1", parentId: "u1", role: "assistant", text: "Here is my report.", createdAt: ISO, attachments: [pdf("report.pdf", id(8))] },
        ],
      },
    },
  }));
  await page.route("**/api/chat/attachment?**", (route) => {
    if (traffic.stall) return; // never answered
    const wanted = new URL(route.request().url()).searchParams.get("id") ?? "";
    if (wanted === FLAKY && traffic.failFlaky) return route.fulfill({ status: 500, json: { ok: false } });
    if (wanted === REFUSED) return route.fulfill({ status: 403, json: { ok: false, error: "local_request_required" } });
    const body = wanted === FLAKY ? BRIEF : FILES[wanted];
    return body
      ? route.fulfill({ body, contentType: "application/pdf" })
      : route.fulfill({ status: 404, json: { ok: false, error: "attachment not found" } });
  });
  await installCompletedFirstUse(page, { project: { id: "cave", name: "Cave", root: SESSION.project_root }, familiarIds: ["nova"], actingFamiliarId: "nova", harness: SESSION.harness });
  await page.goto(`/?mode=chat#chat-${SESSION.id}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByTitle("View brief.pdf")).toBeVisible({ timeout: 60_000 });
  return traffic;
}

async function openPdf(page: Page, name: string): Promise<Locator> {
  await page.getByTitle(`View ${name}`).click();
  const reader = page.getByRole("dialog", { name: `Preview ${name}` });
  await expect(reader).toBeVisible();
  return reader;
}

const pageBox = (reader: Locator, number: number) => reader.getByRole("group", { name: `Page ${number}`, exact: true });
const pages = (reader: Locator) => reader.getByRole("region", { name: /^Pages of/ });

/** How much of a drawn page is dark. A blank page is 0. */
function ink(canvas: Locator): Promise<number> {
  return canvas.evaluate((element) => {
    const { width, height } = element as HTMLCanvasElement;
    const { data } = (element as HTMLCanvasElement).getContext("2d")!.getImageData(0, 0, width, height);
    let dark = 0;
    for (let at = 0; at < data.length; at += 4) if (data[at] < 128) dark += 1;
    return dark / (width * height);
  });
}

test("a PDF opens to its pages, with words you can select", async ({ page, isMobile }) => {
  const traffic = await openChat(page);
  expect(traffic.pdfjs, "a chat with PDFs in it doesn't load the PDF code").toEqual([]);
  const reader = await openPdf(page, "brief.pdf");
  await expect(reader.getByText("Page 1 of 3")).toBeVisible({ timeout: 30_000 });
  await expect(pageBox(reader, 1).getByText("FIRST PAGE")).toBeAttached();
  expect(await ink(pageBox(reader, 1).locator("canvas"))).toBeGreaterThan(0.001);

  // The invisible words sit on the drawn ones, not beside them.
  const [sheet, words] = await Promise.all([pageBox(reader, 1).boundingBox(), pageBox(reader, 1).getByText("FIRST PAGE").boundingBox()]);
  expect(Math.abs((words!.x - sheet!.x) / sheet!.width - 72 / 612)).toBeLessThan(0.02);
  expect(Math.abs((words!.y - sheet!.y) / sheet!.height - 80 / 792)).toBeLessThan(0.03);

  await pages(reader).evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect(reader.getByText("Page 3 of 3")).toBeVisible();
  await expect(pageBox(reader, 3).getByText("THIRD PAGE")).toBeAttached();

  await page.keyboard.press("Escape");
  await expect(reader).toBeHidden();
  // A tap never focuses a button in WebKit, so there is nothing to go back to.
  if (!isMobile) await expect(page.getByTitle("View brief.pdf")).toBeFocused();
});

test("a familiar's PDF and one you just sent open the same way", async ({ page }) => {
  await openChat(page);
  let reader = await openPdf(page, "just-sent.pdf");
  await expect(pageBox(reader, 1).getByText("FIRST PAGE")).toBeAttached({ timeout: 30_000 });
  await reader.getByRole("button", { name: "Close" }).click();

  reader = await openPdf(page, "report.pdf");
  await expect(pageBox(reader, 1).getByText("TURNED PAGE")).toBeAttached({ timeout: 30_000 });
  // Saved sideways: the page is wide, and its words turn with it.
  const [sheet, words] = await Promise.all([pageBox(reader, 1).boundingBox(), pageBox(reader, 1).getByText("TURNED PAGE").boundingBox()]);
  expect(sheet!.width).toBeGreaterThan(sheet!.height);
  expect(words!.height).toBeGreaterThan(words!.width);
  expect((words!.x - sheet!.x) / sheet!.width).toBeGreaterThan(0.8);
});

test("a long PDF draws only the pages near you, and the keyboard moves through it", async ({ page }) => {
  await openChat(page);
  const reader = await openPdf(page, "handbook.pdf");
  await expect(reader.getByText("Page 1 of 120")).toBeVisible({ timeout: 30_000 });
  await pages(reader).focus();
  await page.keyboard.press("End");
  await expect(reader.getByText("Page 120 of 120")).toBeVisible();
  await expect(pageBox(reader, 120).getByText("PAGE NUMBER 120")).toBeAttached();
  expect(await reader.locator("canvas").count()).toBeLessThan(12);
  // Chromium drops a key pressed while its own scroll is still settling.
  await expect(async () => {
    await page.keyboard.press("Home");
    await expect(reader.getByText("Page 1 of 120")).toBeVisible({ timeout: 1_000 });
  }).toPass();
});

test("zooming keeps your place, and one press fits the page again", async ({ page }) => {
  await openChat(page);
  const reader = await openPdf(page, "handbook.pdf");
  await expect(pageBox(reader, 1).locator("canvas")).toBeVisible({ timeout: 30_000 });
  const fitted = (await pageBox(reader, 1).boundingBox())!.width;
  await pageBox(reader, 50).evaluate((element) => element.scrollIntoView());
  await expect(reader.getByText("Page 50 of 120")).toBeVisible();

  await reader.getByRole("button", { name: "Zoom in" }).click();
  await reader.getByRole("button", { name: "Zoom in" }).click();
  await expect(reader.getByText("Page 50 of 120")).toBeVisible();
  await expect(pageBox(reader, 50).getByText("PAGE NUMBER 50")).toBeAttached();
  expect((await pageBox(reader, 50).boundingBox())!.width).toBeGreaterThan(fitted * 1.2);

  await reader.getByRole("button", { name: /Fit to the window/ }).click();
  await expect.poll(async () => Math.round((await pageBox(reader, 50).boundingBox())!.width)).toBe(Math.round(fitted));
  await expect(reader.getByText("Page 50 of 120")).toBeVisible();
});

test("a page fits the window without scrolling sideways, and its buttons are easy to press", async ({ page, isMobile }) => {
  await openChat(page);
  const reader = await openPdf(page, "brief.pdf");
  await expect(pageBox(reader, 1).locator("canvas")).toBeVisible({ timeout: 30_000 });
  const room = await pages(reader).evaluate((element) => ({ inside: element.scrollWidth, window: element.clientWidth }));
  expect(room.inside).toBeLessThanOrEqual(room.window);
  if (!isMobile) return;
  for (const name of ["Zoom in", "Zoom out", "Close", "Download: brief.pdf", /Fit to the window/]) {
    const box = (await reader.getByRole("button", { name }).boundingBox())!;
    expect(Math.min(box.width, box.height), String(name)).toBeGreaterThanOrEqual(44);
  }
});

test("Download saves the same file", async ({ page }) => {
  await openChat(page);
  const reader = await openPdf(page, "brief.pdf");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    reader.getByRole("button", { name: "Download: brief.pdf" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("brief.pdf");
  expect(readFileSync(await download.path()).equals(BRIEF)).toBe(true);
});

test("a scanned page is drawn, not left blank", async ({ page }) => {
  const traffic = await openChat(page);
  const reader = await openPdf(page, "receipt.pdf");
  await expect(pageBox(reader, 1).locator("canvas")).toBeVisible({ timeout: 30_000 });
  // Black on white: a solid box over about an eighth of the page, and a little
  // lettering. A blank page is 0 and a negative is most of the page.
  const dark = await ink(pageBox(reader, 1).locator("canvas"));
  expect(dark).toBeGreaterThan(0.08);
  expect(dark).toBeLessThan(0.3);
  expect(traffic.pdfjs).toContain("/pdfjs/jbig2.wasm");
});

test("Japanese text shows even when the PDF doesn't bring its own font", async ({ page }) => {
  await openChat(page);
  const reader = await openPdf(page, "japanese.pdf");
  await expect(pageBox(reader, 1).getByText("日本語")).toBeAttached({ timeout: 30_000 });
  expect(await ink(pageBox(reader, 1).locator("canvas"))).toBeGreaterThan(0.001);
});

test("a PDF opens in the oldest browsers Cave supports", async ({ page }) => {
  // Safari 16.4 and Chrome 111 lack these; pdf.js's modern build needs them.
  const older = "delete Map.prototype.getOrInsertComputed; delete WeakMap.prototype.getOrInsertComputed; delete Promise.try;";
  await page.addInitScript(older);
  await page.route("**/pdf.worker.min.mjs", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${older}\n${await response.text()}` });
  });
  await openChat(page);
  const reader = await openPdf(page, "brief.pdf");
  await expect(pageBox(reader, 1).getByText("FIRST PAGE")).toBeAttached({ timeout: 30_000 });
});

test("a PDF that can't be shown says why, and what to do", async ({ page }) => {
  const traffic = await openChat(page);
  const cases: Array<[string, RegExp]> = [
    ["locked.pdf", /needs a password\. Download it/],
    ["damaged.pdf", /is damaged/],
    ["gone.pdf", /no longer has a copy.*Attach it again/],
    ["on-a-phone.pdf", /Open this PDF on the computer that runs Cave/],
    ["before-this-release.pdf", /no longer has a copy.*Attach it again/],
  ];
  for (const [name, words] of cases) {
    const reader = await openPdf(page, name);
    await expect(reader.getByText(words)).toBeVisible({ timeout: 30_000 });
    await expect(reader.getByRole("button", { name: "Try again" })).toHaveCount(0);
    await reader.getByRole("button", { name: "Close" }).click();
    await expect(reader).toBeHidden();
  }

  const reader = await openPdf(page, "flaky.pdf");
  await expect(reader.getByRole("alert")).toContainText("Cave couldn’t load this PDF.");
  traffic.failFlaky = false;
  await reader.getByRole("button", { name: "Try again" }).click();
  // The button has gone; focus stays with the PDF, not back at the top.
  await expect(reader.locator(".pdf-viewer")).toBeFocused();
  await expect(pageBox(reader, 1).getByText("FIRST PAGE")).toBeAttached({ timeout: 30_000 });
});

test("a PDF that is slow to open offers another try", async ({ page }) => {
  const traffic = await openChat(page);
  traffic.stall = true;
  const reader = await openPdf(page, "brief.pdf");
  await expect(reader.getByText("Opening PDF…")).toBeVisible();
  await expect(reader.getByText("This PDF is taking a while to open.")).toBeVisible({ timeout: 20_000 });
  traffic.stall = false;
  await reader.getByRole("button", { name: "Try again" }).click();
  await expect(pageBox(reader, 1).getByText("FIRST PAGE")).toBeAttached({ timeout: 30_000 });
});
