import { expect, test, type Page } from "@playwright/test";
import { createOnboardingBootstrapState, ONBOARDING_BOOTSTRAP_BOUNDARIES } from "../src/lib/onboarding-bootstrap";
import { installCompletedFirstUse } from "./fixtures/first-use";

// #7104 part 2: every runtime's tool calls read as an action, its target and
// what really happened, the same while they stream and after a reload.

test.use({ serviceWorkers: "block" });

const ISO = "2026-10-18T12:00:00.000Z";
const RUN = "11111111-1111-4111-8111-111111111111";
const ATTEMPT = "22222222-2222-4222-8222-222222222222";
const ANSWER = "The notes are updated.";
const project = { id: "clarity-project", name: "Notes", root: "/tmp/clarity", access: "write", createdAt: ISO, updatedAt: ISO };

type Tool = { id: string; name: string; status: string; input: string; output?: string; durationMs: number; textOffset: number; activity: object };
const activity = (id: string, phase: string, sequence: number) => ({ schemaVersion: 1, runId: RUN, attemptId: ATTEMPT, callId: id, phase, source: "runtime-report",
  producer: { harness: "agy", version: null, protocol: null }, firstObservedAt: 3, updatedAt: 4, sequence,
  executionObservedAt: phase === "rejected" || phase === "unknown" ? null : 3, terminalObservedAt: phase === "running" || phase === "unknown" ? null : 4,
  authority: { binding: "unavailable", approval: "unavailable", effect: "unavailable" } });

// One turn that mixes the names and arguments different runtimes use.
const CALLS: Array<[id: string, name: string, input: object, status: string, output: string | undefined, durationMs: number]> = [
  ["read", "read_file", { target_file: "/tmp/clarity/notes.md" }, "ok", "First note", 240],
  ["run", "Bash", { command: "/bin/zsh -lc 'git status --short'" }, "ok", " M notes.md", 1_600],
  ["refused", "edit", { filePath: "/tmp/clarity/plan.md", oldString: "old plan", newString: "new plan" }, "rejected", "The user rejected permission to use this specific tool call.", 300],
  ["changed", "file_change", { changes: [{ path: "/tmp/clarity/a.md", kind: "update" }, { path: "/tmp/clarity/b.md", kind: "add" }] }, "ok", undefined, 500],
  ["lost", "run_command", { CommandLine: "pnpm test" }, "unknown", undefined, 900],
];
const TOOLS: Tool[] = CALLS.map(([id, name, input, status, output, durationMs], index) => ({
  id, name, status, input: JSON.stringify(input), ...(output === undefined ? {} : { output }), durationMs, textOffset: 0, activity: activity(id, status, index + 1),
}));
const ROWS = [
  "Read notes.md | Succeeded | 0.2s",
  "Run git status --short | Succeeded | 2s",
  "Edit plan.md | Rejected | 0.3s",
  "Edit 2 files | Succeeded | 0.5s",
  "Run pnpm test | No result reported | 0.9s",
];

