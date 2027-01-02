import { expect, test, type Page, type Route } from "@playwright/test";
import { columnFamiliar } from "./fixtures/chat-filter";
import { completedFirstUsePayload } from "./fixtures/first-use";

// #6451: a folder that holds Cave's private state can't get Write. Projects
// and Access groups flag a Write grant made before that rule and skip Write
// when cycling; a refusal from the server is shown in its own words. Chat
// names the folder and grant behind a refused Full access turn and opens
// Projects at that project.
//
// Daemon-less (COVEN_CAVE_E2E=1): every API is a scoped page.route mock.
// Listed in MOBILE_SURFACE_SPECS so it runs on desktop, Pixel 5 and iPhone 13.

const ISO = "2026-11-11T09:00:00.000Z";
const SESSION_ID = "private-state-chat";
test.use({ serviceWorkers: "block", contextOptions: { reducedMotion: "reduce" } });

const PROJECTS = [
  { id: "home", name: "Coven home", root: "/home/cave/.coven", createdAt: ISO, updatedAt: ISO },
  { id: "state", name: "Cave state", root: "/home/cave/.coven/cave", createdAt: ISO, updatedAt: ISO },
  { id: "app", name: "Coven Cave", root: "/workspace/coven-cave", repoUrl: "https://github.com/OpenCoven/coven-cave", createdAt: ISO, updatedAt: ISO },
];
const PRIVATE_STATE = ["home", "state"];
const OVERLAP_MESSAGE =
  "Nova can write to Coven home (~/.coven) through the Coders access group, and that folder contains Cave’s private state, so Cave won’t start a Full access turn. In Projects, change Coven home to Read in Coders, then retry. Read only turns still work.";

type Grant = { familiarId: string; projectId: string; access: "read" | "write" };
type Group = { id: string; name: string; memberFamiliarIds: string[]; projectGrants: { projectId: string; access: "read" | "write" }[] };

/** Chooses Notes in the failure card's open project menu. */
const pickNotes = (page: Page) => page.getByRole("menu", { name: "Pick a project to run this chat in options" }).getByRole("menuitemradio", { name: "Notes · Full", exact: true }).click();

async function setup(page: Page, options: {
  send?: (route: Route) => Promise<void> | void;
  overlapMessage?: string;
  groupReadsState?: boolean;
  /** Nova is the supreme familiar. */
  supreme?: boolean;
  /** The Projects pane the person last used. */
  pane?: "groups" | "activity";
  /** Supreme asked for Write on the private-state folder before the rule. */
  requests?: boolean;
  /** A second familiar, so the selection can differ from the chat's. */
  includeSage?: boolean;
  /** More registered projects, for Chat's project choices only. */
  extraProjects?: typeof PROJECTS;
} = {}) {
  const grants: Grant[] = [{ familiarId: "nova", projectId: "home", access: "write" }];
  const groups: Group[] = [{
    id: "coders", name: "Coders", memberFamiliarIds: ["nova"],
    projectGrants: [
      { projectId: "home", access: "write" },
      ...(options.groupReadsState ? [{ projectId: "state", access: "read" as const }] : []),
    ],
  }];
  const writes: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = [];
  // A server refusal the listing didn't predict, as after a stale fetch.
  let refuseNextWrite = false;
  await page.addInitScript((pane) => {
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:chat-composer-controls:v1", JSON.stringify({ permissionMode: "full" }));
    if (pane) localStorage.setItem("cave:projects:pane", pane);
  }, options.pane ?? null);
  const firstUse = completedFirstUsePayload({
    project: PROJECTS[2], familiarIds: ["nova"], actingFamiliarId: "nova", permissionMode: "full", harness: "claude",
  });
  await page.route("**/api/onboarding/journey**", (route) => {
    if (route.request().method() !== "GET") return route.fulfill({ status: 403, json: { ok: false } });
    const familiarId = new URL(route.request().url()).searchParams.get("runtimeFamiliarId");
    return route.fulfill({ json: familiarId
      ? { ok: true, runtime: { familiarId, harness: "claude", transport: "local", state: "ready" } }
      : { ok: true, ...firstUse } });
  });
  await page.route("**/api/familiars**", (route) => route.fulfill({ json: {
    ok: true,
    familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", harness: "claude", icon: "ph:sparkle-fill" },
      ...(options.includeSage ? [{ id: "sage", display_name: "Sage", role: "Researcher", status: "active", harness: "claude", icon: "ph:book-fill" }] : [])],
  } }));
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: {
    ok: true,
    sessions: [{ id: SESSION_ID, title: "Private state chat", status: "idle", project_root: "/workspace/coven-cave", harness: "claude", familiarId: "nova", model: null, runtime: "local:/workspace/coven-cave", exit_code: null, archived_at: null, created_at: ISO, updated_at: ISO }, { id: "other-chat", title: "Other chat", status: "idle", project_root: "/workspace/coven-cave", harness: "claude", familiarId: "nova", model: null, runtime: "local:/workspace/coven-cave", exit_code: null, archived_at: null, created_at: ISO, updated_at: ISO }],
  } }));
  // A familiar's list marks folders holding Cave's private state, as the server does (#7104).
  await page.route("**/api/projects**", (route) => route.fulfill({ json: {
    ok: true, projects: [...PROJECTS, ...(options.extraProjects ?? [])].map((project) => ({
      ...project, access: "write", ...(PRIVATE_STATE.includes(project.id) ? { privateState: true } : {}),
    })),
  } }));
  await page.route("**/api/project-grants**", async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      return route.fulfill({ json: {
        ok: true, grants: grants.map((grant) => ({ ...grant, source: "human", grantedAt: ISO })),
        accessGroups: groups, supremeFamiliarId: options.supreme ? "nova" : null, audit: [], grantChanges: [],
        privateStateProjectIds: PRIVATE_STATE,
      } });
    }
    const body = request.postDataJSON() as Grant & { targetFamiliarId: string } | null;
    writes.push({ url: request.url(), method: request.method(), body });
    const projectId = body?.projectId ?? "";
    if (request.method() === "POST" && body?.access === "write" && (PRIVATE_STATE.includes(projectId) || refuseNextWrite)) {
      refuseNextWrite = false;
      const project = PROJECTS.find((entry) => entry.id === projectId)!;
      return route.fulfill({ status: 409, json: { ok: false, code: "cave_private_state_write", projectId,
        error: `${project.name} (${project.root}) contains Cave’s private state, so no familiar can have Write access to it. Choose Read instead.` } });
    }
    const index = grants.findIndex((grant) => grant.familiarId === body?.targetFamiliarId && grant.projectId === projectId);
    if (request.method() === "DELETE") {
      if (index >= 0) grants.splice(index, 1);
    } else if (index >= 0) {
      grants[index].access = body!.access;
    } else {
      grants.push({ familiarId: body!.targetFamiliarId, projectId, access: body!.access });
    }
    return route.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/access-groups**", async (route) => {
    const request = route.request();
    if (request.method() === "GET") return route.fulfill({ json: { ok: true, accessGroups: groups } });
    const body = request.postDataJSON() as { projectGrants?: Group["projectGrants"] } | null;
    writes.push({ url: request.url(), method: request.method(), body });
    if (body?.projectGrants) groups[0].projectGrants = body.projectGrants;
    return route.fulfill({ json: { ok: true, group: groups[0] } });
  });
  const proposals = options.requests
    ? [{ id: "old-request", proposedBy: "supreme", targetFamiliarId: "nova", projectId: "home", access: "write", status: "pending", createdAt: ISO }]
    : [];
  await page.route("**/api/grant-proposals**", (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { ok: true, proposals } });
    return route.fulfill({ status: 409, json: { ok: false, code: "cave_private_state_write", projectId: "home",
      error: "Coven home (/home/cave/.coven) contains Cave’s private state, so no familiar can have Write access to it. Choose Read instead." } });
  });
  await page.route("**/api/chat/conversation/**", (route) => route.fulfill({ json: {
    ok: true,
    conversation: { activeLeafId: "a1", turns: [{ id: "a1", parentId: null, role: "assistant", text: "Ready for a message.", createdAt: ISO }] },
  } }));
  await page.route("**/api/vault**", (route) => route.fulfill({ json: { ok: true, mappings: [] } }));
  await page.route("**/api/chat/model-state**", (route) => route.fulfill({ json: {
    ok: true,
    state: { familiarId: "nova", runtime: null, harness: "claude", effectiveModel: null, source: "runtime-default", applicationState: "saved", reason: "e2e", familiarDefaultModel: null },
  } }));
  await page.route("**/api/chat/send", (route) => options.send
    ? options.send(route)
    : route.fulfill({ status: 409, json: { ok: false, code: "scoped_write_unavailable", reason: "cave_private_state_overlap",
      overlap: { source: "project", root: "/home/cave/.coven", folder: "~/.coven", relation: "contains", projectId: "home", projectName: "Coven home", direct: false, groups: [{ id: "coders", name: "Coders" }], message: options.overlapMessage ?? OVERLAP_MESSAGE },
      error: options.overlapMessage ?? OVERLAP_MESSAGE } }));
  return { grants, groups, writes, refuseNext: () => { refuseNextWrite = true; } };
}

