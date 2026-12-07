import { expect, test } from "@playwright/test";
import { installCompletedFirstUse } from "./fixtures/first-use";
import { holdMilestoneToast } from "./fixtures/inbox-toast";

test.beforeEach(async ({ page }) => {
  // This suite starts after installation. The server and client both restore this preference.
  await page.context().addCookies([{ name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript(() => localStorage.setItem("cave:onboarding:dismissed", "1"));
});

test("project panes send through their own familiar and retain the focused conversation's terminal", async ({
  page,
}) => {
  const project = { id: "alpha", name: "Alpha", root: "/tmp/cave-pane-alpha", access: "write" };
  const crew = ["Sage", "Nova"].map((name) => ({
    id: name.toLowerCase(),
    display_name: name,
    role: "Project assistant",
    status: "active",
    harness: "codex",
  }));
  const session = {
    id: "session-nova",
    familiarId: "nova",
    project_root: project.root,
    title: "Existing proposal",
    harness: "codex",
    status: "completed",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    hasLocalConversation: true,
  };
  const homeProject = { ...project, id: "sage-home", name: "Sage workspace", root: "/tmp/cave-pane-sage", workspaceFamiliarIds: ["sage", "nova"] };
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [project, homeProject] } }));
  await page.route("**/api/familiars", (route) => route.fulfill({ json: { ok: true, familiars: crew } }));
  await page.route("**/api/familiars?**", (route) => route.fulfill({ json: { ok: true, familiars: crew } }));
  await page.route("**/api/sessions/list**", (route) =>
    route.fulfill({ json: { ok: true, sessions: [session] } }),
  );
  await page.route("**/api/chat/conversation/**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        conversation: {
          familiarId: "nova",
          activeLeafId: "a",
          turns: [
            {
              id: "a",
              parentId: null,
              role: "assistant",
              text: "Existing proposal notes.",
              createdAt: session.created_at,
            },
          ],
        },
      },
    }),
  );
  const sends: Record<string, unknown>[] = [];
  await page.route("**/api/chat/send", (route) => {
    const request = route.request().postDataJSON();
    sends.push(request);
    const reply = { kind: "done", sessionId: request.sessionId ?? "session-sage" };
    return route.fulfill({ contentType: "text/event-stream", body: `data: ${JSON.stringify(reply)}\n\n` });
  });
  const connections: URL[] = [];
  await page.routeWebSocket(/\/api\/pty-ws/, (socket) => {
    connections.push(new URL(socket.url()));
    socket.send(Buffer.concat([Buffer.from([1]), Buffer.from("fixture shell ready\r\n")]));
  });
  await installCompletedFirstUse(page, {
    project,
    familiarIds: ["sage", "nova"],
    actingFamiliarId: "sage",
    permissionMode: "full",
    seedWorkspaceScope: true,
  });
  await page.goto("/?mode=chat");
  const tabs = page.locator(".chat-scope-tabs:visible");
  const divider = (header: typeof tabs) => header.evaluate(el => el.getBoundingClientRect().bottom);
  const chatsHeading = page.locator(".chat-inner-rail .cnav__header");
  await expect(chatsHeading).toBeVisible();
  expect(await divider(chatsHeading)).toBe(await divider(tabs));
  await page.getByRole("tab", { name: "CMUX", exact: true }).click();
  const workspace = page.getByRole("region", { name: "CMUX", exact: true });
  const collapseRail = workspace.getByRole("button", { name: "Collapse project rail" });
  await expect(collapseRail).toBeVisible();
  expect(await divider(collapseRail)).toBe(await divider(tabs));
  await collapseRail.click();
  const spine = workspace.getByRole("button", { name: "Open project rail" });
  await expect(spine).toBeFocused();
  const bounds = (await workspace.boundingBox())!;
  const closedBounds = (await spine.boundingBox())!;
  expect(closedBounds.y).toBe(bounds.y);
  expect(closedBounds.height).toBe(bounds.height);
  await spine.press("Enter");
  await expect(collapseRail).toBeFocused();
  await page.getByRole("button", { name: "Open project", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Open project", exact: true });
  const search = picker.getByRole("combobox");
  await expect(search).toBeFocused();
  await search.fill("no-matching-project");
  await expect(picker.getByRole("status")).toHaveText("No projects match your search.");
  await search.fill("Alpha");
  await expect(picker.getByRole("option", { name: /Alpha/ })).toBeVisible();
  await search.press("Enter");
  await expect(picker).toBeHidden();
  const add = page.getByRole("button", { name: "Add chat pane" });
  await add.click();
  await page.getByRole("menuitemradio", { name: "Sage", exact: true }).click();
  const sage = page.getByRole("region", { name: "Pane 1, Sage", exact: true });
  await expect(sage.locator(".cave-chat-transcript")).toHaveCSS("background-image", /repeating-radial-gradient/);
  await sage.locator("textarea.cave-composer-input").fill("Draft a proposal");
  await add.click();
  await page.getByRole("menuitemradio", { name: /Existing proposal/ }).click();
  const nova = page.getByRole("region", { name: "Pane 2, Nova", exact: true });
  await expect(nova.getByText("Existing proposal notes.", { exact: true })).toBeVisible();
  await expect(nova.locator(".cave-chat-transcript")).toHaveCSS("background-image", "none");
  const closeGroup = workspace.getByRole("button", { name: "Close Alpha group" });
  await closeGroup.click();
  const confirmation = page.getByRole("dialog", { name: "Close Alpha in CMUX?" });
  await expect(confirmation.getByText(/2 open panes/)).toBeVisible();
  await confirmation.getByRole("button", { name: "Cancel" }).click();
  await expect(sage.locator("textarea.cave-composer-input")).toHaveValue("Draft a proposal");
  const novaInput = nova.locator("textarea.cave-composer-input");
  await novaInput.fill("Review the notes");
  const focusGrid = page.getByRole("button", { name: "Focus panes", exact: true });
  const projectBar = page.getByRole("group", { name: "CMUX controls" });
  const barHeight = (await projectBar.boundingBox())!.height;
  await focusGrid.click();
  const focused = page.getByRole("dialog", { name: "Alpha focused chats" });
  await expect(focused).toBeVisible();
  expect(
    await focused.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return rect.x === 0 && rect.y === 0 && rect.width === innerWidth && rect.height === innerHeight;
    }),
  ).toBe(true);
  await focused.getByRole("button", { name: "Expand pane 2" }).click();
  await expect(sage).toBeHidden();
  await expect(novaInput).toHaveValue("Review the notes");
  await focused.getByRole("button", { name: "Sage workspace", exact: true }).click();
  const workspaceFocus = page.getByRole("dialog", { name: "Sage workspace focused chats" });
  await expect(workspaceFocus.getByRole("heading", { name: "Start a conversation" })).toBeVisible();
  await workspaceFocus.getByRole("button", { name: "Alpha", exact: true }).click();
  await expect(novaInput).toHaveValue("Review the notes");
  expect((await projectBar.boundingBox())!.height).toBe(barHeight);
  const collapse = focused.getByRole("button", { name: "Exit focus", exact: true });
  await expect(collapse).toHaveJSProperty("type", "button");
  await expect(collapse).toHaveText("");
  await collapse.click();
  await expect(focused).toBeHidden();
  await focusGrid.click();
  await focused.getByRole("button", { name: "Expand pane 2" }).click();

  await focused.getByRole("button", { name: "Show all panes" }).click();
  await expect(sage).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(focusGrid).toBeFocused();
  await expect(sage.locator("textarea.cave-composer-input")).toHaveValue("Draft a proposal");
  await novaInput.press("Enter");
  await expect.poll(() => sends.length).toBe(1);
  expect(sends[0]).toMatchObject({ familiarId: "nova", sessionId: session.id });
  await expect(sage.locator("textarea.cave-composer-input")).toHaveValue("Draft a proposal");
  await novaInput.focus();
  await page.keyboard.press("Control+Backquote");
  const drawer = page.getByRole("region", { name: "Chat terminal" });
  await expect(drawer).toBeVisible();
  await expect.poll(() => connections.length).toBe(1);
  expect(connections[0].searchParams.get("threadId")).toBe(`cave.rail.${session.id}`);
  expect(connections[0].searchParams.get("projectRoot")).toBe(project.root);
  await page.keyboard.press("Control+Backquote");
  await expect(drawer).toBeHidden();
  await expect(novaInput).toBeFocused();
  await page.getByRole("button", { name: "Terminal", exact: true }).click();
  await expect(drawer.locator(".xterm")).toBeVisible();
  expect(connections).toHaveLength(1);
  await page.keyboard.press("Control+Backquote");
  await sage.locator("textarea.cave-composer-input").press("Enter");
  await expect.poll(() => sends.length).toBe(2);
  expect(sends[1]).toMatchObject({ familiarId: "sage", projectRoot: project.root });
  expect(sends[1].sessionId).toBeFalsy();
  const deleteRequests: string[] = [];
  page.on("request", req => { if (req.method() === "DELETE") deleteRequests.push(req.url()); });
  await closeGroup.click();
  await confirmation.press("Escape");
  await expect(closeGroup).toBeFocused();
  await closeGroup.click();
  await confirmation.getByRole("button", { name: "Close group" }).click();
  await expect(closeGroup).toHaveCount(0);
  await expect(workspace.getByRole("button", { name: "Sage workspace", exact: true })).toBeVisible();
  expect(deleteRequests).toEqual([]);

});

