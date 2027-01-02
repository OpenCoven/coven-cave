import { expect, test, type Browser, type BrowserContext, type Locator, type Page, type Route } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  createOnboardingBootstrapState,
  ONBOARDING_BOOTSTRAP_BOUNDARIES,
  type OnboardingBootstrapState,
} from "../src/lib/onboarding-bootstrap";
import { completedFirstUsePayload } from "./fixtures/first-use";
import {
  clsOf, gradeJourney, interactionsFrom, JOURNEY_BUDGETS, JOURNEY_PERFORMANCE_PROFILE as profile, longTaskSummary, summariseJourney,
  type EventEntry, type JourneyName, type JourneyTrial, type LongTaskEntry, type ShiftEntry, type ViewportName,
} from "./fixtures/journey-performance";
import { SHELL_BOOT_PERFORMANCE_PROFILE } from "./fixtures/shell-boot-performance";

// Core journeys (#6868). Each test runs one journey at one viewport for
// `profile.trials` fresh pages in one primed production context, against
// daemon-less synthetic data. Sends are answered in the page by a scripted
// event stream, so the renderer's own cost is what gets measured.

test.skip(process.env.CAVE_JOURNEY_PERFORMANCE !== "1", "Run pnpm performance:journeys");

// The default renderer is Chromium's full headless mode with the machine's
// GPU, which is how a desktop Cave composites. The headless shell composites
// in software (SwiftShader), where large backdrop-filter surfaces cost five
// times the interaction latency they cost on a GPU; that is a separate
// question for machines without GPU compositing, asked with --renderer
// software. Each report records the renderer it actually got.
const renderer = process.env.CAVE_JOURNEY_RENDERER === "software" ? "software" : "gpu";
// --media reduced-transparency asks every page for `prefers-reduced-transparency:
// reduce` through the DevTools protocol; Playwright's emulateMedia has no option for it.
const media = process.env.CAVE_JOURNEY_MEDIA === "reduced-transparency" ? "reduced-transparency" : null;
// Budgets belong to the hosted lane's renderer and default media. --record
// measures without grading, for seeding them; every other run is reported only.
const graded = renderer === "software" && media === null && process.env.CAVE_JOURNEY_RECORD !== "1";

async function newJourneyPage(context: BrowserContext) {
  const page = await context.newPage();
  if (media === "reduced-transparency") {
    const session = await context.newCDPSession(page);
    await session.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "reduce" }] });
  }
  return page;
}
if (renderer === "gpu") {
  test.use({ channel: "chromium", launchOptions: { args: ["--enable-gpu", "--ignore-gpu-blocklist", ...(process.platform === "darwin" ? ["--use-angle=metal"] : [])] } });
}

type Probe = {
  events: EventEntry[];
  longTasks: LongTaskEntry[];
  shifts: ShiftEntry[];
  interactiveMs: number | null;
  sends: number;
  cancelled: number;
  next: Array<{ frames: string[]; batch: number; delayMs: number }>;
};

declare global {
  interface Window { __journey: Probe }
}

const now = new Date().toISOString();
const initialBootstrap = createOnboardingBootstrapState(true);
const completedBootstrap: OnboardingBootstrapState = {
  ...initialBootstrap, complete: true, needsSetup: false, status: "complete",
  stages: initialBootstrap.stages.map((stage) => ({ ...stage, status: "complete", detail: "Ready in the journey fixture." })),
};
const familiars = [
  { id: "cody", display_name: "Cody", role: "Code Familiar", status: "active", icon: "ph:code", harness: "codex" },
  { id: "sage", display_name: "Sage", role: "Research Familiar", status: "active", icon: "ph:book-open", harness: "codex" },
];
const projects = [
  { id: "alpha", name: "Journey alpha", root: "/journey/alpha", rootRealpath: "/journey/alpha", access: "write", workspaceFamiliarIds: ["cody"], createdAt: now, updatedAt: now },
  { id: "beta", name: "Journey beta", root: "/journey/beta", rootRealpath: "/journey/beta", access: "write", workspaceFamiliarIds: ["cody"], createdAt: now, updatedAt: now },
];
const grants = projects.map((project) => ({ familiarId: "cody", projectId: project.id, access: "write" }));
const THREADS = ["A", "B", "C"] as const;
const TURNS = 400;
const sessions = THREADS.map((letter, index) => ({
  id: `journey-${letter.toLowerCase()}`, familiarId: "cody", project_root: "/journey/alpha", title: `Journey thread ${letter}`,
  status: "completed", origin: "chat", harness: "codex", exit_code: 0, archived_at: null,
  created_at: now, updated_at: new Date(Date.parse(now) - index * 60_000).toISOString(),
  attention: { state: "none", since: null, reason: null }, hasLocalConversation: true,
}));

