import { expect, test, type Locator, type Page } from "@playwright/test";
import { contextButton, contextMenu, contextRow, openContextMenu } from "../fixtures/composer-context";
import { installCompletedFirstUse } from "../fixtures/first-use";

// Phone chat layout contracts from the interface review (#5527). Each one was
// observed broken on origin/main 426f3d812 at 390×844:
//   - an opened thread scrolled onto 324px of reserved blank space;
//   - a wide code line, table or URL widened the reply past its column;
//   - the Tools tab sat on top of the Auto chip;
//   - the chat-list and right-panel toggles were under the 44px touch target.
// Lives under tests/mobile/ so the pixel-5 and iphone-13 projects run it.
// Daemon-less: onboarding dismissed, APIs mocked.

const ISO = "2026-09-23T07:00:00.000Z";
const SESSION_ID = "s-phone-layout";

const WIDE_REPLY = `Here is the plan.

\`\`\`ts
const reallyLongIdentifierThatShouldScrollHorizontallyInsideTheCodeBlockAndNotBreakThePageLayout = await reconcileServeRoutes();
\`\`\`

| Column A | Column B | Column C | Column D |
| --- | --- | --- | --- |
| a long cell value here | another long cell value | third | fourth value that is long |

See https://github.com/OpenCoven/coven-cave/pull/5465/files#diff-${"a".repeat(96)}

The last line of the reply is what the phone must show first.`;

function turns() {
  const out: Array<Record<string, unknown>> = [];
  let parentId: string | null = null;
  for (let index = 0; index < 4; index += 1) {
    const userId = `u-${index}`;
    const assistantId = `a-${index}`;
    out.push({ id: userId, parentId, role: "user", text: `Question ${index + 1}`, createdAt: ISO });
    out.push({
      id: assistantId,
      parentId: userId,
      role: "assistant",
      text: index === 3 ? WIDE_REPLY : `Answer ${index + 1}. ${"Context sentence. ".repeat(12)}`,
      createdAt: ISO,
    });
    parentId = assistantId;
  }
  return out;
}

async function openThread(page: Page) {
  const origin = new URL(test.info().project.use.baseURL ?? "http://127.0.0.1").hostname;
  await page.context().addCookies([{ name: "cave_onboarding_dismissed", value: "1", domain: origin, path: "/" }]);
  await page.addInitScript(() => {
    localStorage.setItem("cave:active-familiar", "nova");
    // This list fixture explicitly browses all projects using the shared scope.
    localStorage.setItem("cave:workspace:project-scope:v1", "null");
    localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    localStorage.setItem("cave:onboarding:dismissed", "1");
    // Keep this layout contract independent of the first-use Explore default.
    localStorage.setItem("cave:chat-composer-controls:v1", JSON.stringify({ permissionMode: "full" }));
    localStorage.setItem("cave:first-use:suppressed", "1");
  });
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        familiars: [
          { id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" },
        ],
      },
    }),
  );
  await page.route("**/api/sessions/list**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        sessions: [
          {
            id: SESSION_ID,
            title: "Phone layout",
            status: "idle",
            project_root: "/tmp/coven-cave",
            harness: "claude",
            familiarId: "nova",
            model: "test",
            runtime: "local:/tmp/coven-cave",
            exit_code: null,
            archived_at: null,
            created_at: ISO,
            updated_at: ISO,
          },
        ],
      },
    }),
  );
  await page.route("**/api/chat/conversation/**", (route) =>
    route.fulfill({ json: { ok: true, conversation: { activeLeafId: "a-3", turns: turns() } } }),
  );
  await installCompletedFirstUse(page, {
    project: { id: "p-phone-layout", name: "Phone layout", root: "/tmp/coven-cave" },
    familiarIds: ["nova"],
    actingFamiliarId: "nova",
    permissionMode: "full",
    harness: "claude",
  });
  await page.goto("/");
  await page.waitForSelector(".shell-frame", { timeout: 30_000 });
  // Same entry as tests/mobile/code-rail-sheet.spec.ts: re-dispatch inside the
  // poll, because on a cold phone load the listener can attach after the frame.
  await page.waitForFunction(
    () => {
      window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "chat" } }));
      return document.querySelector(".chat-surface") !== null;
    },
    undefined,
    { timeout: 25_000 },
  );
  // On phone the chat list is the landing view; open the thread as a user does.
  // The row can render, then re-render when the sessions list settles, so a
  // single early tap could land on a node React is replacing (#5585, the
  // ~1-2% flake). Wait for the row, then retry tap-and-verify as one step.
  const row = page.locator(".chat-surface").getByRole("button", { name: /Phone layout/ }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  const lastLine = page.getByText("The last line of the reply is what the phone must show first.");
  await expect(async () => {
    if (!(await lastLine.count())) await row.click({ timeout: 5_000 });
    await expect(lastLine).toBeAttached({ timeout: 5_000 });
  }).toPass({ timeout: 30_000 });
}