async function open(page: Page, saved: Tool[] = TOOLS) {
  let complete = false;
  await page.context().addCookies([{ name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript(() => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:active-familiar", "nova");
    localStorage.setItem("cave:familiar:nova:last-surface", "chat");
    localStorage.setItem("cave:shell:nav-open", "0");
    localStorage.setItem("cave:shell:nav-open:source", "user");
    const original = window.fetch.bind(window);
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
    Object.assign(window, { clarityReady: false, clarityFrame(frame: { kind: string }) {
      controller!.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(frame)}\n\n`));
      if (frame.kind === "done") controller!.close();
    } });
    window.fetch = async (...args) => {
      const input = args[0];
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (new URL(url, location.href).pathname !== "/api/chat/send") return original(...args);
      return new Response(new ReadableStream<Uint8Array>({ start(value) { controller = value; Object.assign(window, { clarityReady: true }); } }), { headers: { "content-type": "text/event-stream" } });
    };
  });
  await page.context().routeWebSocket((url) => url.pathname !== "/_next/hmr", (socket) => socket.close());
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const bootstrap = createOnboardingBootstrapState(true);
    let payload: object = { ok: true };
    if (path === "/api/onboarding/bootstrap") payload = { ...bootstrap, ok: true, complete: true, needsSetup: false, status: "complete", stages: bootstrap.stages.map((stage) => ({ ...stage, status: "complete" })), boundaries: ONBOARDING_BOOTSTRAP_BOUNDARIES };
    else if (path === "/api/onboarding/status") payload = { ok: true, complete: true, steps: {}, tools: [] };
    else if (path === "/api/familiars") payload = { ok: true, familiars: [{ id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", harness: "agy", icon: "ph:sparkle-fill" }] };
    else if (path === "/api/projects") payload = { ok: true, projects: [project] };
    else if (path === "/api/queue/project") payload = { ok: true, projectId: project.id, project };
    else if (path === "/api/daemon/connection") payload = { ok: true, running: true, connected: true, target: { mode: "local" } };
    else if (path === "/api/inbox") payload = { ok: true, items: [] };
    else if (path === "/api/board") payload = { ok: true, cards: [] };
    else if (path === "/api/memory") payload = { ok: true, entries: [] };
    else if (path === "/api/sessions/list") payload = { ok: true, sessions: [{ id: "clarity-7104", title: "Update the notes", status: "completed", origin: "chat", project_root: project.root, harness: "agy", familiarId: "nova", exit_code: 0, archived_at: null, created_at: ISO, updated_at: ISO }] };
    else if (path.startsWith("/api/chat/conversation/")) payload = { ok: true, context: { task: null, github: [] }, conversation: { familiarId: "nova", activeLeafId: "answer", createdAt: ISO, turns: [
      { id: "request", parentId: null, role: "user", text: "Update the notes", createdAt: ISO },
      { id: "answer", parentId: "request", role: "assistant", text: complete ? ANSWER : "Ready.", createdAt: ISO, lifecycle: "complete", ...(complete ? { tools: saved } : {}) },
    ] } };
    await route.fulfill({ json: payload });
  });
  await installCompletedFirstUse(page, { project, familiarIds: ["nova"], actingFamiliarId: "nova", permissionMode: "full", harness: "agy" });
  await page.goto("/?mode=chat#chat-clarity-7104", { waitUntil: "domcontentloaded" });
  const main = page.getByTestId("chat-main");
  await expect(main.getByText("Ready.", { exact: true })).toBeVisible({ timeout: 45_000 });
  return { main, finish: () => { complete = true; } };
}

async function emit(page: Page, frame: object) {
  await expect.poll(() => page.evaluate(() => (window as unknown as { clarityReady: boolean }).clarityReady)).toBe(true);
  await page.evaluate((value) => (window as unknown as { clarityFrame(frame: object): void }).clarityFrame(value), frame);
}

/** Each call's row as a reader sees it: action and target, status, duration. */
const rows = (page: Page) => page.getByTestId("chat-main").locator(".cave-tool-block").evaluateAll((cards) => cards.map((card) => {
  const text = (selector: string) => card.querySelector(selector)?.textContent?.trim() ?? "";
  const title = text(".cave-edit-card__title") || [text(".cave-tool-name"), text(".cave-tool-target")].filter(Boolean).join(" ");
  const status = card.querySelector(".cave-tool-status");
  return [title, status?.textContent?.trim() ?? "", status?.nextElementSibling?.textContent?.trim() ?? ""].join(" | ");
}));

test("tool calls say what was done and what happened, live and after a reload", async ({ page }) => {
  const { main, finish } = await open(page);
  await main.getByRole("textbox", { name: "Message", exact: true }).fill("Update the notes");
  await main.getByRole("button", { name: "Send message", exact: true }).click();
  await emit(page, { kind: "tool_use", ...TOOLS[0], status: "running", output: undefined, durationMs: undefined, activity: activity("read", "running", 1) });
  await expect(main.locator(".cave-tool-block").first()).toContainText("Read notes.md");
  await expect(main.getByRole("button", { name: "Agent activity", exact: true })).toHaveAccessibleDescription(/Read \/tmp\/clarity\/notes\.md/);
  for (const tool of TOOLS) await emit(page, { kind: "tool_use", ...tool });
  await expect.poll(() => rows(page)).toEqual(ROWS);
  await emit(page, { kind: "assistant_chunk", text: ANSWER });
  finish();
  await emit(page, { kind: "done", sessionId: "clarity-7104" });
  await expect(main.getByText(ANSWER, { exact: true })).toBeVisible();
  await expect.poll(() => rows(page)).toEqual(ROWS);
  await page.reload();
  await expect(main.getByText(ANSWER, { exact: true })).toBeVisible({ timeout: 45_000 });
  await expect.poll(() => rows(page)).toEqual(ROWS);

  // A refused edit is a proposal: no line counts, no Undo, no success.
  const refused = main.locator(".cave-tool-block").nth(2);
  await expect(refused.locator(".cave-edit-card__stat")).toHaveCount(0);
  await expect(refused.getByRole("button", { name: /Undo/ })).toHaveCount(0);
  await refused.locator(".ui-disclosure__trigger").first().click();
  await expect(refused.getByText("Proposed changes", { exact: true })).toBeVisible();
  await refused.getByRole("button", { name: "Details" }).click();
  await expect(refused.getByText("Tool name: edit")).toBeVisible();

  // Fields first; the raw JSON is one switch away.
  const run = main.locator(".cave-tool-block").nth(1);
  await run.locator(".ui-disclosure__trigger").first().click();
  await run.getByRole("button", { name: "Details" }).click();
  await expect(run.getByText("Tool name: Bash")).toBeVisible();
  await expect(run.getByText('"command":')).toHaveCount(0);
  await run.getByRole("button", { name: "Raw", exact: true }).click();
  await expect(run.locator(".tool-card")).toContainText('"command"');

  // When Cave can't know, it says so.
  const lost = main.locator(".cave-tool-block").nth(4);
  await lost.locator(".ui-disclosure__trigger").first().click();
  await expect(lost.getByText("Cave can't tell whether this ran", { exact: false })).toBeVisible();

  // One frame per card: its row draws no second box inside it.
  for (const color of await main.locator(".cave-tool-block > .ui-disclosure__header > .ui-disclosure__trigger").evaluateAll((els) => els.map((el) => getComputedStyle(el).borderTopColor))) {
    expect(color).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
  }

  // Nothing spills sideways, and a phone's controls are big enough to tap.
  for (const card of await main.locator(".cave-tool-block").all()) {
    expect(await card.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  }
  await expect(main.getByRole("button", { name: "Open a.md", exact: true }), "a change to two files opens neither alone").toHaveCount(0);
  const openFile = main.getByRole("button", { name: "Open notes.md", exact: true });
  await expect(openFile).toBeVisible();
  const box = (await openFile.boundingBox())!;
  const least = await page.evaluate(() => matchMedia("(max-width: 767px), (pointer: coarse)").matches) ? 44 : 24;
  expect(box.width).toBeGreaterThanOrEqual(least);
  expect(box.height).toBeGreaterThanOrEqual(least);
});

// #7227 review: a shortened edit across files dropped the files it can't list.
test("a saved edit counts the files it no longer lists", async ({ page }) => {
  const change = (id: string, input: object, index: number): Tool => ({ id, name: "file_change", status: "ok", input: JSON.stringify(input), durationMs: 500, textOffset: 0, activity: activity(id, "ok", index) });
  const { main, finish } = await open(page, [
    change("gone", { changes: [{ path: "/tmp/clarity/old.md", kind: "delete" }] }, 1),
    change("many", { changes: [{ path: "/tmp/clarity/a.md", kind: "update" }], filesNotKept: { count: 11, kinds: ["update"], diff: "" } }, 2),
    change("diff", { changes: [{ path: "/tmp/clarity/a.md", kind: "update", diff: "-old\n+new" }], filesNotKept: { count: 2, kinds: ["update"], diff: "-… 4 more lines not kept\n+… 6 more lines not kept" } }, 3),
  ]);
  finish();
  await page.reload();
  await expect(main.getByText(ANSWER, { exact: true })).toBeVisible({ timeout: 45_000 });
  await expect.poll(() => rows(page)).toEqual(["Delete old.md | Succeeded | 0.5s", "Edit 12 files | Succeeded | 0.5s", "Edit 3 files | Succeeded | 0.5s"]);
  await expect(main.locator(".cave-edit-card__stat")).toHaveText("+7 −5");
  await expect(main.getByRole("button", { name: "Open a.md", exact: true }), "a change to 12 files opens none alone").toHaveCount(0);
  await expect(main.getByRole("button", { name: /Undo/ })).toHaveCount(0);
});

// #7260: an open card answers "what came back?" first, in words.
test("a connected tool's reply reads as its sentence, on the closed row and first in the card", async ({ page }) => {
  const { main, finish } = await open(page, [{
    id: "reply", name: "cua_repl:js", status: "ok", durationMs: 100, textOffset: 0, activity: activity("reply", "ok", 1),
    input: JSON.stringify({ completion_summary: "Confirmed GitHub connectivity remains blocked", url: "https://example.com/a", labels: ["network"], notify: true }),
    output: JSON.stringify({ content: [{ type: "text", text: "Completion summary received." }], _meta: "[withheld provider state]" }),
  }]);
  finish();
  await page.reload();
  await expect(main.getByText(ANSWER, { exact: true })).toBeVisible({ timeout: 45_000 });
  await expect.poll(() => rows(page)).toEqual(["Use Cua repl js | Succeeded | 0.1s"]);
  const card = main.locator(".cave-tool-block").first();
  const preview = card.locator(".cave-tool-preview");
  await expect(preview).toHaveText("Completion summary received.");
  await card.locator(".ui-disclosure__trigger").first().click();
  await expect(preview).toBeHidden();

  const result = card.getByRole("region", { name: "Result" });
  await expect(result.getByText("Completion summary received.", { exact: true })).toBeVisible();
  const request = card.getByRole("region", { name: "Request" });
  await expect(request.getByRole("button", { name: "https://example.com/a" })).toBeVisible();
  // Both are measured in one step: an opened card scrolls the chat a frame later.
  const [resultTop, requestTop] = await card.evaluate((node) =>
    ["Result", "Request"].map((name) => node.querySelector(`section[aria-label="${name}"]`)!.getBoundingClientRect().top));
  expect(resultTop).toBeLessThan(requestTop!);
  await expect(card.locator(".cave-code-wrap")).toHaveCount(0);
  await expect(card.getByText("withheld", { exact: false })).toHaveCount(0);
  await card.getByRole("button", { name: "Raw", exact: true }).click();
  await expect(card).toContainText("[withheld provider state]");
  expect(await card.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
});

test("a card keeps its long lines and its switch inside its frame on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { main, finish } = await open(page, [{
    id: "push", name: "Bash", status: "error", durationMs: 900, textOffset: 0, activity: activity("push", "error", 1),
    input: JSON.stringify({ command: "git push origin feature" }),
    output: "Exit code 128\nfatal: unable to access 'https://github.com/OpenCoven/coven-cave.git/': Could not resolve host: github.com",
  }]);
  finish();
  await page.reload();
  await expect(main.getByText(ANSWER, { exact: true })).toBeVisible({ timeout: 45_000 });
  await expect.poll(() => rows(page)).toHaveLength(1);
  const card = main.locator(".cave-tool-block").first();
  await expect(card.locator(".cave-tool-preview")).toContainText("fatal: unable to access");
  await card.locator(".ui-disclosure__trigger").first().click();
  const body = card.locator(".tool-card");
  const code = body.locator(".cave-code-wrap").first();
  await expect(code).toContainText("Could not resolve host");
  const frame = (await body.boundingBox())!;
  const box = (await code.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width + 1);
  // The error wraps instead of hiding its reason off to the side.
  expect(await code.locator("pre").evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  const readable = (await body.getByRole("button", { name: "Readable", exact: true }).boundingBox())!;
  const raw = (await body.getByRole("button", { name: "Raw", exact: true }).boundingBox())!;
  expect(Math.abs(readable.y - raw.y)).toBeLessThanOrEqual(1);
  expect(raw.x + raw.width).toBeLessThanOrEqual(frame.x + frame.width + 1);
});

// #7260 part 2: a result takes the form its data suits, on a wide card and a phone.
test("commands, records, files and pictures each get their own form", async ({ page }) => {
  const log = [...Array.from({ length: 40 }, (_, index) => `step ${index}`), "src/a.ts(3,1): error TS2322: wrong type", ...Array.from({ length: 25 }, (_, index) => `  at frame ${index}`)].join("\n");
  const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const { main, finish } = await open(page, [
    { id: "log", name: "bash", status: "ok", durationMs: 900, textOffset: 0, activity: activity("log", "ok", 1), input: JSON.stringify({ command: "pnpm typecheck" }), output: `${log}\n<shellId: 4 completed with exit code 2>` },
    { id: "rows", name: "mcp__github__list_issues", status: "ok", durationMs: 90, textOffset: 0, activity: activity("rows", "ok", 2), input: JSON.stringify({ state: "open" }), output: JSON.stringify([{ number: 1, title: "First", url: "https://example.com/1" }, { number: 2, title: "Second" }]) },
    { id: "mixed", name: "docs:find", status: "ok", durationMs: 90, textOffset: 0, activity: activity("mixed", "ok", 3), input: JSON.stringify({ query: "launch" }), output: JSON.stringify({ content: [{ type: "resource_link", uri: "https://example.com/plan", name: "Launch plan" }, { type: "image", data: pixel, mimeType: "image/png" }] }) },
  ]);
  finish();
  await page.reload();
  await expect(main.getByText(ANSWER, { exact: true })).toBeVisible({ timeout: 45_000 });
  await expect.poll(() => rows(page)).toHaveLength(3);
  const card = (text: string) => main.locator(".cave-tool-block").filter({ has: page.locator(".cave-tool-summary, .ui-disclosure__trigger", { hasText: text }) }).first();
  const openCard = async (text: string) => { const found = card(text); await found.locator(":scope > .ui-disclosure__header > button.ui-disclosure__trigger").click(); return found.locator(".tool-card"); };

  // The runtime called this a success; its exit code says otherwise.
  await expect(card("pnpm typecheck").locator(".cave-tool-preview")).toContainText("error TS2322");
  const before = await main.evaluate(() => window.scrollY);
  const terminal = await openCard("pnpm typecheck");
  await expect(terminal.getByText("Exit code 2")).toBeVisible();
  await expect(terminal.locator(".tool-card__error")).toHaveText("src/a.ts(3,1): error TS2322: wrong type");
  const wrap = terminal.locator(".cave-code-wrap");
  const line = wrap.locator('.cave-line[data-line="41"]');
  await expect(line).toBeVisible();
  // The log opens at its error, and only the log scrolls.
  await expect.poll(async () => { const [a, b] = [(await wrap.boundingBox())!, (await line.boundingBox())!]; return b.y >= a.y && b.y + b.height <= a.y + a.height; }).toBe(true);
  expect(await wrap.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  expect(await main.evaluate(() => window.scrollY)).toBe(before);

  const records = await openCard("list issues");
  await expect(records.getByRole("columnheader")).toHaveText(["Number", "Title", "URL"]);
  await expect(records.getByRole("row")).toHaveCount(3);

  const mixed = await openCard("find");
  await expect(mixed.getByRole("button", { name: "https://example.com/plan" })).toBeVisible();
  await expect(mixed.getByRole("img", { name: "Image the tool returned" })).toBeVisible();

  // On a phone each record stacks, and nothing runs past the card.
  await page.setViewportSize({ width: 390, height: 844 });
  const cell = main.locator(".tool-card").getByRole("cell").filter({ hasText: "First" });
  await expect(cell).toBeVisible();
  expect(await cell.evaluate((node) => getComputedStyle(node, "::before").content)).toContain("Title");
  for (const body of await main.locator(".tool-card").all()) expect(await body.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
});