/** A transcript that looks like real work: prose, lists and a code block every tenth reply. */
function transcript(id: string, length: number) {
  return Array.from({ length }, (_, index) => {
    const assistant = index % 2 === 1;
    const text = !assistant
      ? `${id} question ${index}: can you check the session rail and tell me what changed?`
      : index % 20 === 19
        ? `Here is the change for ${id} turn ${index}.\n\n\`\`\`ts\nexport function rail(index: number) {\n  return index * ${index};\n}\n\`\`\`\n\n- One point\n- Another point with **emphasis**`
        : `${id} reply ${index}. The rail renders each thread once and the composer keeps its draft. ${"Context sentence. ".repeat(6)}`;
    return { id: `${id}-${index}`, parentId: index ? `${id}-${index - 1}` : null, role: assistant ? "assistant" : "user", text, createdAt: now };
  });
}

function frame(record: object) {
  return `data: ${JSON.stringify(record)}\n\n`;
}

function toolActivity(id: string, status: string, sequence: number) {
  return { schemaVersion: 1, runId: "journey-run", attemptId: "journey-attempt", callId: id, phase: status, source: "runtime-report",
    producer: { harness: "codex", version: null, protocol: null }, firstObservedAt: 1, updatedAt: 2, sequence,
    executionObservedAt: 1, terminalObservedAt: status === "running" ? null : 2,
    authority: { binding: "unavailable", approval: "unavailable", effect: "unavailable" } };
}

/** A reply: optional tool calls, then `chunks` pieces of prose ending in `marker`. */
function reply(sessionId: string, { chunks = 20, tools = 0, marker = "JOURNEY-REPLY-END", error = false } = {}) {
  const frames = [frame({ kind: "session", sessionId })];
  for (let index = 0; index < tools; index++) {
    const id = `tool-${index}`;
    const base = { id, name: index % 2 ? "Bash" : "Read", input: JSON.stringify({ file_path: `/journey/alpha/file-${index}.ts` }), textOffset: 0 };
    frames.push(frame({ kind: "tool_use", ...base, status: "running", activity: toolActivity(id, "running", index + 1) }));
    frames.push(frame({ kind: "tool_use", ...base, status: "ok", output: `Read ${index}: ${"line of output ".repeat(20)}`, activity: toolActivity(id, "ok", index + 1) }));
  }
  for (let index = 0; index < chunks; index++) {
    frames.push(frame({ kind: "assistant_chunk", text: index % 10 === 9 ? `word${index}\n\n` : `word${index} ` }));
  }
  if (error) {
    frames.push(frame({ kind: "error", message: "The journey provider disconnected." }));
    frames.push(frame({ kind: "done", sessionId, isError: true }));
  } else {
    frames.push(frame({ kind: "assistant_chunk", text: marker }));
    frames.push(frame({ kind: "done", sessionId }));
  }
  return frames;
}

type Counters = { daemonRunning: boolean; counting: boolean; apiRequests: string[] };