async function box(locator: Locator) {
  const rect = await locator.boundingBox();
  expect(rect, "element has a layout box").not.toBeNull();
  return rect!;
}

test.beforeEach(({ isMobile }) => {
  test.skip(!isMobile, "phone layout contract");
});

test("a short chat pane can scroll past the filters to open its first thread", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 390 });
  await openThread(page);
});

test("an opened thread lands on its last turn, not on reserved blank space", async ({ page }) => {
  await openThread(page);
  const transcript = page.locator(".cave-chat-linear .cave-chat-transcript");
  const lastTurn = transcript.locator(".cave-linear-turn").last();
  // The chrome budget (#5527 finding 5) can leave a short transcript, so the
  // contract is about what fills its bottom edge: the last turn, not a
  // composer-sized gap the dock never occupies.
  await expect(async () => {
    const view = await box(transcript);
    const turn = await box(lastTurn);
    expect(turn.y + turn.height, "last turn reaches into view").toBeGreaterThan(view.y);
    const blankBelow = view.y + view.height - (turn.y + turn.height);
    expect(blankBelow, "blank space under the last turn").toBeLessThanOrEqual(64);
  }).toPass({ timeout: 10_000 });
});

test("wide code, tables and URLs scroll inside the reply instead of widening it", async ({ page }) => {
  await openThread(page);
  const reply = page.locator(".cave-bubble-assistant").last();
  const prose = reply.locator(".streaming-turn-prose .cave-md").first();
  await expect(prose).toBeVisible();
  const column = await box(reply);
  const md = await box(prose);
  expect(md.x + md.width).toBeLessThanOrEqual(column.x + column.width + 1);

  const code = reply.locator("pre").first();
  // Measure after layout settles: a web font swap can re-lay out the block.
  await expect
    .poll(() => code.evaluate((element) => element.scrollWidth > element.clientWidth), {
      message: "the long code line scrolls inside its own block",
    })
    .toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("at rest the action strip folds into Tools; with the keyboard up it clears the Tools tab", async ({ page }) => {
  await openThread(page);
  const chat = page.locator(".cave-chat-linear");
  const strip = chat.locator(".cave-mobile-action-strip");
  const tools = chat.locator(".cave-composer-tools-tab").first();
  // #5529: at rest the strip is folded; its actions are listed first in Tools.
  await expect(strip).toBeHidden();
  await tools.click();
  const menu = page.getByRole("menu", { name: "Tools" });
  await expect(menu.getByRole("menuitemcheckbox", { name: "Select Auto mode" })).toBeVisible();
  for (const name of ["Retry last message", "Summarize session", "Start voice call"]) {
    await expect(menu.getByRole("menuitem", { name })).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  // ChatView sets data-keyboard-open from the visual viewport, which a desktop
  // browser can't shrink; set the same attribute to check the layout it gates.
  await chat.evaluate((section) => section.setAttribute("data-keyboard-open", "true"));
  const auto = strip.locator(".cave-mobile-action-chip--auto");
  await expect(auto).toBeVisible();
  const a = await box(tools);
  const b = await box(auto);
  const overlaps = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  expect(overlaps, `Tools ${JSON.stringify(a)} vs Auto ${JSON.stringify(b)}`).toBe(false);
});

test("the phone chat-list toggle meets the 44px touch target", async ({ page }) => {
  await openThread(page);
  const toggle = page.getByRole("button", { name: "Show chat list" });
  await expect(toggle).toBeVisible();
  const rect = await box(toggle);
  expect(rect.width).toBeGreaterThanOrEqual(44);
  expect(rect.height).toBeGreaterThanOrEqual(44);
});

// Measured at rest (#5529 folds + #5546 composer): 57.7% on iPhone 13
// (664px), 61.4% on Pixel 5 (727px), 66.7% at 390×844, up from about 14–16%.
const TRANSCRIPT_FLOOR = 0.5;

test("an open thread folds the phone chrome so the transcript gets the height", async ({ page }, testInfo) => {
  // A running daemon, so no status banner takes height the chrome doesn't own.
  await page.route("**/api/daemon/connection**", (route) =>
    route.fulfill({ json: { running: true, availability: "online", target: { mode: "local" } } }),
  );
  await openThread(page);
  const chat = page.locator(".chat-surface");
  // The header row and the action strip are folded; the familiar picker lives
  // only in the top bar (#5565) and the Group button in the chat-list sheet.
  await expect(chat.locator(".chat-familiar-context")).toHaveCount(0);
  await expect(chat.locator(".chat-scope-tabs")).toBeHidden();
  await expect(chat.locator(".cave-mobile-action-strip")).toBeHidden();
  await expect(page.getByRole("button", { name: "Show chat list" })).toBeVisible();

  const transcript = await box(page.locator(".cave-chat-linear .cave-chat-transcript"));
  const viewportHeight = page.viewportSize()!.height;
  const share = transcript.height / viewportHeight;
  testInfo.annotations.push({ type: "transcript", description: `${Math.round(transcript.height)}px of ${viewportHeight}px (${(share * 100).toFixed(1)}%)` });
  expect(share, "transcript share of the viewport").toBeGreaterThanOrEqual(TRANSCRIPT_FLOOR);
});

test("the chat-list sheet has no section tabs and carries the Group button on a phone (#6731)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/daemon/connection**", (route) =>
    route.fulfill({ json: { running: true, availability: "online", target: { mode: "local" } } }),
  );
  await openThread(page);
  await page.getByRole("button", { name: "Show chat list" }).click();
  const sheet = page.getByRole("dialog", { name: "Chat threads" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("tablist")).toHaveCount(0);
  const group = sheet.getByRole("button", { name: /^Group chat/ });
  await expect(group).toBeVisible();
  await expect(group).toHaveAttribute("aria-pressed", "false");
  const box = await group.boundingBox();
  expect(box!.x + box!.width, "the button stays inside the sheet").toBeLessThanOrEqual(390);

  // It closes the sheet and opens Group; the header row's copy leaves it.
  await group.click();
  await expect(sheet).toHaveCount(0);
  const header = page.locator(".chat-surface .chat-scope-tabs").getByRole("button", { name: /^Group chat/ });
  await expect(header).toHaveAttribute("aria-pressed", "true");
  await header.click();
  await expect(header).toHaveAttribute("aria-pressed", "false");
});

test("at 390×844 the transcript gets at least half the screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/daemon/connection**", (route) =>
    route.fulfill({ json: { running: true, availability: "online", target: { mode: "local" } } }),
  );
  await openThread(page);
  const transcript = await box(page.locator(".cave-chat-linear .cave-chat-transcript"));
  expect(transcript.height / 844, `transcript ${Math.round(transcript.height)}px of 844px`).toBeGreaterThanOrEqual(0.5);
});

