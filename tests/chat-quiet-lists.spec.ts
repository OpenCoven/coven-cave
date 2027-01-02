import { expect, test, type Locator } from "@playwright/test";
import { askQuietly, openQuietChat, writeReply } from "./fixtures/chat-quiet";

test.use({ serviceWorkers: "block" });

/** What a reader sees of a list: its marker, its indent and how tall it is. */
async function look(list: Locator) {
  return list.evaluate((element) => {
    const style = getComputedStyle(element);
    const item = element.querySelector("li")!;
    return {
      marker: getComputedStyle(item).listStyleType,
      indent: style.paddingLeft,
      height: Math.round(element.getBoundingClientRect().height),
    };
  });
}

test("a list looks the same while it is written and when the reply is done (#7312)", async ({ page }) => {
  const main = await openQuietChat(page);
  await askQuietly(page, main);
  await writeReply(page, {
    kind: "assistant_chunk",
    text: "Here is the plan.\n\n1. Open the file.\n2. Read the header.\n3. Close the file.\n\nAlso:\n\n- Empty lines are skipped.\n- Short rows are reported.\n\nThat is all.",
  });
  const reply = main.locator(".cave-linear-turn--assistant").last();
  const steps = reply.locator("ol").first();
  const notes = reply.locator("ul").first();
  await expect(steps.locator("li")).toHaveCount(3);
  await expect(notes.locator("li")).toHaveCount(2);

  const liveSteps = await look(steps);
  const liveNotes = await look(notes);
  expect(liveSteps).toMatchObject({ marker: "decimal" });
  expect(liveNotes).toMatchObject({ marker: "disc" });
  expect(Number.parseFloat(liveSteps.indent)).toBeGreaterThan(10);

  await writeReply(page, { kind: "done", sessionId: "quiet-chat" });
  await expect(main.getByRole("button", { name: /^(Cancel|Stop) response$/ })).toHaveCount(0);
  await expect(reply.locator(".cave-md > ol")).toHaveCount(1);
  await expect.poll(() => look(steps)).toEqual(liveSteps);
  expect(await look(notes)).toEqual(liveNotes);
});

test("steps with a blank line between them count up while they are written (#7312)", async ({ page }) => {
  const main = await openQuietChat(page);
  await askQuietly(page, main);
  await writeReply(page, { kind: "assistant_chunk", text: "Here is the plan.\n\n1. Open the file.\n\n2. Read the header.\n\n3. Close the" });
  const reply = main.locator(".cave-linear-turn--assistant").last();
  // One list, so the browser numbers it 1, 2, 3 and not 1, 1, 1.
  await expect(reply.locator("ol")).toHaveCount(1);
  await expect(reply.locator("ol > li")).toHaveText(["Open the file.", "Read the header.", "Close the"]);
  await writeReply(page, { kind: "assistant_chunk", text: " file.\n\nThat is all." });
  await expect(reply.getByText("That is all.")).toBeVisible();
  const live = await look(reply.locator("ol"));

  await writeReply(page, { kind: "done", sessionId: "quiet-chat" });
  await expect(main.getByRole("button", { name: /^(Cancel|Stop) response$/ })).toHaveCount(0);
  await expect(reply.locator(".cave-md > ol > li")).toHaveCount(3);
  await expect.poll(() => look(reply.locator("ol"))).toEqual(live);
});