async function routeJourneys(context: BrowserContext, baseURL: string, state: Counters) {
  await context.addCookies([{ name: "cave_onboarding_dismissed", value: "1", domain: "127.0.0.1", path: "/" }]);
  await context.addInitScript(({ draftNamespaces, threshold }) => {
    localStorage.setItem("cave:onboarding:dismissed", "1");
    localStorage.setItem("cave:first-use:suppressed", "1");
    localStorage.setItem("cave:active-familiar", "cody");
    localStorage.setItem("cave:familiar:cody:last-surface", "chat");
    localStorage.setItem("cave:shell:nav-open", "1");
    localStorage.setItem("cave:workspace:project-scope:v1", "null");
    localStorage.setItem("cave:chat-composer-controls:v1", JSON.stringify({ permissionMode: "full" }));
    // Projects reopens the last project it showed; every trial starts at its index.
    localStorage.removeItem("cave:projects:route");
    for (const key of Object.keys(localStorage)) {
      if (draftNamespaces.some((namespace) => key === namespace || key.startsWith(`${namespace}:`))) localStorage.removeItem(key);
    }
    const probe: Probe = { events: [], longTasks: [], shifts: [], interactiveMs: null, sends: 0, cancelled: 0, next: [] };
    window.__journey = probe;
    const describe = (node: Node | null) => {
      if (!(node instanceof Element)) return "";
      const label = node.getAttribute("aria-label") ?? node.getAttribute("data-testid") ?? "";
      const cls = typeof node.className === "string" ? node.className.split(" ").filter(Boolean).slice(0, 2).join(".") : "";
      return `${node.tagName.toLowerCase()}${cls ? `.${cls}` : ""}${label ? `[${label}]` : ""}`.slice(0, 120);
    };
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as PerformanceEventTiming[]) {
          probe.events.push({
            name: entry.name, interactionId: entry.interactionId ?? 0, start: entry.startTime, duration: entry.duration,
            inputDelay: entry.processingStart - entry.startTime, processing: entry.processingEnd - entry.processingStart,
            presentation: entry.startTime + entry.duration - entry.processingEnd, target: describe(entry.target),
          });
        }
      }).observe({ type: "event", durationThreshold: threshold, buffered: true } as PerformanceObserverInit);
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) probe.longTasks.push({ start: entry.startTime, duration: entry.duration });
      }).observe({ type: "longtask", buffered: true });
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as Array<PerformanceEntry & { value: number; hadRecentInput: boolean; sources?: Array<{ node: Node | null }> }>) {
          probe.shifts.push({
            start: entry.startTime, value: entry.value, hadRecentInput: entry.hadRecentInput,
            sources: (entry.sources ?? []).map((source) => describe(source.node)).filter(Boolean),
          });
        }
      }).observe({ type: "layout-shift", buffered: true });
    } catch { /* a browser without these entry types leaves the lists empty */ }
    const check = () => {
      // Desktop opens on the Chat composer; phones open on the chat list.
      const textarea = document.querySelector<HTMLTextAreaElement>('[data-testid="chat-main"] textarea[aria-label="Message"]');
      const list = document.querySelector('input[aria-label="Filter sessions"]');
      if ((textarea && !textarea.readOnly && !textarea.disabled) || list) { probe.interactiveMs = performance.now(); return; }
      requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.pathname !== "/api/chat/send") return originalFetch(input, init);
      probe.sends += 1;
      const script = probe.next.shift();
      if (!script) return new Response(JSON.stringify({ ok: false, error: "No scripted reply" }), { status: 500 });
      const encoder = new TextEncoder();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let position = 0;
      const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          const emit = () => {
            const end = Math.min(script.frames.length, position + script.batch);
            controller.enqueue(encoder.encode(script.frames.slice(position, end).join("")));
            position = end;
            if (position >= script.frames.length) controller.close();
            else timer = setTimeout(emit, script.delayMs);
          };
          signal?.addEventListener("abort", () => {
            probe.cancelled += 1;
            clearTimeout(timer);
            try { controller.error(new DOMException("Aborted", "AbortError")); } catch { /* already closed */ }
          });
          timer = setTimeout(emit, 0);
        },
        cancel() { probe.cancelled += 1; clearTimeout(timer); },
      });
      return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
    };
  }, { draftNamespaces: [...SHELL_BOOT_PERFORMANCE_PROFILE.composerDraftNamespaces], threshold: profile.eventDurationThresholdMs });
  await context.routeWebSocket(() => true, (socket) => socket.close());
  await context.route("**/*", (route) => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  const transcripts = new Map(sessions.map((session) => [session.id, transcript(session.id, TURNS)]));
  await context.route("**/api/**", async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== baseURL) return route.abort();
    if (state.counting) state.apiRequests.push(`${request.method()} ${url.pathname}`);
    if (url.pathname === "/api/inbox/stream") return route.fulfill({ status: 204 });
    // No backdrop image, for the app or any familiar: a JSON 200 here reads as an
    // uploaded photo and turns on the photo-mode glass, which is not the default look.
    if (url.pathname === "/api/preferences/backdrop" || /^\/api\/familiars\/[^/]+\/backdrop$/.test(url.pathname)) {
      return route.fulfill({ status: 204 });
    }
    if (request.method() !== "GET") return route.fulfill({ json: { ok: true } });
    let payload: object = { ok: true };
    const pathname = url.pathname;
    if (pathname === "/api/onboarding/bootstrap") payload = { ok: true, ...completedBootstrap, boundaries: ONBOARDING_BOOTSTRAP_BOUNDARIES };
    else if (pathname === "/api/onboarding/status") payload = { ok: true, complete: true, steps: {}, tools: [] };
    else if (pathname === "/api/familiars") payload = { ok: true, familiars: familiars.map((familiar) => ({ ...familiar, projectAccess: "write" })) };
    else if (pathname === "/api/projects") payload = { ok: true, projects };
    else if (pathname.startsWith("/api/project-grants")) payload = { ok: true, grants, accessGroups: [], supremeFamiliarId: null, audit: [], privateStateProjectIds: [] };
    else if (pathname === "/api/sessions/list") payload = { ok: true, sessions };
    else if (pathname === "/api/queue/project") payload = { ok: true, projectId: "alpha", project: projects[0] };
    else if (pathname === "/api/daemon/connection") payload = state.daemonRunning
      ? { ok: true, connected: true, running: true, target: { mode: "local" } }
      : { ok: true, connected: false, running: false, target: { mode: "local" } };
    else if (pathname === "/api/memory") payload = { ok: true, entries: [] };
    else if (pathname === "/api/board") payload = { ok: true, cards: [] };
    else if (pathname === "/api/inbox") payload = { ok: true, items: [] };
    else if (pathname === "/api/github/tasks") payload = { ok: true, tasks: [] };
    else if (pathname === "/api/chat/search") payload = { ok: true, hits: [] };
    else if (pathname.startsWith("/api/chat/conversation/")) {
      const id = decodeURIComponent(pathname.split("/").at(-1)!);
      const turns = transcripts.get(id) ?? [
        { id: `${id}-0`, parentId: null, role: "user", text: "Journey message", createdAt: now },
        { id: `${id}-1`, parentId: `${id}-0`, role: "assistant", text: "JOURNEY-REPLY-END", createdAt: now },
      ];
      payload = { ok: true, conversation: { id, familiarId: "cody", turns, activeLeafId: turns.at(-1)!.id }, context: null };
    }
    await route.fulfill({ json: payload });
  });
  // Registered after the catch-all so they take precedence over it.
  const firstUse = completedFirstUsePayload({ project: projects[0], familiarIds: ["cody"], actingFamiliarId: "cody", permissionMode: "full" });
  await context.route("**/api/onboarding/journey**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const familiarId = params.get("runtimeFamiliarId");
    if (familiarId) return route.fulfill({ json: { ok: true, runtime: { familiarId, harness: "codex", transport: "local", state: "ready" } } });
    return route.fulfill({ json: { ok: true, ...firstUse } });
  });
}

