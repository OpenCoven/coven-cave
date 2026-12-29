import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";

import { installCompletedFirstUse } from "./fixtures/first-use";

// Pictures, video and audio under a reply (#7307): loading, ready and failed
// look different, a video keeps its height, and nothing is cut off.
// Fully routed session, so service workers must not answer for the routes.
test.use({ serviceWorkers: "block" });

const ISO = "2026-12-29T10:00:00.000Z";
const SESSION = {
  id: "s-chat-media", title: "Episode", status: "idle", project_root: "/tmp/coven-cave", harness: "claude", familiarId: "nova",
  exit_code: null, archived_at: null, attention: { state: "none", since: null, reason: null }, created_at: ISO, updated_at: ISO,
};
const file = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const svg = (width: number, height: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#6b5fb5"/><circle cx="50%" cy="50%" r="20%" fill="#fff"/></svg>`;

type Stored = { name: string; type: string; body?: Buffer | string; status?: number; served?: string };
const WIDE: Stored = { name: "what-happens-when-you-run-an-agent.mp4", type: "video/webm", body: file("clip-wide.webm") };
const TALL: Stored = { name: "phone-recording.webm", type: "video/webm", body: file("clip-tall.webm") };
const NOTE: Stored = { name: "voice-note.mp3", type: "audio/mpeg", body: file("voice-note.mp3") };

/** Open a reply with these files. `hold` keeps the bytes back until released;
 *  `requests` lists the file names fetched, in order. */
async function openReply(page: Page, files: Stored[], options: { hold?: boolean; text?: string } = {}) {
  const stored = files.map((entry, index) => ({ ...entry, id: `00000000-0000-4000-8000-00000000000${index}.${entry.name.split(".").pop()}` }));
  const requests: string[] = [];
  let release = () => {};
  const held = options.hold ? new Promise<void>((resolve) => { release = resolve; }) : Promise.resolve();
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
  await page.route("**/api/chat/conversation/**", (route) => route.fulfill({ json: { ok: true, conversation: {
    activeLeafId: "a1",
    turns: [
      { id: "u1", role: "user", text: "Show me the episode", createdAt: ISO },
      { id: "a1", parentId: "u1", role: "assistant", text: options.text ?? "Here is the episode.", createdAt: ISO,
        attachments: stored.map(({ id, name, type, body }) => ({ name, type, mimeType: type, storedId: id, size: body?.length ?? 1200 })) },
    ],
  } } }));
  await page.route("**/api/chat/attachment?**", async (route) => {
    const entry = stored.find(({ id }) => route.request().url().includes(id))!;
    requests.push(entry.name);
    await held;
    // Read at answer time, so a test can mend a file before Retry.
    const source = files[stored.indexOf(entry)];
    await route.fulfill(source.status ? { status: source.status, json: { ok: false } }
      : { contentType: source.served ?? source.type, body: source.body });
  });
  await installCompletedFirstUse(page, { project: { id: "cave", name: "Cave", root: SESSION.project_root }, familiarIds: ["nova"], actingFamiliarId: "nova", harness: SESSION.harness });
  await page.goto(`/?mode=chat#chat-${SESSION.id}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText("Show me the episode", { exact: true }).first()).toBeVisible({ timeout: 60_000 });
  return { release, requests };
}

const card = (page: Page, name: string) => page.locator("figure").filter({ hasText: name });
const box = async (locator: Locator) => (await locator.boundingBox())!;

test("a video holds its place from loading to playing", async ({ page }) => {
  const { release } = await openReply(page, [WIDE], { hold: true });
  const video = card(page, WIDE.name);
  await expect(video.getByText("Loading video…")).toBeVisible();
  const loading = await box(video);

  release();
  const play = video.getByRole("button", { name: `Play ${WIDE.name}, 0:06` });
  await expect(play).toBeVisible();
  await expect(video.locator("figcaption")).toContainText("Video · 67 KB");
  await expect(video.getByText("Loading video…")).toHaveCount(0);
  const ready = await box(video);
  expect(ready.height).toBeCloseTo(loading.height, 0);
  expect(ready.width).toBeCloseTo(loading.width, 0);

  // The picture fills its card: no strip on one side.
  const frame = await box(video.locator("video"));
  expect(frame.x - ready.x).toBeLessThanOrEqual(1.5);
  expect(ready.x + ready.width - (frame.x + frame.width)).toBeLessThanOrEqual(1.5);

  // It rests on a frame past the blank opening, then plays from the start.
  await expect.poll(() => video.locator("video").evaluate((el: HTMLVideoElement) => el.currentTime)).toBeCloseTo(1.5, 1);
  await play.click();
  await expect(play).toHaveCount(0);
  const playing = video.locator("video");
  await expect(playing).toHaveAttribute("controls", "");
  await expect(playing).toBeFocused();
  await expect.poll(() => playing.evaluate((el: HTMLVideoElement) => el.currentTime > 0 && el.currentTime < 1.4)).toBe(true);
  expect((await box(video)).height).toBeCloseTo(loading.height, 0);
});

test("a tall video is whole and centred in the same frame", async ({ page }) => {
  await openReply(page, [TALL]);
  const video = card(page, TALL.name);
  await expect(video.getByRole("button", { name: `Play ${TALL.name}` })).toBeVisible();
  await expect(video.locator("video")).toHaveCSS("object-fit", "contain");
  const stage = await box(video.locator("video"));
  expect(stage.width / stage.height).toBeCloseTo(16 / 9, 1);
});

test("starting one clip pauses the other", async ({ page }) => {
  await openReply(page, [WIDE, NOTE]);
  await card(page, WIDE.name).scrollIntoViewIfNeeded();
  await card(page, WIDE.name).getByRole("button", { name: `Play ${WIDE.name}` }).click();
  const video = card(page, WIDE.name).locator("video");
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.paused)).toBe(false);
  const audio = card(page, NOTE.name).locator("audio");
  await audio.scrollIntoViewIfNeeded();
  await audio.evaluate((el: HTMLAudioElement) => el.play());
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.paused)).toBe(true);
});

test("a video that can't load says so, and Retry brings it back", async ({ page }) => {
  const flaky: Stored = { ...WIDE, status: 500 };
  await openReply(page, [flaky]);
  const video = card(page, WIDE.name);
  await expect(video.getByText("Couldn’t load this video")).toBeVisible();
  flaky.status = undefined;
  await video.getByRole("button", { name: `Retry ${WIDE.name}` }).click();
  await expect(video.getByRole("button", { name: `Play ${WIDE.name}` })).toBeVisible();
});

test("a deleted file says it is gone and offers no Retry", async ({ page }) => {
  await openReply(page, [{ ...WIDE, status: 404 }, { name: "poster.png", type: "image/png", status: 404 }]);
  await card(page, WIDE.name).scrollIntoViewIfNeeded();
  await expect(card(page, WIDE.name).getByText("The file is no longer in Cave.")).toBeVisible();
  await expect(page.getByText("Couldn’t load this picture")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Retry (what|poster)/ })).toHaveCount(0);
});

test("a video Cave can't play can still be saved", async ({ page }) => {
  await openReply(page, [{ ...WIDE, body: "not a video" }]);
  const video = card(page, WIDE.name);
  await expect(video.getByText("Couldn’t play this video")).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    video.getByRole("button", { name: `Download ${WIDE.name}` }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(WIDE.name);
});

test("video, audio and pictures can be saved under their own names", async ({ page }) => {
  const poster: Stored = { name: "poster.svg", type: "image/svg+xml", body: svg(900, 500) };
  await openReply(page, [WIDE, NOTE, poster]);
  for (const name of [WIDE.name, NOTE.name]) {
    // A clip loads, and can be saved, once you reach it.
    await card(page, name).scrollIntoViewIfNeeded();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      card(page, name).getByRole("button", { name: `Download ${name}` }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(name);
  }
  await page.getByTitle(`View ${poster.name}`).click();
  const viewer = page.getByRole("dialog", { name: `Preview ${poster.name}` });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    viewer.getByRole("button", { name: `Download ${poster.name}` }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(poster.name);
  await expect(viewer.getByText(`Downloaded ${poster.name}.`)).toBeAttached();
});

test("one picture keeps its own shape, and says when it is loading", async ({ page }) => {
  const poster: Stored = { name: "panorama.svg", type: "image/svg+xml", body: svg(1200, 300) };
  const { release } = await openReply(page, [poster], { hold: true });
  await expect(page.getByText("Loading picture…")).toBeVisible();
  release();
  const image = page.getByRole("img", { name: poster.name });
  await expect(image).toBeVisible();
  const picture = await box(image);
  expect(picture.width / picture.height).toBeCloseTo(4, 1);
  const frame = await box(page.getByTitle(`View ${poster.name}`));
  expect(frame.width - picture.width).toBeLessThanOrEqual(3);
});

test("a clip further up is fetched only when you reach it", async ({ page }) => {
  // The chat opens at its end, so files above a long set stay out of view.
  const clips = [1, 2, 3, 4, 5, 6].map((index) => ({ ...WIDE, name: `clip-${index}.webm` }));
  const { requests } = await openReply(page, clips);
  await expect(card(page, "clip-6.webm").getByRole("button", { name: /^Play clip-6/ })).toBeVisible();
  expect(requests).not.toContain("clip-3.webm");
  await card(page, "clip-3.webm").scrollIntoViewIfNeeded();
  await expect(card(page, "clip-3.webm").getByRole("button", { name: /^Play clip-3/ })).toBeVisible();
  expect(requests).toContain("clip-3.webm");
});

test("media sits right under the reply it belongs to", async ({ page }) => {
  await openReply(page, [WIDE]);
  const words = await box(page.getByText("Here is the episode.", { exact: true }));
  const video = await box(card(page, WIDE.name));
  expect(video.y - (words.y + words.height)).toBeLessThanOrEqual(32);
  const author = page.getByRole("button", { name: "Check who wrote this" });
  if (await author.count()) expect((await box(author)).y).toBeGreaterThan(video.y + video.height);
});