test("at rest the composer is its input and Tools; focus or text brings the controls back", async ({ page }) => {
  await page.route("**/api/daemon/connection**", (route) =>
    route.fulfill({ json: { running: true, availability: "online", target: { mode: "local" } } }),
  );
  await openThread(page);
  const chat = page.locator(".cave-chat-linear");
  const input = chat.locator(".cave-composer-input");
  const controls = chat.locator(".cave-composer-controls");
  const chips = chat.locator(".cave-composer-footer-band");
  const send = chat.getByRole("button", { name: "Send message" });

  // #5546: a touch device doesn't focus the composer on open, so it rests.
  await expect(input).not.toBeFocused();
  await expect(input).toBeVisible();
  await expect(chat.locator(".cave-composer-tools-tab").first()).toBeVisible();
  await expect(controls).toBeHidden();
  await expect(chips).toBeHidden();

  await input.focus();
  await expect(controls).toBeVisible();
  await expect(chips).toBeVisible();

  // Focus moving on from the input into the composer (with an empty draft the
  // controls row is disabled, so to a context chip) keeps it expanded: nothing
  // vanishes under the control being used. Moved directly rather than with
  // Tab, which WebKit, like Safari, doesn't send to buttons by default.
  await chips.getByRole("button").first().focus();
  await expect(input).not.toBeFocused();
  await expect
    .poll(() => chips.evaluate((band) => band.contains(document.activeElement)))
    .toBe(true);
  await expect(controls).toBeVisible();
  await expect(chips).toBeVisible();

  // With text the controls stay, even once focus moves on.
  await input.fill("Draft a reply");
  await chat.locator(".cave-chat-transcript").click({ position: { x: 8, y: 8 } });
  await expect(input).not.toBeFocused();
  await expect(send).toBeVisible();

  // Cleared and unfocused, it rests again.
  await input.fill("");
  await chat.locator(".cave-chat-transcript").click({ position: { x: 8, y: 8 } });
  await expect(controls).toBeHidden();
});