// ---------------------------------------------------------------- helpers

const chatMain = (page: Page) => page.getByTestId("chat-main");
const composer = (page: Page) => chatMain(page).getByRole("textbox", { name: "Message", exact: true });
const replyMarker = (page: Page, marker = "JOURNEY-REPLY-END") =>
  chatMain(page).locator(".cave-bubble-assistant").last().getByText(marker);

/** A thread in the chat list: the rail on desktop, the Chats list on phones. */
/**
 * The row a tap actually reaches. On phones the navigation drawer can open over
 * the chat list, and both lists stay "visible" to Playwright, so prefer the
 * drawer's row when it is showing; the chat list's row underneath would only
 * take the drawer's click.
 */
async function threadRow(page: Page, letter: string): Promise<Locator> {
  const drawerRow = page.locator(".cnav__thread-main", { hasText: `Journey thread ${letter}` }).filter({ visible: true });
  if (await drawerRow.count()) return drawerRow.first();
  return page.locator(".chat-surface").getByRole("button", { name: new RegExp(`Journey thread ${letter}`) })
    .filter({ visible: true }).first();
}

async function lastTurnOf(page: Page, letter: string) {
  await expect(chatMain(page).locator(`[data-turn-id="journey-${letter.toLowerCase()}-${TURNS - 1}"]`)).toBeAttached({ timeout: 30_000 });
}