test("one project rail switches twelve panes and preserves drafts in focused view", async ({ page }) => {
  const project = { id: "alpha", name: "Alpha", root: "/tmp/cave-pane-alpha", access: "write" };
  const crew = ["Sage", "Nova"].map((name) => ({
    id: name.toLowerCase(),
    display_name: name,
    role: "Assistant",
    harness: "codex",
  }));
  const homeProject = { ...project, id: "sage-home", name: "Sage workspace", root: "/tmp/cave-pane-sage", workspaceFamiliarIds: ["sage", "nova"] };
  await page.route("**/api/projects**", (route) => route.fulfill({ json: { ok: true, projects: [project, homeProject] } }));
  await page.route(/\/api\/familiars(\?|$)/, (route) => route.fulfill({ json: { ok: true, familiars: crew } }));
  await installCompletedFirstUse(page, {
    project,
    familiarIds: ["sage", "nova"],
    actingFamiliarId: "sage",
    permissionMode: "full",
    seedWorkspaceScope: true,
  });
  const showMilestone = await holdMilestoneToast(page);
  await page.goto("/?mode=chat");
  await page.getByRole("tab", { name: "CMUX", exact: true }).click();
  const workspace = page.getByRole("region", { name: "CMUX", exact: true });
  await expect(workspace.getByRole("button", { name: "Sage workspace", exact: true })).toHaveAttribute(
    "aria-current",
    "true",
  );
  const pick = async (label: string, item: string) => {
    await workspace.getByRole("button", { name: label, exact: true }).click();
    await page.getByRole("menuitemradio", { name: item, exact: true }).click();
  };
  const panes = workspace.locator(".chat-project-pane:visible");
  const composer = (i: number) => panes.nth(i).locator("textarea.cave-composer-input");
  const addPane = workspace.getByRole("button", { name: "Add chat pane" });
  await expect(addPane).toBeEnabled();
  await addPane.click();
  await page.keyboard.press("Meta+Shift+d");
  await expect(panes).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+Shift+d");
  await expect(composer(0)).toBeFocused();
  await composer(0).fill("Sage draft");
  await pick("Add chat pane", "Nova");
  await composer(1).fill("Nova draft");
  showMilestone();
  const toast = page.getByRole("status").filter({ hasText: "Mission complete" }).first();
  await expect(toast).toBeVisible();
  await pick("Pane layout", "Wide right");
  await toast.getByRole("button", { name: /^Dismiss:/ }).click();
  const rects = () =>
    panes.evaluateAll((nodes) =>
      nodes.map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { x, y, width, height };
      }),
    );
  let boxes = await rects();
  expect(boxes[1].width / boxes[0].width).toBeCloseTo(2, 1);
  await composer(0).focus();
  await page.keyboard.press("Meta+Shift+d");
  await expect(composer(2)).toBeFocused();
  await composer(2).fill("Third pane");
  for (const [name, layout] of [
    ["One left, two right", "left"],
    ["Three columns", "columns"],
    ["Two left, one right", "right"],
    ["Two above, one below", "above"],
    ["One above, two below", "below"],
  ]) {
    await pick("Pane layout", name);
    await expect(workspace.locator(".chat-project-grid")).toHaveAttribute("data-arrangement", layout);
    boxes = await rects();
    const [a, b, c] = boxes;
    expect(
      layout === "left"
        ? a.height > b.height && b.x === c.x
        : layout === "right"
          ? c.height > a.height && a.x === b.x
          : layout === "above"
            ? c.width > a.width && a.y === b.y
            : layout === "below"
              ? a.width > b.width && b.y === c.y
              : a.y === b.y && b.y === c.y && a.x < b.x && b.x < c.x,
    ).toBe(true);
  }
  await pick("Move pane 2", "Position 1 · Sage");
  await expect(composer(0)).toHaveValue("Nova draft");
  await panes.nth(0).locator("[draggable=true]").dragTo(panes.nth(2).locator(":scope > header"));
  await expect(composer(2)).toHaveValue("Nova draft");
  await composer(2).focus();
  await page.keyboard.press("Meta+Shift+d");
  await expect(panes).toHaveCount(4);
  boxes = await rects();
  expect(boxes[0].y).toBe(boxes[1].y);
  expect(boxes[2].y).toBe(boxes[3].y);
  expect(boxes[2].y).toBeGreaterThan(boxes[0].y);
  expect(boxes[1].x).toBe(boxes[3].x);
  if (process.env.CAVE_PANE_SCREENSHOTS)
    await page.screenshot({ path: process.env.CAVE_PANE_SCREENSHOTS + "/four-pane-grid.png" });
  await page.keyboard.press("Meta+Shift+d");
  const dialog = workspace.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(workspace.getByRole("complementary", { name: "Pane navigator", includeHidden: true })).toHaveCount(0);
  await expect(workspace.getByRole("tablist", { name: "Chat pane previews", includeHidden: true })).toHaveCount(0);
  const projectRail = dialog.getByRole("complementary", { name: "Projects and panes" });
  const paneLinks = projectRail.getByRole("listitem").getByRole("button");

  await expect(paneLinks).toHaveCount(5);
  for (let count = 6; count <= 12; count++) {
    await page.keyboard.press("Meta+Shift+d");
    await expect(paneLinks).toHaveCount(count);
    if (count === 7) {
      await expect(panes.getByRole("button", { name: "Add chat pane" })).toBeVisible();
      if (process.env.CAVE_PANE_SCREENSHOTS)
        await page.screenshot({ path: process.env.CAVE_PANE_SCREENSHOTS + "/seven-pane-focus.png", animations: "disabled" });
    }
  }
  await page.keyboard.press("Meta+Shift+d");
  await expect(paneLinks).toHaveCount(12);
  await expect(paneLinks.nth(0)).toContainText("Sage draft");
  await expect(paneLinks.nth(11)).toHaveAttribute("aria-current", "true");
  await expect(panes).toHaveCount(1);
  await paneLinks.nth(2).click();
  await expect(composer(0)).toHaveValue("Nova draft");
  await paneLinks.nth(2).press("Home");
  await expect(composer(0)).toHaveValue("Sage draft");
  if (process.env.CAVE_PANE_SCREENSHOTS)
    await page.screenshot({ path: process.env.CAVE_PANE_SCREENSHOTS + "/pane-carousel.png" });
  for (const width of [1908, 1180, 1024, 820]) {
    await page.setViewportSize({ width, height: 900 });
    const stage = dialog.locator(".chat-project-room__stage:visible");
    const paneHeader = stage.locator(".chat-project-pane:visible > header");
    const toolbar = paneHeader.getByRole("group", { name: "CMUX controls" });
    const projectHeader = dialog.getByRole("button", { name: "Collapse project rail" });
    const header = (await paneHeader.boundingBox())!;
    await expect(toolbar).toHaveCount(1);
    const bounds = (await stage.boundingBox())!;
    expect(header.x + header.width).toBeCloseTo(bounds.x + bounds.width, 0);
    if (await projectHeader.isVisible()) expect((await projectHeader.boundingBox())!.y).toBe(header.y);
    await expect(paneHeader.getByRole("button", { name: "Exit focus" })).toBeVisible();
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await dialog.getByRole("button", { name: "Open project rail" }).click();
  await expect(projectRail.getByRole("listitem")).toHaveCount(12);
  await projectRail.getByRole("listitem").nth(1).getByRole("button").click();
  await expect(projectRail).toBeHidden();
  await expect(composer(0)).toHaveValue("Third pane");
  expect(await dialog.evaluate((el) => el.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.CAVE_PANE_SCREENSHOTS)
    await page.screenshot({ path: process.env.CAVE_PANE_SCREENSHOTS + "/pane-carousel-phone.png" });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.reload();
  const split = page.getByRole("tab", { name: "CMUX", exact: true });
  if ((await split.getAttribute("aria-selected")) !== "true") await split.click();
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("Meta+Shift+d");
  await expect(dialog).toBeVisible();
  await expect(composer(0)).toHaveValue("Third pane");
  const sent: { familiarId: string; noProject?: boolean; projectRoot?: string }[] = [];
  await page.route("**/api/chat/send", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status: 400, json: { ok: false, error: "Fixture send recorded" } });
  });
  for (const [index, familiarId] of [
    [0, "sage"],
    [2, "nova"],
  ] as const) {
    await dialog.getByRole("button", { name: "Open project rail" }).click();
    await paneLinks.nth(index).click();
    await composer(0).press("Enter");
    await expect.poll(() => sent.at(-1)?.familiarId).toBe(familiarId);
    expect(sent.at(-1)).toMatchObject({ familiarId, projectRoot: homeProject.root });
    expect(sent.at(-1)).not.toHaveProperty("noProject");
  }
});