const familiarSections = (page: Page) => page.getByRole("tablist", { name: "Familiar sections" });

async function openProjects(page: Page) {
  await page.goto("/?mode=familiar", { waitUntil: "domcontentloaded" });
  await familiarSections(page).getByRole("tab", { name: "Projects", exact: true }).click();
  // The Projects surface is a lazy chunk; its first dev compile can be slow.
  await expect(page.locator(".projects-access")).toBeVisible({ timeout: 180_000 });
  await expect(page.locator(".projects-access-card")).toHaveCount(PROJECTS.length);
}

const card = (page: Page, name: string) => page.locator(".projects-access-card", { hasText: name });

/** Leave Familiar → Projects for Chat, as the sidebar's Chat row does. */
async function returnToChat(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "chat" } })));
  await expect(page.locator(".projects-access")).toHaveCount(0);
}

test("Projects flags an existing Write grant on Cave's private state and never offers Write there", async ({ page }) => {
  const { grants, writes, refuseNext } = await setup(page);
  await openProjects(page);

  // The Write grant made before the rule is flagged, and says what to do.
  const homePill = card(page, "Coven home").locator(".projects-access-pill");
  await expect(homePill).toHaveClass(/is-private-state/);
  await expect(homePill).toHaveAttribute("aria-label", /holds Cave’s private state, so familiars can’t get write access to it\. While one can write here, its Claude Build turns are refused\. Change it to Read\./);
  await expect(homePill.locator(".projects-access-warning")).toBeVisible();

  // An ungranted folder holding the private state cycles none → read → none.
  const statePill = card(page, "Cave state").locator(".projects-access-pill");
  await expect(statePill).toHaveText(/No access/);
  await statePill.click();
  await expect(statePill).toHaveText(/^Read only$/);
  await expect(statePill.locator(".projects-access-lock")).toBeVisible();
  await expect(card(page, "Cave state").locator(".projects-access-lock-note")).toHaveText("Cave’s private folder: Read is the most it allows.");
  await expect(statePill).toHaveAttribute("aria-label", /Click to remove access\./);
  await statePill.click();
  await expect(statePill).toHaveText(/No access/);
  expect(writes.map((write) => `${write.method} ${write.body?.access ?? ""}`)).toEqual(["POST read", "DELETE "]);
  await expect(statePill).not.toHaveClass(/is-private-state/);

  // Removing the flagged direct grant works as before. Coders still gives
  // Write, so the pill stays flagged until that group is narrowed too.
  await homePill.click();
  await expect.poll(() => grants.some((grant) => grant.projectId === "home")).toBe(false);
  await expect(homePill).toHaveClass(/is-private-state/);

  // A refusal the listing didn't predict is shown in the server's words.
  const appPill = card(page, "Coven Cave").locator(".projects-access-pill");
  await appPill.click();
  await expect(appPill).toHaveText(/^Read$/);
  refuseNext();
  await appPill.click();
  await expect(page.getByText("Coven Cave (/workspace/coven-cave) contains Cave’s private state, so no familiar can have Write access to it. Choose Read instead.")).toBeVisible();
  await expect(appPill).toHaveText(/^Read$/);
});