async function script(page: Page, frames: string[], batch = 4, delayMs = 16) {
  await page.evaluate(({ frames, batch, delayMs }) => { window.__journey.next.push({ frames, batch, delayMs }); }, { frames, batch, delayMs });
}

type Run = {
  page: Page;
  step: <T>(action: () => Promise<T>) => Promise<T>;
  mark: (name: string) => Promise<() => Promise<void>>;
  state: Counters;
  viewport: ViewportName;
};

const chatList = (page: Page) => page.getByRole("searchbox", { name: "Filter sessions" }).filter({ visible: true }).first();

/** Chat is ready: its composer on desktop, its chat list on phones. */
async function readyChat(page: Page) {
  await page.goto("/?mode=chat");
  await expect(composer(page).or(chatList(page)).first()).toBeVisible({ timeout: 60_000 });
}

/** Phones open Chat on the list; a new message starts from New session. */
async function ensureComposer(run: Run) {
  if (await composer(run.page).isVisible()) return;
  await run.step(() => run.page.getByRole("button", { name: "New session", exact: true }).filter({ visible: true }).first().click());
  await expect(composer(run.page)).toBeEditable();
}

/** Open a thread from wherever the chat list lives at this viewport. */
async function openThread(run: Run, letter: string) {
  const { page } = run;
  if (!(await (await threadRow(page, letter)).isVisible())) {
    // Phones show one thread at a time; the list is behind Show chat list.
    await run.step(() => page.getByRole("button", { name: "Show chat list", exact: true }).filter({ visible: true }).first().click());
  }
  await run.step(async () => (await threadRow(page, letter)).click());
  await lastTurnOf(page, letter);
}

/** The Settings entry a person would reach for once search has not found it. */
function settingsEntry(page: Page) {
  return page.getByRole("link", { name: "Settings", exact: true })
    .or(page.getByRole("button", { name: "Settings", exact: true })).filter({ visible: true }).first();
}

function settingsPage(page: Page) {
  return page.getByRole("searchbox", { name: /settings/i }).or(page.getByRole("textbox", { name: /search settings/i }))
    .filter({ visible: true }).first();
}

async function send(run: Run, text: string) {
  await ensureComposer(run);
  await run.step(() => composer(run.page).fill(text));
  await run.step(() => composer(run.page).press("Enter"));
}

// --------------------------------------------------------------- journeys