test("a tap above the focused composer lands on the control it started on", async ({ page }) => {
  await page.route("**/api/daemon/connection**", (route) =>
    route.fulfill({ json: { running: true, availability: "online", target: { mode: "local" } } }),
  );
  await openThread(page);
  const chat = page.locator(".cave-chat-linear");
  const input = chat.locator(".cave-composer-input");
  const actions = chat.getByRole("button", { name: "More response actions" }).last();
  await expect(actions).toBeVisible();

  // #5840: focus expands the phone composer (#5546) and the bottom-pinned
  // transcript rises with it. Pressing a transcript control blurs the input;
  // collapsing right then moved the control out from under the press, so the
  // release landed on its container and the tap did nothing.
  await input.focus();
  await expect(chat.locator(".cave-composer-footer-band")).toBeVisible();
  await actions.click();
  await expect(page.getByRole("menuitem", { name: "Open reader" })).toBeVisible();

  // The composer still rests once the press is over.
  await page.keyboard.press("Escape");
  await expect(chat).toHaveAttribute("data-composer-rest", "true");
});

test("while typing, the composer is two lines and the transcript keeps half the screen", async ({ page }) => {
  await page.route("**/api/daemon/connection**", (route) =>
    route.fulfill({ json: { running: true, availability: "online", target: { mode: "local" } } }),
  );
  await openThread(page);
  // Engage the composer the way a tap does (WebKit's Tab never reaches it).
  await page.locator(".cave-chat-linear textarea").focus();
  await expect(page.locator(".cave-chat-linear")).not.toHaveAttribute("data-composer-rest", "true");

  // #5548: engaged, the four-row composer (206px) is two lines (129px):
  // 40.4% -> 52.0% on iPhone 13 and 45.6% -> 56.2% on Pixel 5.
  const transcript = await box(page.locator(".cave-chat-linear .cave-chat-transcript"));
  const viewportHeight = page.viewportSize()!.height;
  expect(transcript.height / viewportHeight, `engaged transcript ${Math.round(transcript.height)}px of ${viewportHeight}px`)
    .toBeGreaterThanOrEqual(0.5);

  const composer = page.locator(".cave-chat-linear .cave-composer-panel");
  const input = await box(composer.locator(".cave-composer-input-wrap"));
  const mic = await box(composer.getByRole("button", { name: "Voice call" }));
  const send = await box(composer.getByRole("button", { name: "Send message" }));
  const chips = await box(composer.locator(".cave-composer-footer-band"));
  const enhance = await box(composer.locator(".composer-enhance-control"));
  const middle = (rect: { y: number; height: number }) => rect.y + rect.height / 2;
  for (const [name, rect] of [["mic", mic], ["send", send]] as const) {
    expect(Math.abs(middle(rect) - middle(input)), `${name} sits on the message line`).toBeLessThanOrEqual(8);
    expect(rect.width, `${name} width`).toBeGreaterThanOrEqual(44);
    expect(rect.height, `${name} height`).toBeGreaterThanOrEqual(44);
  }
  expect(chips.y, "chips sit below the message line").toBeGreaterThanOrEqual(input.y + input.height - 1);
  expect(Math.abs(middle(enhance) - middle(chips)), "enhance shares the chips line").toBeLessThanOrEqual(8);
  // #5555: the enhance rectangle is its touch target, so both segments meet it.
  for (const name of ["Enhance prompt", "Enhance options"]) {
    const segment = await box(composer.getByRole("button", { name }));
    expect(segment.width, `${name} width`).toBeGreaterThanOrEqual(44);
    expect(segment.height, `${name} height`).toBeGreaterThanOrEqual(44);
  }
  expect(input.width, "the message field keeps a usable width").toBeGreaterThanOrEqual(200);

  // The button keeps room for its names instead of truncating to "Cho…".
  const labels = await composer.locator(".cave-composer-footer-band .cave-context-button").evaluateAll((buttons) =>
    buttons.flatMap((chip) =>
      [...chip.querySelectorAll("span")]
        .filter((span) => span.textContent?.trim() && !span.querySelector("span"))
        .map((span) => ({ text: span.textContent!.trim(), clipped: span.scrollWidth > span.clientWidth + 1 })),
    ),
  );
  expect(labels.length, "the button's names were measured").toBeGreaterThanOrEqual(2);
  expect(labels.filter((label) => label.clipped).map((label) => label.text), "no name is truncated").toEqual([]);
});