test("A bulk change and the tree view say why a private-state folder stays below Full", async ({ page }) => {
  const { writes } = await setup(page);
  await openProjects(page);

  // "Set all: Full" gives the ungranted private-state folder Read, and says
  // so where a sighted person reads it, not only to a screen reader.
  const section = card(page, "Cave state").locator("xpath=ancestor::section[1]");
  const setAllFull = section.locator(".projects-access-setall-btn.is-write");
  await setAllFull.click();
  const notice = page.locator(".projects-access-notice");
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(/Cave state can’t get Full, because (it holds|they hold) Cave’s private state\./);
  await expect(card(page, "Cave state").locator(".projects-access-pill")).toHaveText(/^Read only$/);
  expect(writes.filter((write) => PRIVATE_STATE.includes(String(write.body?.projectId))).map((write) => write.body?.access)).toEqual(["read"]);
  // Asked again there is nothing left to change, and the reason still shows.
  await setAllFull.click();
  await expect(notice).toContainText("Cave’s private state.");
  expect(writes.filter((write) => PRIVATE_STATE.includes(String(write.body?.projectId)))).toHaveLength(1);

  // The tree view has no pill. Its chip carries the warning and the reason.
  await page.getByRole("group", { name: "View mode" }).getByRole("button", { name: "Tree" }).click();
  const chip = page.locator(".projects-access-chip", { hasText: "Coven home" });
  await expect(chip).toHaveClass(/is-private-state/);
  await expect(chip.locator(".projects-access-warning")).toBeVisible();
  await expect(chip).toHaveAccessibleName(/While one can write here, its Claude Build turns are refused\. Change it to Read\.$/);
  await expect(page.locator(".projects-access-chip", { hasText: "Cave state" })).not.toHaveClass(/is-private-state/);
});

test("The supreme familiar's real access shows on a private-state folder and can be narrowed", async ({ page }) => {
  const { grants } = await setup(page, { supreme: true });
  await openProjects(page);

  // No grant elsewhere either: the supreme familiar shows its real access and
  // can be granted it like any other familiar (#6473).
  const appPill = card(page, "Coven Cave").locator(".projects-access-pill");
  await expect(appPill).toHaveText(/No access/);
  await expect(appPill).toBeEnabled();
  // No grant on this folder: it reads as none, not as a Write to worry about.
  const statePill = card(page, "Cave state").locator(".projects-access-pill");
  await expect(statePill).toHaveText(/No access/);
  await expect(statePill).not.toHaveClass(/is-private-state/);
  // The Write grant made before the rule is flagged, and a person can remove it.
  const homePill = card(page, "Coven home").locator(".projects-access-pill");
  await expect(homePill).toHaveClass(/is-private-state/);
  await expect(homePill).toBeEnabled();
  await homePill.click();
  await expect.poll(() => grants.some((grant) => grant.projectId === "home")).toBe(false);
});

test("Accepting an old Write request on a private-state folder is refused in the server's words", async ({ page }) => {
  await setup(page, { requests: true });
  await openProjects(page);
  await page.getByRole("tab", { name: "Activity" }).click();
  const accept = page.getByRole("button", { name: "Accept: Grant Nova Write access to Coven home", exact: true });
  await expect(accept).toHaveText("Accept");
  await accept.click();
  await expect(page.getByText("Coven home (/home/cave/.coven) contains Cave’s private state, so no familiar can have Write access to it. Choose Read instead.")).toBeVisible();
  await expect(page.getByText("Couldn’t record that decision.")).toHaveCount(0);
});

test("Access groups flag the same grant and skip Write for it", async ({ page }) => {
  const { groups, writes } = await setup(page, { groupReadsState: true });
  await openProjects(page);
  await page.getByRole("tab", { name: "Groups" }).click();
  await page.getByRole("button", { name: /Coders/ }).first().click();

  const homeChip = page.getByRole("button", { name: /^Coven home access for Coders: Read \+ write\./ });
  await expect(homeChip).toHaveAttribute("data-private-state", "true");
  await expect(homeChip).toHaveAccessibleName(/Change it to Read\.$/);

  // Read on a folder holding the private state goes to Off, not Write.
  const stateChip = page.getByRole("button", { name: /^Cave state access for Coders: Read\./ });
  await expect(stateChip).not.toHaveAttribute("data-private-state", "true");
  await expect(stateChip).toHaveAccessibleName(/the next click removes access/);
  await stateChip.click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].body?.projectGrants).toEqual([{ projectId: "home", access: "write" }]);
  await expect(page.getByRole("button", { name: /^Cave state access for Coders: off\./ })).toBeVisible();
  expect(groups[0].projectGrants).toEqual([{ projectId: "home", access: "write" }]);
});