const JOURNEYS: Record<JourneyName, { prepare?: (run: Run) => Promise<void>; run: (run: Run) => Promise<void> }> = {
  // Cold launch (a fresh page in a primed context) to a reply on screen.
  "launch-to-first-message": {
    run: async (run) => {
      const { page } = run;
      await script(page, reply("journey-new", { chunks: 20 }));
      await send(run, "Hello Cody, what changed today?");
      await expect(replyMarker(page)).toBeVisible({ timeout: 30_000 });
    },
  },
  // Resume a long chat, send, and keep typing while a reply with tool activity streams.
  "type-while-streaming": {
    prepare: async (run) => { await openThread(run, "A"); },
    run: async (run) => {
      const { page } = run;
      await script(page, reply("journey-a", { chunks: 400, tools: 8 }), 3, 16);
      await send(run, "Continue from here and check the rail.");
      const draft = "Keep this follow-up draft while the reply streams";
      await run.step(() => composer(page).pressSequentially(draft, { delay: 40 }));
      await expect(replyMarker(page)).toBeVisible({ timeout: 60_000 });
      await expect(composer(page)).toHaveValue(draft);
    },
  },
  // A → B → C → A, each switch timed to its last turn on screen.
  "switch-chats": {
    prepare: async (run) => { await openThread(run, "A"); },
    run: async (run) => {
      for (const letter of ["B", "C", "A"]) {
        const done = await run.mark(`switch-to-${letter}`);
        await openThread(run, letter);
        await done();
      }
    },
  },
  // From Chat: Projects → a project → New chat → send → reply.
  "project-chat-from-projects": {
    run: async (run) => {
      const { page } = run;
      const done = await run.mark("projects-visible");
      const projectsEntry = page.getByRole("link", { name: "Projects", exact: true })
        .or(page.getByRole("button", { name: "Projects", exact: true }))
        .or(page.getByRole("tab", { name: "Projects", exact: true })).filter({ visible: true }).first();
      if (!(await projectsEntry.isVisible())) {
        // Phones keep Projects out of the tab bar, behind the navigation menu.
        await run.step(() => page.getByRole("button", { name: /^Open navigation/ }).filter({ visible: true }).first().click());
      }
      await run.step(() => projectsEntry.click());
      await expect(page.locator(".cave-projects")).toBeVisible({ timeout: 30_000 });
      await done();
      await run.step(() => page.getByRole("button", { name: "Journey beta", exact: true }).filter({ visible: true }).first().click());
      await expect(page.getByRole("heading", { level: 2, name: "Journey beta" })).toBeVisible();
      await run.step(() => page.locator(".cave-projects__actions").getByRole("button", { name: "New chat" }).click());
      await expect(composer(page)).toBeEditable({ timeout: 30_000 });
      await script(page, reply("journey-project", { chunks: 20 }));
      await send(run, "Start on the beta project.");
      await expect(replyMarker(page)).toBeVisible({ timeout: 30_000 });
    },
  },
  // A turn fails; Retry recovers it. A second turn is stopped mid-stream.
  "recover-failed-turn": {
    run: async (run) => {
      const { page } = run;
      await script(page, reply("journey-recover", { chunks: 10, error: true }));
      await send(run, "Try the risky change.");
      const retry = chatMain(page).locator(".cave-chat-error-strip").getByRole("button", { name: "Retry", exact: true });
      await expect(retry).toBeVisible({ timeout: 30_000 });
      await script(page, reply("journey-recover", { chunks: 20, marker: "JOURNEY-RETRY-END" }));
      const retried = await run.mark("retry-to-reply");
      await run.step(() => retry.click());
      await expect(replyMarker(page, "JOURNEY-RETRY-END")).toBeVisible({ timeout: 30_000 });
      await retried();
      await script(page, reply("journey-recover", { chunks: 400, marker: "JOURNEY-NEVER" }), 1, 50);
      await send(run, "Now a long answer, please.");
      await expect(chatMain(page).locator(".cave-bubble-assistant").last().getByText("word5", { exact: false })).toBeVisible({ timeout: 30_000 });
      const stopped = await run.mark("stop-to-idle");
      await run.step(() => chatMain(page).getByRole("button", { name: "Cancel response", exact: true }).click());
      await expect(chatMain(page).getByRole("button", { name: "Cancel response", exact: true })).toBeHidden({ timeout: 30_000 });
      await stopped();
      await expect(composer(page)).toBeEditable();
    },
  },
  // Command palette → Settings → back to Chat. Someone who types "settings"
  // and finds no Settings result closes the palette and uses the sidebar; those
  // extra steps are part of the journey's cost.
  "palette-to-settings-and-back": {
    run: async (run) => {
      const { page } = run;
      const search = page.locator('[aria-label="Search Cave"]').filter({ visible: true }).first();
      const opened = await run.mark("settings-visible");
      // A closed desktop sidebar has no search button; ⌘K is the same one step.
      await run.step(async () => {
        if (await search.isVisible()) await search.click();
        else await page.keyboard.press("ControlOrMeta+k");
      });
      const palette = page.getByRole("dialog", { name: "Command palette" });
      await expect(palette).toBeVisible();
      await run.step(() => palette.getByRole("combobox").fill("settings"));
      const direct = palette.getByRole("option", { name: /^(Go to |Open )?Settings\b/ }).first();
      await expect(palette.getByRole("option").first()).toBeVisible({ timeout: 10_000 });
      if (await direct.isVisible()) {
        await run.step(() => direct.click());
      } else {
        await run.step(() => page.keyboard.press("Escape"));
        await expect(palette).toBeHidden();
        await run.step(() => settingsEntry(page).click());
      }
      await expect(settingsPage(page)).toBeVisible({ timeout: 30_000 });
      await opened();
      const back = await run.mark("back-to-chat");
      await run.step(() => page.goBack());
      await expect(composer(page).or(chatList(page)).first()).toBeVisible({ timeout: 30_000 });
      await back();
    },
  },
};

// ---------------------------------------------------------------- the gate