test("Open project keeps a long list searchable and distinguishes open projects", async ({ page }) => {
  const projects = Array.from({ length: 40 }, (_, i) => ({
    id: "project-" + i, name: "Project " + i, root: "/Users/demo/Work/team-" + i,
    access: "write", workspaceFamiliarIds: i === 0 ? ["sage"] : [],
  }));
  await page.route("**/api/projects**", route => route.fulfill({ json: { ok: true, projects } }));
  await page.route("**/api/familiars**", route => route.fulfill({ json: { ok: true, familiars: [
    { id: "sage", display_name: "Sage", harness: "codex", status: "active" },
  ] } }));
  await installCompletedFirstUse(page, { project: projects[0], familiarIds: ["sage"], actingFamiliarId: "sage", seedWorkspaceScope: true });
  await page.goto("/?mode=chat");
  await page.getByRole("tab", { name: "CMUX", exact: true }).click();
  const trigger = page.getByRole("button", { name: "Open project", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Open project", exact: true });
  const input = dialog.getByRole("combobox");
  await expect(input).toBeFocused();
  const list = dialog.getByRole("listbox");
  expect(await list.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  await expect(dialog.getByRole("option")).toHaveCount(40);
  await input.fill("work/team-39");
  const match = dialog.getByRole("option");
  await expect(match).toHaveCount(1);
  await expect(match).toContainText("~/Work/team-39");
  await match.click();
  await trigger.click();
  await expect(dialog.getByRole("group", { name: "Open", exact: true }).getByRole("option", { name: /Project 39/ })).toHaveAttribute("aria-current", "true");
  await input.fill("Project");
  const before = await input.getAttribute("aria-activedescendant");
  await input.press("ArrowDown");
  await expect(input).not.toHaveAttribute("aria-activedescendant", before!);
  await input.press("Escape");
  await expect(trigger).toBeFocused();
});