test("the Latest pill stays clear of the composer however tall the draft grows", async ({ page }) => {
  // The pill is sticky inside the transcript scroller and the composer dock
  // is its sibling, so a growing draft shrinks the transcript instead of
  // covering the pill. Pin that, so a future overlaying composer can't hide it.
  await page.route("**/api/daemon/connection**", (route) =>
    route.fulfill({ json: { running: true, availability: "online", target: { mode: "local" } } }),
  );
  await openThread(page);
  const textarea = page.locator(".cave-chat-linear textarea");
  const transcript = page.locator(".cave-chat-linear .cave-chat-transcript");
  // A staged draft keeps the composer docked while reading older output.
  await textarea.fill("one line draft");
  await transcript.evaluate((el) => {
    el.dispatchEvent(new WheelEvent("wheel", { deltaY: -300, bubbles: true }));
    el.scrollTop = 0;
    el.dispatchEvent(new Event("scroll"));
  });
  const pill = page.locator(".cave-new-response-content");
  const dock = page.locator(".cave-chat-linear .cave-composer-dock");
  await expect(pill).toBeVisible();
  // #6927 item 14: the pill centres over the composer instead of hugging the
  // right edge, where tool blocks keep their Show/Hide controls.
  const pillCentre = await box(pill).then((rect) => rect.x + rect.width / 2);
  const dockCentre = await box(dock).then((rect) => rect.x + rect.width / 2);
  expect(Math.abs(pillCentre - dockCentre), "pill centres over the composer").toBeLessThanOrEqual(2);
  for (const draft of ["one line draft", "line\n".repeat(8)]) {
    await textarea.fill(draft);
    await expect(async () => {
      const pillBox = await box(pill);
      const dockBox = await box(dock);
      expect(pillBox.y + pillBox.height, `pill clears the dock (${draft.length}-char draft)`).toBeLessThanOrEqual(dockBox.y);
    }).toPass({ timeout: 5_000 });
  }
});

for (const draft of ["", "Keep this draft"]) {
  test(`tapping the project and model button, then a row, opens its choices with ${draft ? "a draft" : "an empty message box"}`, async ({ page }) => {
    await openThread(page);
    const main = page.getByTestId("chat-main");
    const input = main.getByRole("textbox", { name: "Message", exact: true });
    await input.tap();
    if (draft) await input.fill(draft);
    await contextButton(main).tap();
    await contextRow(page, "Harness").tap();
    const menu = page.getByRole("menu", { name: "Harness", exact: true });
    await expect(menu).toBeInViewport({ ratio: 1 });
    // Long enough for the message box to have come to rest, had it wrongly begun to.
    await page.waitForTimeout(300);
    await expect(contextButton(main)).toBeVisible();
    const button = (await contextButton(main).boundingBox())!;
    const box = (await menu.boundingBox())!;
    expect(Math.min(Math.abs(button.y - box.y - box.height), Math.abs(box.y - button.y - button.height)), "the menu hangs from its button").toBeLessThan(24);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(contextButton(main)).toBeFocused();
    await expect(input).toHaveValue(draft);
  });
}

test("the phone project and model menu returns focus without losing the draft", async ({ page }) => {
  await page.route("**/api/chat/model-state**", (route) => route.fulfill({ json: {
    ok: true,
    state: {
      familiarId: "nova", runtime: null, harness: "claude", effectiveModel: "test",
      source: "familiar-default", applicationState: "saved", reason: "e2e",
    },
    controls: [{
      family: "reasoning", label: "Reasoning guidance", delivery: "prompt-only",
      values: [{ value: "low", label: "Low" }, { value: "high", label: "High" }],
      validation: {},
    }],
  } }));
  await openThread(page);
  const main = page.getByTestId("chat-main");
  const draft = main.getByRole("textbox", { name: "Message", exact: true });
  await draft.fill("Keep this draft while tuning options");
  await openContextMenu(page, main);
  await expect(contextMenu(page)).toBeInViewport({ ratio: 1 });
  for (const row of await contextMenu(page).getByRole("menuitem").all()) {
    expect(Math.round((await row.boundingBox())!.height), "each row is easy to tap").toBeGreaterThanOrEqual(44);
  }
  await contextRow(page, "Thinking").click();
  // Thinking opens as a slider in its own panel, on the same button.
  const panel = page.getByRole("dialog", { name: "Thinking", exact: true });
  await expect(panel).toBeInViewport({ ratio: 1 });
  await expect(panel.getByRole("slider", { name: "Thinking", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(contextButton(main)).toBeFocused();
  await expect(contextButton(main)).toBeInViewport();
  await expect(draft).toHaveValue("Keep this draft while tuning options");
});