async function runTrial(browser: Browser, context: BrowserContext, journey: JourneyName, viewport: ViewportName, index: number, state: Counters, artifactRoot: string) {
  const trial: JourneyTrial = {
    index, complete: false, journeyMs: NaN, intervals: {}, steps: 0, interactions: [],
    longTasks: { count: 0, totalBlockingMs: 0, longestMs: 0 }, cls: 0,
  };
  const page = await newJourneyPage(context);
  // Actions otherwise wait for the whole test timeout; a stuck step should fail the trial.
  page.setDefaultTimeout(30_000);
  page.setDefaultNavigationTimeout(60_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => { if (errors.length < 5) errors.push(error.message.slice(0, 300)); });
  const nowIn = () => page.evaluate(() => performance.now());
  try {
    state.daemonRunning = true;
    state.counting = false;
    state.apiRequests = [];
    let counting = false;
    const run: Run = {
      page, state, viewport,
      step: async (action) => { if (counting) trial.steps += 1; return action(); },
      mark: async (name) => {
        const from = await nowIn();
        const firstRequest = state.apiRequests.length;
        return async () => {
          trial.intervals[name] = Math.round((await nowIn()) - from);
          (trial.intervalRequests ??= {})[name] = state.apiRequests.length - firstRequest;
        };
      },
    };
    await readyChat(page);
    if (journey === "launch-to-first-message") {
      trial.timeToUsableMs = Math.round(await page.evaluate(() => window.__journey.interactiveMs ?? NaN));
    }
    await JOURNEYS[journey].prepare?.(run);
    // Let the prepared page settle so its own work is not charged to the journey.
    await page.waitForTimeout(500);
    const interactionsBefore = await page.evaluate(() => (performance as unknown as { interactionCount?: number }).interactionCount ?? 0);
    // CAVE_JOURNEY_TRACE=1 records a Chrome trace of the first trial's journey
    // window, for finding the cause of a cost rather than guessing at it.
    const tracing = process.env.CAVE_JOURNEY_TRACE === "1" && index === 0;
    if (tracing) {
      await browser.startTracing(page, {
        path: path.join(artifactRoot, `${journey}-${viewport}.trace.json`), screenshots: false,
        categories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "v8.execute", "blink.user_timing", "disabled-by-default-v8.cpu_profiler"],
      });
    }
    const from = await nowIn();
    counting = true;
    state.counting = true;
    await JOURNEYS[journey].run(run);
    counting = false;
    if (tracing) await browser.stopTracing();
    // Two frames so the finishing paint is inside the window.
    const to = await page.evaluate(() => new Promise<number>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now())))));
    state.counting = false;
    trial.apiRequests = state.apiRequests.length;
    trial.apiRequestPaths = [...state.apiRequests];
    const observed = await page.evaluate(() => ({
      events: window.__journey.events, longTasks: window.__journey.longTasks, shifts: window.__journey.shifts,
      interactionCount: (performance as unknown as { interactionCount?: number }).interactionCount ?? 0,
      focus: document.activeElement ? `${document.activeElement.tagName.toLowerCase()}[${document.activeElement.getAttribute("aria-label") ?? ""}]` : "none",
    }));
    const slow = interactionsFrom(observed.events.filter((entry) => entry.start >= from && entry.start <= to));
    // Event Timing only reports events of 16 ms or more. The rest of the
    // journey's interactions were faster than that; count them at 16 ms, an
    // upper bound, so percentiles are not skewed towards the slow ones.
    const fast = Math.max(0, observed.interactionCount - interactionsBefore - slow.length);
    trial.interactions = [...slow, ...Array.from({ length: fast }, (_, i) => ({
      id: -1 - i, name: "fast", durationMs: profile.eventDurationThresholdMs, inputDelayMs: 0, processingMs: 0, presentationMs: 0, target: "<16 ms",
    }))];
    trial.longTasks = longTaskSummary(observed.longTasks, from, to);
    trial.cls = clsOf(observed.shifts, from, to);
    trial.shifts = observed.shifts
      .filter((shift) => !shift.hadRecentInput && shift.start >= from && shift.start <= to && shift.value >= 0.01)
      .map((shift) => ({ atMs: Math.round(shift.start - from), value: Number(shift.value.toFixed(4)), sources: shift.sources ?? [] }));
    trial.journeyMs = Math.round(to - from);
    (trial as JourneyTrial & { focusAfter?: string }).focusAfter = observed.focus;
    trial.complete = errors.length === 0;
    if (errors.length) trial.error = errors.join("; ");
    if (index === 0) await page.screenshot({ path: path.join(artifactRoot, `${journey}-${viewport}.png`) });
  } catch (error) {
    trial.error = String(error).slice(0, 1_000);
    await page.screenshot({ path: path.join(artifactRoot, `${journey}-${viewport}-failure-${index}.png`) }).catch(() => {});
  } finally {
    await page.close().catch(() => { trial.complete = false; });
  }
  return trial;
}