test("Chat names the folder and grant behind a refused Full access turn, and opens Projects there", async ({ page }) => {
  // The person last used Groups: the handoff still lands on Access.
  await setup(page, { pane: "groups" });
  await page.goto(`/?mode=chat#chat-${SESSION_ID}`, { waitUntil: "domcontentloaded" });
  const chat = page.getByTestId("chat-main");
  await expect(chat.locator(".cave-composer-input")).toBeVisible({ timeout: 45_000 });
  await chat.locator(".cave-composer-input").fill("resume the restyle");
  await chat.getByRole("button", { name: "Send message" }).click();

  // The server's own sentence, without a status prefix the person can't use.
  const strip = chat.locator(".cave-chat-error-strip").filter({ hasText: OVERLAP_MESSAGE });
  await expect(strip).toBeVisible();
  await expect(strip).not.toContainText("request failed");
  // The whole sentence is readable: it wraps instead of being cut off, so
  // the folder, the grant and the fix all show at phone width too.
  const reason = strip.getByText(OVERLAP_MESSAGE);
  expect(await reason.evaluate((el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const box = await strip.boundingBox();
  const viewport = page.viewportSize();
  expect(box && viewport && box.x >= 0 && box.x + box.width <= viewport.width + 1).toBe(true);
  // Retry stays for after the grant is narrowed. With Open projects there
  // are six buttons: every one stays on screen, down to Dismiss.
  await expect(strip.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  for (const button of await strip.getByRole("button").all()) {
    const edge = await button.boundingBox();
    expect(edge && viewport && edge.x >= 0 && edge.x + edge.width <= viewport.width + 1, await button.innerText() || "Dismiss").toBe(true);
  }

  await strip.getByRole("button", { name: "Open projects" }).click();
  await expect(page.locator(".projects-access")).toBeVisible({ timeout: 180_000 });
  // Projects is a section of the Familiar page, for the chat's familiar.
  await expect(familiarSections(page).getByRole("tab", { name: "Projects", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { name: "Nova", exact: true })).toBeVisible();
  const home = page.locator(".projects-access-card", { hasText: "Coven home" });
  await expect(home).toBeInViewport();
  await expect(home.locator(".projects-access-pill")).toHaveClass(/is-private-state/);

  // The Familiar page replaced the chat, and its Retry with it. Back in Chat,
  // the same chat is open with the refused message in the composer.
  await returnToChat(page);
  await expect(page.getByTestId("chat-main").locator(".cave-composer-input")).toHaveValue("resume the restyle", { timeout: 45_000 });

  // The handoff must not leave a latch that sends a later visit to Chat back
  // to the Familiar page.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "board" } })));
  await expect(page.locator(".chat-surface")).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "chat" } })));
  await expect(page.locator(".chat-surface")).toBeVisible();
  await expect(familiarSections(page)).toHaveCount(0);
});

// The chat's own folder overlaps Cave's private state: no grant to narrow, so
// the way on is running the chat somewhere else (#7104).
const CHAT_FOLDER_MESSAGE =
  "This chat’s folder (/workspace/coven-cave) contains Cave’s private state, so Cave won’t start a Full access turn. Start the chat in another project, then retry. Read only turns still work.";