const only = process.env.CAVE_JOURNEY_ONLY?.split(",").filter(Boolean);
const viewports = (process.env.CAVE_JOURNEY_VIEWPORTS?.split(",").filter(Boolean) ?? Object.keys(profile.viewports)) as ViewportName[];

for (const viewport of viewports) {
  for (const journey of profile.journeys) {
    if (only && !only.includes(journey)) continue;
    test(`${journey} on ${viewport}`, async ({ browser, baseURL, extraHTTPHeaders }, testInfo) => {
      test.setTimeout(900_000);
      const artifactRoot = process.env.CAVE_JOURNEY_ARTIFACT_ROOT;
      if (!baseURL || !artifactRoot) throw new Error("Missing benchmark invocation");
      const trials: JourneyTrial[] = [];
      const output = path.join(artifactRoot, `${journey}-${viewport}.json`);
      const invocationPath = path.join(artifactRoot, "invocation.json");
      const save = () => writeFileSync(output, JSON.stringify({
        invocation: JSON.parse(readFileSync(invocationPath, "utf8")),
        buildId: readFileSync(path.join(process.cwd(), ".next/BUILD_ID"), "utf8").trim(),
        browser: browser.version(), renderer, glRenderer, media, journey, viewport, profile,
        measurement: "Interaction latency is Event Timing duration per interaction (the basis of INP); interactions under 16 ms are " +
          "counted at 16 ms. Long tasks, blocking time and layout shift are taken inside the journey window, which starts at its " +
          "first step and ends two frames after its finish condition. Steps count deliberate actions; a typed field is one step.",
        limitations: [
          "Production web renderer served by the built standalone server on loopback with synthetic API data and scripted replies",
          "One primed browser context per journey and viewport; each trial is a fresh page, and request interception disables the HTTP cache",
          "Chromium only: WebKit (the macOS app's renderer) has neither Event Timing nor Long Tasks",
          "The phone viewport is Chromium mobile emulation on this machine's CPU, not a phone",
          "Daemon, provider, native shell and real-profile data are excluded",
        ],
        graded, budget: JOURNEY_BUDGETS.software[`${journey}/${viewport}`] ?? null,
        summary: summariseJourney(journey, viewport, trials), trials,
      }, null, 2));
      const state: Counters = { daemonRunning: true, counting: false, apiRequests: [] };
      let glRenderer: string | null = null;
      const { width, height, ...device } = profile.viewports[viewport];
      const context = await browser.newContext({ baseURL, extraHTTPHeaders, viewport: { width, height }, ...device, serviceWorkers: "block" });
      try {
        await routeJourneys(context, baseURL, state);
        // Prime the server and browser with one full Chat load (not graded).
        const primer = await newJourneyPage(context);
        await readyChat(primer);
        glRenderer = await primer.evaluate(() => {
          const gl = document.createElement("canvas").getContext("webgl");
          const info = gl?.getExtension("WEBGL_debug_renderer_info");
          return info ? String(gl!.getParameter(info.UNMASKED_RENDERER_WEBGL)) : null;
        });
        await primer.close();
        for (let index = 0; index < profile.trials; index++) {
          const trial = await runTrial(browser, context, journey, viewport, index, state, artifactRoot);
          trials.push(trial);
          save();
          if (!trial.complete) break;
        }
      } finally {
        await context.close().catch(() => {});
        save();
        await testInfo.attach(`${journey}-${viewport}`, { path: output, contentType: "application/json" });
      }
      const summary = summariseJourney(journey, viewport, trials);
      expect(summary.failures, JSON.stringify(summary)).toEqual([]);
      if (graded) expect(gradeJourney(summary, JOURNEY_BUDGETS.software[`${journey}/${viewport}`]), JSON.stringify(summary)).toEqual([]);
    });
  }
}