test("A chat whose own folder overlaps Cave's private state offers another project to run in (#7104)", async ({ page }, testInfo) => {
  const sends: Record<string, unknown>[] = [];
  await setup(page, { extraProjects: [{ id: "notes", name: "Notes", root: "/workspace/notes", createdAt: ISO, updatedAt: ISO }], send: (route) => {
    sends.push(route.request().postDataJSON());
    if (sends.length === 1) return route.fulfill({ status: 409, json: { ok: false, code: "scoped_write_unavailable", reason: "cave_private_state_overlap",
      overlap: { source: "chat-folder", root: "/workspace/coven-cave", message: CHAT_FOLDER_MESSAGE }, error: CHAT_FOLDER_MESSAGE } });
    return route.fulfill({ contentType: "text/event-stream", body: [
      { kind: "session", sessionId: SESSION_ID },
      { kind: "assistant_chunk", text: "Ran in Notes." },
      { kind: "done", sessionId: SESSION_ID },
    ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") });
  } });
  await page.goto(`/?mode=chat#chat-${SESSION_ID}`, { waitUntil: "domcontentloaded" });
  const chat = page.getByTestId("chat-main");
  await expect(chat.locator(".cave-composer-input")).toBeVisible({ timeout: 45_000 });
  await chat.locator(".cave-composer-input").fill("tidy the readme");
  await chat.getByRole("button", { name: "Send message" }).click();

  const strip = chat.locator(".cave-chat-error-strip").filter({ hasText: CHAT_FOLDER_MESSAGE });
  await expect(strip).toBeVisible();
  // Retry would run in the same folder and be refused again.
  await expect(strip.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
  await expect(strip.getByRole("button", { name: "Use Explore and retry" })).toBeVisible();
  const picker = strip.getByRole("button", { name: "Pick a project to run this chat in" });
  // The refused folder is not offered again, nor another folder holding
  // Cave's private state: a Full access turn there is refused the same way.
  await picker.click();
  const choices = page.getByRole("menu", { name: "Pick a project to run this chat in options" });
  await expect(choices).toBeVisible();
  await expect(choices).not.toContainText("Coven Cave");
  await expect(choices).not.toContainText("Coven home");
  await expect(choices).not.toContainText("Cave state");
  await choices.getByRole("menuitemradio", { name: "Notes · Full", exact: true }).click();
  // Choosing a project sends nothing: the message comes back to be checked.
  const input = chat.locator(".cave-composer-input");
  await expect(input).toHaveValue("tidy the readme");
  await expect(strip).toHaveCount(0);
  await expect(chat.getByText("Your message is back in the message box. Check it, then send it to run in Notes.")).toBeVisible();
  // A tap must not open the phone keyboard; with a keyboard, typing goes on.
  if (testInfo.project.use.isMobile) await expect(input).not.toBeFocused();
  else await expect(input).toBeFocused();
  await page.waitForTimeout(600);
  expect(sends).toHaveLength(1);
  // Send, pressed twice, runs it once, in the chosen project.
  await chat.getByRole("button", { name: "Send message" }).dblclick();
  await expect(chat.getByText("Ran in Notes.")).toBeVisible();
  expect(sends).toHaveLength(2);
  expect(sends[1].prompt).toBe("tidy the readme");
  expect(sends[1].projectRoot).toBe("/workspace/notes");
});

const NOTES = { id: "notes", name: "Notes", root: "/workspace/notes", createdAt: ISO, updatedAt: ISO };
const BLOG = { id: "blog", name: "Blog", root: "/workspace/blog", createdAt: ISO, updatedAt: ISO };

/** A turn refused for its folder, carrying a file and two @ references. */
async function refusedWithFiles(page: Page, options: { holdNotes?: Promise<void>; notesFiles?: string[] | null } = {}) {
  const sends: Record<string, unknown>[] = [];
  await setup(page, { extraProjects: [NOTES, BLOG], send: (route) => {
    sends.push(route.request().postDataJSON());
    if (sends.length === 1) return route.fulfill({ status: 409, json: { ok: false, code: "scoped_write_unavailable", reason: "cave_private_state_overlap",
      overlap: { source: "chat-folder", root: "/workspace/coven-cave", message: CHAT_FOLDER_MESSAGE }, error: CHAT_FOLDER_MESSAGE } });
    return route.fulfill({ contentType: "text/event-stream", body: `data: ${JSON.stringify({ kind: "done", sessionId: SESSION_ID })}\n\n` });
  } });
  await page.route("**/api/project/files**", async (route) => {
    const root = new URL(route.request().url()).searchParams.get("root");
    if (root === NOTES.root) {
      await options.holdNotes;
      if (options.notesFiles === null) return route.fulfill({ status: 500, json: { ok: false } });
      return route.fulfill({ json: { ok: true, repo: true, files: options.notesFiles ?? ["README.md"] } });
    }
    return route.fulfill({ json: { ok: true, repo: true, files: root === BLOG.root ? ["index.md"] : ["README.md", "docs/plan.md"] } });
  });
  await page.goto(`/?mode=chat#chat-${SESSION_ID}`, { waitUntil: "domcontentloaded" });
  const chat = page.getByTestId("chat-main");
  const input = chat.locator(".cave-composer-input");
  await expect(input).toBeVisible({ timeout: 45_000 });
  await input.click();
  for (const [query, file] of [["@READ", "README.md"], ["@plan", "docs/plan.md"]]) {
    await input.pressSequentially(query);
    await expect(chat.getByRole("listbox", { name: "Workspace files" }).getByRole("option", { name: file }).first()).toBeVisible();
    await input.press("Tab");
    await expect.poll(() => input.inputValue()).toContain(`@${file} `);
    // Inserting a file places the caret a frame later; type after that.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  }
  await input.pressSequentially("compare these");
  await chat.locator('input[type="file"]').first().setInputFiles({ name: "facts.txt", mimeType: "text/plain", buffer: Buffer.from("two facts") });
  await expect(chat.locator(".cave-composer-panel").getByText("facts.txt")).toBeVisible();
  await chat.getByRole("button", { name: "Send message" }).click();
  await expect.poll(() => sends.length).toBe(1);
  expect(sends[0].mentionedFiles).toEqual(["README.md", "docs/plan.md"]);
  const picker = chat.getByRole("button", { name: "Pick a project to run this chat in" });
  await expect(picker).toBeVisible();
  return { chat, input, picker, sends };
}

test("a restored message keeps its files, and drops @ references the new project doesn't have (#7104)", async ({ page }) => {
  const { chat, input, picker, sends } = await refusedWithFiles(page);
  await picker.click();
  await pickNotes(page);
  await expect(input).toHaveValue("@README.md @docs/plan.md compare these");
  await expect(chat.locator(".cave-composer-panel").getByText("facts.txt")).toBeVisible();
  await expect(chat.getByText("docs/plan.md isn’t in Notes, so it will be sent as plain text.", { exact: false })).toBeVisible();
  expect(sends).toHaveLength(1);
  await chat.getByRole("button", { name: "Send message" }).click();
  await expect.poll(() => sends.length).toBe(2);
  expect(sends[1]).toMatchObject({ projectRoot: NOTES.root, mentionedFiles: ["README.md"], mentionedFilesRoot: NOTES.root });
  expect((sends[1].attachments as Array<{ name: string }>).map((file) => file.name)).toEqual(["facts.txt"]);
});

test("Send waits while @ references are checked in the new project (#7104)", async ({ page }) => {
  let release!: () => void;
  const { chat, input, picker, sends } = await refusedWithFiles(page, { holdNotes: new Promise<void>((resolve) => { release = resolve; }) });
  await picker.click();
  await pickNotes(page);
  await expect(input).toHaveValue(/compare these$/);
  const send = chat.getByRole("button", { name: "Send message" });
  await expect(send).toBeDisabled();
  await input.press("ControlOrMeta+Enter");
  await input.press("Enter");
  expect(sends).toHaveLength(1);
  release();
  await expect(send).toBeEnabled();
});

test("@ references that can't be checked are sent as plain text, and the person is told (#7104)", async ({ page }) => {
  const { chat, picker, sends } = await refusedWithFiles(page, { notesFiles: null });
  await picker.click();
  await pickNotes(page);
  await expect(chat.getByText("Couldn’t check README.md and docs/plan.md in Notes", { exact: false })).toBeVisible();
  await chat.getByRole("button", { name: "Send message" }).click();
  await expect.poll(() => sends.length).toBe(2);
  expect(sends[1].mentionedFiles).toBeUndefined();
});

test("changing the project again checks the restored references again (#7104)", async ({ page, isMobile }) => {
  test.skip(isMobile, "the project chip is folded into the phone's menu");
  const { chat, input, picker, sends } = await refusedWithFiles(page);
  await picker.click();
  await pickNotes(page);
  await expect(input).toHaveValue(/compare these$/);
  await chat.getByRole("button", { name: /^Project:/ }).click();
  await page.getByRole("option", { name: /Blog/ }).or(page.getByRole("menuitem", { name: /Blog/ })).or(page.getByRole("menuitemradio", { name: /Blog/ })).first().click();
  await expect(chat.getByText("README.md isn’t in Blog", { exact: false })).toBeVisible();
  await chat.getByRole("button", { name: "Send message" }).click();
  await expect.poll(() => sends.length).toBe(2);
  expect(sends[1].projectRoot).toBe(BLOG.root);
  expect(sends[1].mentionedFiles).toBeUndefined();
});

test("a restored message goes above what was typed since (#7104)", async ({ page }) => {
  const { chat, input, picker, sends } = await refusedWithFiles(page);
  // The new words repeat the old ones without being the same message.
  const newer = "then @README.md @docs/plan.md compare these again";
  await input.fill(newer);
  await picker.click();
  await pickNotes(page);
  await expect(input).toHaveValue(`@README.md @docs/plan.md compare these\n\n${newer}`);
  await expect(chat.getByText("It’s above what you were typing.", { exact: false })).toBeVisible();
  expect(sends).toHaveLength(1);
});

test("Back from Projects returns to the refused chat with its Retry", async ({ page }) => {
  // The shell's Back button is a desktop control; phones return through the
  // navigation drawer, which the tests above cover.
  test.skip((page.viewportSize()?.width ?? 0) < 1024, "the shell's Back button is a desktop control");
  await setup(page);
  await page.goto(`/?mode=chat#chat-${SESSION_ID}`, { waitUntil: "domcontentloaded" });
  const chat = page.getByTestId("chat-main");
  await expect(chat.locator(".cave-composer-input")).toBeVisible({ timeout: 45_000 });
  await chat.locator(".cave-composer-input").fill("back to this one");
  await chat.getByRole("button", { name: "Send message" }).click();
  await chat.getByRole("button", { name: "Open projects" }).click();
  await expect(page.locator(".projects-access")).toBeVisible({ timeout: 180_000 });

  await page.getByRole("button", { name: "Go back" }).click();
  await expect(page.locator(".projects-access")).toHaveCount(0);
  await expect(chat.getByText("Ready for a message.", { exact: true })).toBeVisible({ timeout: 45_000 });
  await expect(chat.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  await expect(chat.locator(".cave-composer-input")).toHaveValue("back to this one");
  // Focus lands back in the chat's composer, not on the page body.
  await expect(chat.locator(".cave-composer-input")).toBeFocused();
});

test("Retry keeps the refused attachment and controls after Projects", async ({ page }, testInfo) => {
  const sends: Record<string, unknown>[] = [];
  await setup(page, { send: (route) => {
    sends.push(route.request().postDataJSON());
    return route.fulfill({ status: 409, json: { ok: false, code: "scoped_write_unavailable", reason: "cave_private_state_overlap",
      overlap: { source: "project", root: "/home/cave/.coven", message: OVERLAP_MESSAGE }, error: OVERLAP_MESSAGE } });
  } });
  await page.goto(`/?mode=chat#chat-${SESSION_ID}`, { waitUntil: "domcontentloaded" });
  const chat = page.getByTestId("chat-main");
  await chat.locator(".cave-composer-input").fill("retry with evidence");
  await chat.locator('input[type="file"]').setInputFiles({ name: "evidence.txt", mimeType: "text/plain", buffer: Buffer.from("Evidence for retry") });
  await expect(chat.getByRole("button", { name: "Remove evidence.txt", exact: true })).toBeVisible();
  await chat.getByRole("button", { name: "Send message" }).click();
  await chat.getByRole("button", { name: "Open projects" }).click();
  await expect(page.locator(".projects-access")).toBeVisible({ timeout: 180_000 });
  await returnToChat(page);
  await expect(chat.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  // Retry owns the attachment; the composer must not also restore it.
  await expect(chat.getByRole("button", { name: "Remove evidence.txt", exact: true })).toHaveCount(0);
  // Changing the current composer must not change the saved Retry request.
  await chat.getByRole("button", { name: "Tools", exact: true }).click();
  await page.getByRole("menuitem", { name: /Response options/ }).hover();
  const responseOptions = page.getByRole("dialog", { name: "Response options" });
  await expect(responseOptions).toBeVisible();
  await responseOptions.getByRole("radio", { name: "Explore · read only" }).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.screenshot({ path: testInfo.outputPath("carried-retry.png") });
  await chat.getByRole("button", { name: "Retry", exact: true }).click();
  await expect.poll(() => sends.length).toBe(2);
  expect(sends[0].attachments).toEqual([expect.objectContaining({ name: "evidence.txt" })]);
  const { runId: firstRun, ...first } = sends[0];
  const { runId: retryRun, ...retry } = sends[1];
  expect(retryRun).not.toBe(firstRun);
  expect(retry).toEqual(first);
});

test("A refused first send keeps Retry when returning from Projects, but a new chat does not", async ({ page }) => {
  await setup(page);
  await page.goto(`/?mode=chat#chat-${SESSION_ID}`, { waitUntil: "domcontentloaded" });
  const chat = page.getByTestId("chat-main");
  const previousReply = chat.getByText("Ready for a message.", { exact: true });
  await expect(previousReply).toBeVisible({ timeout: 45_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:agents-new-chat", { detail: { familiarId: "nova", projectRoot: "/workspace/coven-cave" } })));
  await expect(previousReply).toHaveCount(0);
  await expect(chat.locator(".cave-composer-input")).toBeVisible();
  await chat.locator(".cave-composer-input").fill("my first refused send");
  await chat.locator('input[type="file"]').setInputFiles({ name: "first.txt", mimeType: "text/plain", buffer: Buffer.from("first evidence") });
  await expect(chat.getByRole("button", { name: "Remove first.txt", exact: true })).toBeVisible();
  await chat.getByRole("button", { name: "Send message" }).click();
  await chat.getByRole("button", { name: "Open projects" }).click();
  await expect(page.locator(".projects-access")).toBeVisible({ timeout: 180_000 });
  await returnToChat(page);
  await expect(chat.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  await expect(chat.locator(".cave-composer-input")).toHaveValue("my first refused send");
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:agents-new-chat", { detail: { familiarId: "nova", projectRoot: "/workspace/coven-cave" } })));
  await expect(chat.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
  await expect(chat.getByRole("button", { name: "Remove first.txt", exact: true })).toHaveCount(0);
});

test("Retry survives when the familiar selection catches up with the refused chat (#7057)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "The familiar column is the desktop selection.");
  await setup(page, { includeSage: true });
  await page.goto(`/?mode=chat#chat-${SESSION_ID}`, { waitUntil: "domcontentloaded" });
  const chat = page.getByTestId("chat-main");
  await expect(chat.locator(".cave-composer-input")).toBeVisible({ timeout: 45_000 });
  await chat.locator(".cave-composer-input").fill("keep my retry");
  await chat.getByRole("button", { name: "Send message" }).click();
  await chat.getByRole("button", { name: "Open projects" }).click();
  await expect(page.locator(".projects-access")).toBeVisible({ timeout: 180_000 });
  await columnFamiliar(page, "Sage").click();
  await expect(columnFamiliar(page, "Sage")).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "chat" } })));
  // The refused chat reopens, so its familiar is selected again.
  await expect(columnFamiliar(page, "Nova")).toHaveAttribute("aria-pressed", "true");
  await expect(columnFamiliar(page, "Sage")).toHaveAttribute("aria-pressed", "false");
  await expect(chat.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  await expect(chat.locator(".cave-composer-input")).toHaveValue("keep my retry");
});

test("Opening another chat discards the Projects retry before returning to the original", async ({ page }) => {
  await setup(page);
  await page.goto(`/?mode=chat#chat-${SESSION_ID}`, { waitUntil: "domcontentloaded" });
  const chat = page.getByTestId("chat-main");
  await chat.locator(".cave-composer-input").fill("only for this chat");
  await chat.getByRole("button", { name: "Send message" }).click();
  await chat.getByRole("button", { name: "Open projects" }).click();
  await expect(page.locator(".projects-access")).toBeVisible({ timeout: 180_000 });
  await returnToChat(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:agents-open-session", { detail: { sessionId: "other-chat" } })));
  await expect(chat.locator(".cave-composer-input")).toBeVisible();
  await expect(chat.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
  await expect(chat.locator(".cave-composer-input")).toHaveValue("");
  await page.evaluate((sessionId) => window.dispatchEvent(new CustomEvent("cave:agents-open-session", { detail: { sessionId } })), SESSION_ID);
  await expect(chat.locator(".cave-composer-input")).toHaveValue("only for this chat");
  await expect(chat.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
});

for (const action of ["dismiss", "send", "reload"] as const) {
  test(`The Projects retry is dropped on ${action}`, async ({ page }) => {
    let attempts = 0;
    await setup(page, { send: (route) => {
      attempts += 1;
      if (attempts > 1) return route.fulfill({ contentType: "text/event-stream", body: 'data: {"type":"done"}\n\n' });
      return route.fulfill({ status: 409, json: { ok: false, code: "scoped_write_unavailable", reason: "cave_private_state_overlap",
        overlap: { source: "project", root: "/home/cave/.coven", message: OVERLAP_MESSAGE }, error: OVERLAP_MESSAGE } });
    } });
    await page.goto(`/?mode=chat#chat-${SESSION_ID}`, { waitUntil: "domcontentloaded" });
    const chat = page.getByTestId("chat-main");
    await chat.locator(".cave-composer-input").fill("original refused message");
    await chat.getByRole("button", { name: "Send message" }).click();
    await chat.getByRole("button", { name: "Open projects" }).click();
    await expect(page.locator(".projects-access")).toBeVisible({ timeout: 180_000 });
    await returnToChat(page);
    await expect(chat.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
    if (action === "reload") {
      await page.reload({ waitUntil: "domcontentloaded" });
    } else {
      if (action === "send") {
        await chat.locator(".cave-composer-input").fill("a newer message");
        await chat.getByRole("button", { name: "Send message" }).click();
        await expect.poll(() => attempts).toBe(2);
        await expect(chat.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
      } else {
        await chat.getByRole("button", { name: "Dismiss error", exact: true }).click();
      }
      // ⌘9 from the chat: Projects again, this time with nothing to carry.
      await page.keyboard.press("ControlOrMeta+9");
      await expect(page.locator(".projects-access")).toBeVisible();
      await returnToChat(page);
      await page.evaluate((sessionId) => window.dispatchEvent(new CustomEvent("cave:agents-open-session", { detail: { sessionId } })), SESSION_ID);
    }
    await expect(chat.locator(".cave-composer-input")).toBeVisible();
    await expect(chat.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
  });
}

test("Open projects preserves an unsent edit and retry data in main Chat", async ({ page, baseURL }) => {
  const sends: Record<string, unknown>[] = [];
  await setup(page, { send: (route) => {
    sends.push(route.request().postDataJSON());
    if (sends.length === 1) return route.fulfill({ status: 409, json: { ok: false, code: "scoped_write_unavailable", reason: "cave_private_state_overlap",
      overlap: { source: "project", root: "/home/cave/.coven", message: OVERLAP_MESSAGE }, error: OVERLAP_MESSAGE } });
    return route.fulfill({ contentType: "text/event-stream", body: [
      { kind: "session", sessionId: "side-created" },
      { kind: "assistant_chunk", text: "Retry finished." },
      { kind: "done", sessionId: "side-created", persistedTurnId: "retry-done" },
    ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") });
  } });
  await page.route("**/api/chat/conversation/side-created**", (route) => route.fulfill({ json: { ok: true, conversation: {
    activeLeafId: "retry-done", turns: [{ id: "retry-done", role: "assistant", parentId: null, text: "Retry finished.", createdAt: ISO }],
  } } }));
  // Stage a fresh main Chat with the fixture's acting familiar and project.
  // The newer edit must survive even when its debounced storage write is held.
  await page.addInitScript((projectRoot) => {
    if (!sessionStorage.getItem("private-state-retry-fixture")) {
      sessionStorage.setItem("private-state-retry-fixture", "1");
      sessionStorage.setItem("hold-main-draft-write", "1");
      sessionStorage.setItem("cave:pending-agents-new-chat", JSON.stringify({
        familiarId: "nova",
        projectRoot,
        initialControls: { permissionMode: "full" },
      }));
    }
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (sessionStorage.getItem("hold-main-draft-write") && key.includes(":scoped:") && value === "newer draft while fixing access") return;
      save.call(this, key, value);
    };
  }, PROJECTS[2].root);
  await page.context().addCookies([{ name: "cave_setup_suppressed", value: "1", url: new URL("/", baseURL).href }]);
  await page.addInitScript(() => localStorage.setItem("cave:setup:suppressed", "1"));
  await page.goto("/?mode=chat");
  const panel = page.getByTestId("chat-main");
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("cave:pending-agents-new-chat"))).toBeNull();
  await expect(panel.getByRole("textbox", { name: "Message" })).toBeVisible({ timeout: 45_000 });
  await panel.getByRole("textbox", { name: "Message" }).fill("resume the restyle");
  await panel.locator('input[type="file"]').setInputFiles({ name: "side.txt", mimeType: "text/plain", buffer: Buffer.from("side evidence") });
  await expect(panel.getByRole("button", { name: "Remove side.txt", exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Send message" }).click();

  const strip = panel.locator(".cave-chat-error-strip").filter({ hasText: OVERLAP_MESSAGE });
  await expect(strip).toBeVisible();
  expect(sends[0]).toMatchObject({ familiarId: "nova", projectRoot: PROJECTS[2].root, permissionMode: "full" });
  await panel.getByRole("textbox", { name: "Message" }).fill("newer draft while fixing access");
  await strip.getByRole("button", { name: "Open projects" }).click();
  await expect(page.locator(".projects-access")).toBeVisible({ timeout: 180_000 });
  const home = page.locator(".projects-access-card", { hasText: "Coven home" });
  await expect(home).toBeInViewport();
  await expect(home.locator(".projects-access-pill")).toHaveClass(/is-private-state/);
  await returnToChat(page);
  const main = page.getByTestId("chat-main");
  await expect(main.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  await expect(main.locator(".cave-composer-input")).toHaveValue("newer draft while fixing access");
  await page.evaluate(() => sessionStorage.removeItem("hold-main-draft-write"));
  await main.getByRole("button", { name: "Retry", exact: true }).click();
  await expect.poll(() => sends.length).toBe(2);
  expect(sends[1].attachments).toEqual(sends[0].attachments);
  expect(sends[1].prompt).toBe("resume the restyle");
  await expect(main.getByText("Retry finished.", { exact: true })).toBeVisible();
  await expect(main.locator(".cave-composer-input")).toHaveValue("newer draft while fixing access");
});


test("A long private-state refusal remains fully readable", async ({ page }, testInfo) => {
  const message = `Nova can write to Coven home (~/a-very-long-project-folder/${"nested/".repeat(16)}.coven) through ${Array.from({ length: 8 }, (_, i) => `Access group number ${i + 1}`).join(", ")}. That folder contains Cave’s private state. In Projects, change every listed grant to Read, then retry.`;
  await setup(page, { overlapMessage: message });
  await page.goto(`/?mode=chat#chat-${SESSION_ID}`, { waitUntil: "domcontentloaded" });
  const chat = page.getByTestId("chat-main");
  await chat.locator(".cave-composer-input").fill("resume the restyle");
  await chat.getByRole("button", { name: "Send message" }).click();
  const reason = chat.getByRole("alert").getByText(message);
  await expect(reason).toBeVisible();
  expect(await reason.evaluate((el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await expect(chat.getByRole("button", { name: "Open projects" })).toBeVisible();
  const screenshot = testInfo.outputPath("readable-private-state-refusal.png");
  await page.screenshot({ path: screenshot });
  await testInfo.attach("readable-private-state-refusal", { path: screenshot, contentType: "image/png" });
});

// With no room left, the transcript's own padding painted over the card's top
// and took presses meant for its title and its close button (#7205).
test("a cramped chat never draws the transcript over the failure card", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await setup(page, { overlapMessage: `${OVERLAP_MESSAGE} ${OVERLAP_MESSAGE}` });
  // First-run toasts land over the card for a few seconds; this is about the chat's own layout.
  await page.route("**/api/milestones**", (route) => route.fulfill({ json: { ok: true, awarded: [] } }));
  await page.route("**/api/inbox/daily-summary**", (route) => route.fulfill({ json: { ok: true, created: false, updated: false } }));
  await page.goto(`/?mode=chat#chat-${SESSION_ID}`, { waitUntil: "domcontentloaded" });
  const chat = page.getByTestId("chat-main");
  await chat.locator(".cave-composer-input").fill("resume the restyle");
  await chat.getByRole("button", { name: "Send message" }).click();
  const close = chat.getByRole("button", { name: "Dismiss error", exact: true });
  await expect(close).toBeVisible();
  for (const part of [chat.locator(".cave-chat-error-card__title"), close]) {
    await expect.poll(() => part.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + Math.min(8, box.width / 2), box.top + 2);
      return hit?.closest(".cave-chat-error-strip, .cave-chat-transcript")?.className.split(" ")[0] ?? "nothing";
    })).toBe("cave-chat-error-strip");
  }
  await close.click({ timeout: 5_000 });
  await expect(chat.locator(".cave-chat-error-strip")).toHaveCount(0);
});

// #7179 review: a sent command left "Check it, then send it" up, which invites
// a second send.
test("a restored command clears its notice once it is sent (#7104)", async ({ page }) => {
  const sends: Record<string, unknown>[] = [];
  await setup(page, { extraProjects: [NOTES], send: (route) => {
    sends.push(route.request().postDataJSON());
    if (sends.length === 1) return route.fulfill({ status: 409, json: { ok: false, code: "scoped_write_unavailable", reason: "cave_private_state_overlap",
      overlap: { source: "chat-folder", root: "/workspace/coven-cave", message: CHAT_FOLDER_MESSAGE }, error: CHAT_FOLDER_MESSAGE } });
    return route.fulfill({ contentType: "text/event-stream", body: `data: ${JSON.stringify({ kind: "done", sessionId: SESSION_ID })}\n\n` });
  } });
  await page.goto(`/?mode=chat#chat-${SESSION_ID}`, { waitUntil: "domcontentloaded" });
  const chat = page.getByTestId("chat-main");
  const input = chat.locator(".cave-composer-input");
  await expect(input).toBeVisible({ timeout: 45_000 });
  await input.fill("/diagram the login flow");
  await chat.getByRole("button", { name: "Send message" }).click();
  await chat.getByRole("button", { name: "Pick a project to run this chat in" }).click();
  await pickNotes(page);
  await expect(input).toHaveValue("/diagram the login flow");
  const notice = chat.getByText("Your message is back in the message box.", { exact: false });
  await expect(notice).toBeVisible();
  await chat.getByRole("button", { name: "Send message" }).click();
  await expect.poll(() => sends.length).toBe(2);
  await expect(notice).toHaveCount(0);
});
