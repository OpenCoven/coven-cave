import { expect, test, type Page } from "@playwright/test";
import { makeThreadsMeta, okEnvelope, type WeaveSummary } from "../src/lib/threads-read";

test.use({ serviceWorkers: "block" });

const sage: WeaveSummary = {
  id: "w-sage", familiarId: "Sage", coherence: "coherent", tensionRollup: { state: "holds" },
  threadCount: 1, degradedSurfaces: [], weaveHash: "270b636d",
};
const nova: WeaveSummary = {
  ...sage, id: "w-nova", familiarId: "Nova", coherence: "degraded", degradedSurfaces: ["MEMORY.md"],
};

function observed<T>(data: T) {
  return okEnvelope(data, makeThreadsMeta({ adapter: "fixtures", sourceCursor: "weaves-test", verified: true }));
}

async function mockWeaves(page: Page) {
  await page.route("**/api/threads/*/audit", route => route.fulfill({ json: observed([]) }));
  await page.route("**/api/proposals", route => route.fulfill({ json: observed([]) }));
  await page.route("**/api/weaves", route => route.fulfill({ json: observed([sage, nova]) }));
  await page.route("**/api/weaves/*", route => {
    const summary = route.request().url().endsWith(sage.id) ? sage : nova;
    const thread = {
      id: "memory-binding", weaveId: summary.id, surface: "MEMORY.md", writer: summary.familiarId,
      tension: summary.tensionRollup, holdsUnder: [], requiredStrands: {}, strandCount: 1, createdAt: null,
    };
    return route.fulfill({ json: observed({ ...summary, threads: [thread], patternDescriptor: null, covenRef: null }) });
  });
  // One audit read per weave (#6750), each thread in its own envelope.
  await page.route("**/api/weaves/*/audit", route => route.fulfill({ json: observed({ threads: { "memory-binding": observed([]) } }) }));
}

test("weave filters clear together and the detail view preserves presentation", async ({ page, isMobile }) => {
  await mockWeaves(page);
  // Held from the start: hovering or focusing the Sage row reads it early
  // (#6750), and that read must still be pending when the row is opened.
  let finishRead!: () => void;
  const waiting = new Promise<void>(resolve => { finishRead = resolve; });
  await page.route("**/api/weaves/w-sage", async route => {
    await waiting;
    return route.fallback();
  });
  await page.goto("/weaves");
  const rail = page.getByRole("region", { name: "Weaves", exact: true });
  const statuses = rail.getByRole("group", { name: "Filter by status" });
  await expect(statuses.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
  // Which familiars Weaves covers is the workspace's global selection: the
  // page has no familiar control of its own.
  await expect(rail.getByRole("button", { name: "Filter by familiar" })).toHaveCount(0);
  await expect(rail.getByText("All familiars", { exact: true })).toBeVisible();
  const search = rail.getByRole("searchbox", { name: "Search weaves" });
  await search.fill("sage");
  await statuses.getByRole("button", { name: "Attention" }).click();
  await expect(rail.getByText("No weaves match this scope")).toBeVisible();
  await rail.getByRole("button", { name: "Clear filters" }).click();
  await expect(search).toHaveValue("");
  await expect(statuses.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
  const detail = page.getByRole("region", { name: "Weave detail" });
  if (!isMobile) await expect(detail.getByRole("heading", { name: /Nova/ })).toBeVisible();
  const row = rail.getByRole("button", { name: /Sage/ });
  try {
    await row.press("Enter");
    await expect(detail).toHaveAttribute("aria-busy", "true");
    await expect(detail.getByRole("heading", { name: /Nova/ })).toHaveCount(0);
    // The new weave's own rail summary heads the pane while it reads.
    await expect(detail.getByRole("heading", { name: /Sage/ })).toBeVisible();
    await expect(detail.getByRole("group", { name: "Map presentation" })).toHaveCount(0);
  } finally {
    finishRead();
  }
  await expect(detail.getByRole("heading", { name: /Sage/ })).toBeVisible();
  const modes = detail.getByRole("group", { name: "Map presentation" });
  await expect(detail.getByRole("group", { name: /^Weave map:/ })).toBeVisible();
  await modes.getByRole("button", { name: "List" }).press("Space");
  await expect(modes.getByRole("button", { name: "List" })).toHaveAttribute("aria-pressed", "true");
  await expect(detail.getByRole("group", { name: /^Weave map:/ })).toHaveCount(0);
  const traceAction = detail.getByRole("button", { name: "Trace to source" });
  await traceAction.press("Enter");
  const trace = detail.getByRole("complementary", { name: "Trace to source" });
  await expect(trace.getByText(/weaves-test/)).toBeVisible();
  const closeTrace = trace.getByRole("button", { name: "Close trace" });
  await expect(closeTrace).toBeFocused();
  await closeTrace.press("Enter");
  await expect(traceAction).toBeFocused();
  await expect(trace).toHaveCount(0);
  await expect(modes.getByRole("button", { name: "List" })).toHaveAttribute("aria-pressed", "true");
  const back = detail.getByRole("button", { name: "Back to weaves" });
  if (isMobile) await back.click();
  else await expect(back).toBeHidden();
  await expect(row).toHaveAttribute("aria-current", "true");
  await expect(row.locator("..")).toHaveAttribute("data-selected", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth));
});

test("Weaves follows the workspace's familiar selection", async ({ page, isMobile }) => {
  await mockWeaves(page);
  await page.addInitScript(() => localStorage.setItem("cave:familiar-scope", JSON.stringify(["Sage"])));
  await page.goto("/weaves");
  const rail = page.getByRole("region", { name: "Weaves", exact: true });
  await expect(rail.getByText("Showing Sage")).toBeVisible();
  await expect(rail.getByRole("button", { name: /Sage/ })).toBeVisible();
  await expect(rail.getByRole("button", { name: /Nova/ })).toHaveCount(0);
  // The tallies count the same rows the rail shows (list parity).
  await expect(page.getByRole("list", { name: "Integrity overview" })).not.toContainText("need attention");
  // The default selection is chosen from the same rows (a phone opens on the list).
  if (!isMobile) await expect(page.getByRole("region", { name: "Weave detail" }).getByRole("heading", { name: /Sage/ })).toBeVisible();
});

test("an unavailable weave read exposes a retry that restores the verified list", async ({ page }) => {
  await mockWeaves(page);
  // Unavailable until the operator retries. A flag rather than `times: 1`: a
  // dev-mode double mount reads twice, and the second read must still fail.
  let unavailable = true;
  await page.route("**/api/weaves", route => unavailable ? route.fulfill({ status: 503, json: {
    blocked: true, why: "daemon-unreachable", data: null, meta: observed([]).meta,
  } }) : route.fallback());
  await page.goto("/weaves");
  await expect(page.getByRole("link", { name: "Open daemon settings" })).toHaveAttribute("href", "/settings?tab=daemon");
  unavailable = false;
  await page.getByRole("button", { name: "Retry", exact: true }).press("Enter");
  await expect(page.getByRole("region", { name: "Weaves", exact: true }).getByRole("button", { name: /Nova/ })).toBeVisible();
});

test("proposal selection preserves the staged file and keeps corrupt entries read-only", async ({ page, isMobile }) => {
  const files = ["first.json", "second.json"].map(file => ({ file, parse: "corrupt", payload: null }));
  await page.route("**/api/proposals?view=outcomes", route => route.fulfill({ json: observed([]) }));
  await page.route("**/api/proposals", route => route.fulfill({ json: observed(files) }));
  await page.goto("/proposals");
  const queue = page.getByRole("region", { name: "Proposal queue" });
  const second = queue.getByRole("button", { name: /second\.json/ });
  await second.press("Enter");
  const detail = page.getByRole("region", { name: "Proposal decision" });
  await expect(detail.getByRole("heading", { name: /Corrupt staged file/ })).toBeVisible();
  await expect(detail.getByText("second.json", { exact: true })).toBeVisible();
  await expect(detail.getByRole("button", { name: /^Approve/ })).toHaveCount(0);
  const back = detail.getByRole("button", { name: "Back to queue" });
  if (isMobile) await back.click();
  else await expect(back).toBeHidden();
  await expect(second).toHaveAttribute("aria-current", "true");
  await expect(second.locator("..")).toHaveAttribute("data-selected", "true");
});

test("an unreadable familiar exposes its own source trace when there are no selectable weaves", async ({ page }) => {
  await mockWeaves(page);
  const degraded = { kind: "degraded-familiar", familiarId: "Sage", reason: "ward-unreadable", error: "Unreadable ward" };
  await page.route("**/api/weaves", route => route.fulfill({ json: observed([degraded]) }));
  await page.goto("/weaves");
  const opener = page.getByRole("button", { name: "Trace Sage ward unreadable to source" });
  await opener.press("Enter");
  const trace = page.getByRole("complementary", { name: "Trace to source" });
  await expect(trace.getByText("error: Unreadable ward")).toBeVisible();
  const close = trace.getByRole("button", { name: "Close trace" });
  await close.press("Enter");
  await expect(trace).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("unreadable familiars share one cause and each opens a Repair view that can check again", async ({ page, isMobile }) => {
  await mockWeaves(page);
  const remnant = (familiarId: string, n: number) => ({
    kind: "degraded-familiar", familiarId, reason: "ward-config-unparseable",
    error: `ward.toml still carries a retired [protected].invariants remnant (${n} declaration(s)); move these declarations into [[identity_invariant]] tables`,
  });
  const ids = ["nova", "sage", "charm", "echo", "astra", "cody", "kitty", "salem", "thoth", "lucian"];
  // Flipped just before Check again: the operator has fixed nova's ward.toml.
  let repaired = false;
  let readsAfterRepair = 0;
  await page.route("**/api/weaves", route => {
    if (repaired) readsAfterRepair += 1;
    const data = !repaired
      ? ids.map((id, i) => remnant(id, i + 1))
      : [{ ...nova, id: "w-nova", familiarId: "nova", coherence: "coherent", degradedSurfaces: [] }, ...ids.slice(1).map((id, i) => remnant(id, i + 2))];
    return route.fulfill({ json: observed(data) });
  });
  await page.goto("/weaves");
  const rail = page.getByRole("region", { name: "Weaves", exact: true });
  const group = rail.getByRole("list", { name: "Ward config uses a retired format" });
  await expect(rail.getByText("10 familiars")).toBeVisible();
  await expect(group.getByRole("listitem")).toHaveCount(10);
  // The daemon's sentence is stated in the Repair view, not repeated per row.
  await expect(rail.getByText(/\[\[identity_invariant\]\] tables/)).toHaveCount(0);
  // Every entry is blocked, so a status filter could only produce an empty list.
  await expect(rail.getByRole("group", { name: "Filter by status" })).toHaveCount(0);

  await group.getByRole("button", { name: /^nova/ }).press("Enter");
  const detail = page.getByRole("region", { name: "Weave detail" });
  await expect(detail.getByRole("heading", { name: /nova/ })).toBeVisible();
  await expect(detail.getByText("Ward config uses a retired format")).toBeVisible();
  await expect(detail.getByText(/1 declaration still uses the old format/)).toBeVisible();
  await expect(detail.getByText(/~\/\.coven\/workspaces\/familiars\/nova\//)).toBeVisible();
  await expect(detail.getByText(/fact = "person"/)).toBeVisible();
  // R12: a Repair view lists no threads and draws no map.
  await expect(detail.getByRole("region", { name: "Threads" })).toHaveCount(0);
  await expect(detail.getByRole("region", { name: "Weave map" })).toHaveCount(0);
  await expect(detail.getByText(/The same cause blocks astra, charm/)).toBeVisible();
  if (isMobile) await expect(detail.getByRole("button", { name: "Back to weaves" })).toBeVisible();

  repaired = true;
  await detail.getByRole("button", { name: "Check again" }).press("Enter");
  // Repaired: the Repair view gives way to nova's verified weave read.
  await expect(detail.getByRole("region", { name: "Weave map" })).toBeVisible();
  await expect(detail.getByRole("heading", { name: /nova/i })).toBeVisible();
  await expect(detail.getByText("Ward config uses a retired format")).toHaveCount(0);
  if (isMobile) await detail.getByRole("button", { name: "Back to weaves" }).click();
  await expect(rail.getByText("9 familiars")).toBeVisible();
  expect(readsAfterRepair).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth));
});

test("the rail turns stale on its own clock, revalidates, and Refresh reads on demand", async ({ page }) => {
  await mockWeaves(page);
  let reads = 0;
  let hold: Promise<void> | null = null;
  let release: () => void = () => {};
  await page.route("**/api/weaves", async route => {
    reads += 1;
    if (hold) await hold;
    // A daemon read with a short freshness window, so staleness arrives mid-test.
    const meta = makeThreadsMeta({ adapter: "daemon", sourceCursor: `read-${reads}`, verified: true, ttlMs: 4_000 });
    return route.fulfill({ json: okEnvelope([sage, nova], meta) });
  });
  await page.goto("/weaves");
  const rail = page.getByRole("region", { name: "Weaves", exact: true });
  await expect(rail.getByRole("button", { name: /Nova/ })).toBeVisible();
  await expect(rail.getByText(/observed (just now|\d+s ago)/)).toBeVisible();
  await page.evaluate(() => { (window as unknown as { __sameDocument: boolean }).__sameDocument = true; });

  // Hold the background read so the stale state can be seen before it resolves.
  hold = new Promise(resolve => { release = resolve; });
  const stale = page.getByText("This view is past its freshness window — showing last-known state.");
  await expect(stale).toBeVisible({ timeout: 10_000 });
  await expect(rail.getByRole("button", { name: /Nova/ })).toBeVisible();
  release();
  hold = null;
  await expect(stale).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __sameDocument?: boolean }).__sameDocument)).toBe(true);

  const before = reads;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect.poll(() => reads).toBeGreaterThan(before);
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeEnabled();
  await expect(rail.getByRole("button", { name: /Nova/ })).toBeVisible();
});

test("a weave, its thread and the list view survive a reload, Back/Forward and a trip to Proposals", async ({ page, isMobile }) => {
  await mockWeaves(page);
  await page.route("**/api/proposals?view=outcomes", route => route.fulfill({ json: observed([]) }));
  await page.goto("/weaves?weave=w-sage&thread=memory-binding&view=list");
  const detail = page.getByRole("region", { name: "Weave detail" });
  await expect(detail.getByRole("heading", { name: /Sage/ })).toBeVisible();
  await expect(detail.getByRole("button", { name: /MEMORY\.md/, expanded: true })).toBeVisible();
  await expect(detail.getByRole("group", { name: "Map presentation" }).getByRole("button", { name: "List" })).toHaveAttribute("aria-pressed", "true");

  // A new selection is a history entry; Back and Forward retrace it.
  if (isMobile) await detail.getByRole("button", { name: "Back to weaves" }).click();
  const rail = page.getByRole("region", { name: "Weaves", exact: true });
  await rail.getByRole("button", { name: /Nova/ }).click();
  await expect(page).toHaveURL(/[?&]weave=w-nova/);
  await expect(detail.getByRole("heading", { name: /Nova/ })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/[?&]weave=w-sage&thread=memory-binding/);
  await expect(detail.getByRole("heading", { name: /Sage/ })).toBeVisible();
  await page.goForward();
  await expect(detail.getByRole("heading", { name: /Nova/ })).toBeVisible();

  // Proposals carries the Weaves state, and its way back restores it.
  await page.getByRole("link", { name: /Review proposals/ }).click();
  // The first visit compiles /proposals under next dev.
  await expect(page).toHaveURL(/\/proposals\?from=/, { timeout: 30_000 });
  await page.getByRole("link", { name: "Back to weaves" }).click();
  await expect(page).toHaveURL(/\/weaves\?weave=w-nova/);
  await expect(detail.getByRole("heading", { name: /Nova/ })).toBeVisible();
});

test("the weave list toggle is named for the list and remembered", async ({ page, isMobile }) => {
  test.skip(isMobile, "the list toggle collapses the split, which phones do not show");
  await mockWeaves(page);
  await page.goto("/weaves");
  const hide = page.getByRole("button", { name: "Hide weave list" });
  await hide.click();
  await expect(page.getByRole("button", { name: "Show weave list" })).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("region", { name: "Weaves", exact: true })).toBeHidden();
  await page.reload();
  await expect(page.getByRole("button", { name: "Show weave list" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Weaves", exact: true })).toBeHidden();
});

test("the map is legible at any width and each edge opens its thread", async ({ page, isMobile }) => {
  await mockWeaves(page);
  await page.goto("/weaves?weave=w-nova");
  const detail = page.getByRole("region", { name: "Weave detail" });
  const map = detail.getByRole("group", { name: /^Weave map:/ });
  await expect(map).toBeVisible();
  await expect(detail.getByRole("list", { name: "Map legend" })).toContainText("Can't verify");
  // Every label ends inside the drawing, whatever the pane width.
  const overflow = await map.evaluate((svg) => {
    const box = svg.getBoundingClientRect();
    return [...svg.querySelectorAll("text")].filter((t) => {
      const r = t.getBoundingClientRect();
      return r.left < box.left - 1 || r.right > box.right + 1;
    }).map((t) => t.textContent);
  });
  expect(overflow).toEqual([]);
  const edge = map.getByRole("button").first();
  const name = (await edge.getAttribute("aria-label")) ?? "";
  const surface = /Open thread (\S+) written by/.exec(name)?.[1] ?? "";
  expect(surface).not.toBe("");
  if (isMobile) await edge.tap(); else { await edge.focus(); await page.keyboard.press("Enter"); }
  const opened = detail.getByRole("region", { name: "Threads" }).getByRole("button", { name: new RegExp(surface.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), expanded: true });
  await expect(opened).toBeVisible();
  await expect(opened).toBeFocused();
  await expect(page).toHaveURL(/[?&]thread=/);
});

test("search finds a weave by what it binds and says what matched", async ({ page }) => {
  await mockWeaves(page);
  const indexedSage = { ...sage, surfaces: ["SOUL.md"], writers: ["familiar:sage", "operator:val"] };
  const indexedNova = { ...nova, surfaces: ["MEMORY.md", "AGENTS.md"], writers: ["familiar:nova"] };
  await page.route("**/api/weaves", route => route.fulfill({ json: observed([indexedSage, indexedNova]) }));
  await page.goto("/weaves");
  const rail = page.getByRole("region", { name: "Weaves", exact: true });
  const search = rail.getByRole("searchbox", { name: "Search weaves" });
  await search.fill("soul");
  await expect(rail.getByRole("button", { name: /Sage/ })).toContainText("binds SOUL.md");
  await expect(rail.getByRole("button", { name: /Nova/ })).toHaveCount(0);
  await search.fill("operator");
  await expect(rail.getByRole("button", { name: /Sage/ })).toContainText("written by operator:val");
  await search.fill("agents.md");
  await expect(rail.getByRole("button", { name: /Nova/ })).toContainText("binds AGENTS.md");
  await expect(page).toHaveURL(/[?&]q=agents\.md/);
});

test("a tally scopes the rail to exactly the rows it counted", async ({ page }) => {
  await mockWeaves(page);
  await page.goto("/weaves");
  const overview = page.getByRole("list", { name: "Integrity overview" });
  const attention = overview.getByRole("button", { name: /1\s*need attention/ });
  await expect(attention).toHaveAttribute("aria-pressed", "false");
  await attention.click();
  await expect(attention).toHaveAttribute("aria-pressed", "true");
  const rail = page.getByRole("region", { name: "Weaves", exact: true });
  await expect(rail.getByRole("button", { name: /Nova/ })).toBeVisible();
  await expect(rail.getByRole("button", { name: /Sage/ })).toHaveCount(0);
  await expect(rail.getByRole("group", { name: "Filter by status" }).getByRole("button", { name: "Attention" })).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/[?&]status=attention/);
});

test("the rail rows rove with arrow keys, Home and End, and Enter opens one", async ({ page, isMobile }) => {
  test.skip(isMobile, "roving focus is a keyboard pattern; phone layouts are covered by the tally and search tests");
  await mockWeaves(page);
  await page.goto("/weaves");
  const rail = page.getByRole("region", { name: "Weaves", exact: true });
  const nova = rail.getByRole("button", { name: /Nova/ });
  const sageRow = rail.getByRole("button", { name: /Sage/ });
  // One severity order: the degraded weave ranks above the coherent one.
  await expect(rail.locator(".wv-row__btn").first()).toContainText("Nova");
  await nova.focus();
  await page.keyboard.press("ArrowDown");
  await expect(sageRow).toBeFocused();
  await page.keyboard.press("Home");
  await expect(nova).toBeFocused();
  await page.keyboard.press("End");
  await expect(sageRow).toBeFocused();
  // One tab stop: only the roving row is in the Tab order.
  await expect(nova).toHaveAttribute("tabindex", "-1");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "Weave detail" }).getByRole("heading", { name: /Sage/ })).toBeVisible();
  await expect(page).toHaveURL(/[?&]weave=w-sage/);
});

test("every pill explanation and the glossary are reachable by keyboard", async ({ page, isMobile }) => {
  await mockWeaves(page);
  await page.goto("/weaves?weave=w-nova&thread=memory-binding");
  const detail = page.getByRole("region", { name: "Weave detail" });
  // The weave's verdict: a consequence, then a separate next step.
  await expect(detail.getByText(/MEMORY\.md is read-only until repaired/)).toBeVisible();
  await expect(detail.getByText(/Next step/).first()).toBeVisible();

  const pill = detail.getByRole("button", { name: "Degraded: what this means" });
  await expect(pill).toHaveAttribute("aria-expanded", "false");
  if (isMobile) await pill.tap();
  else {
    await pill.focus();
    await page.keyboard.press("Enter");
  }
  const meaning = page.getByRole("dialog", { name: "Degraded" });
  await expect(meaning).toContainText("read-only until repaired");
  await page.keyboard.press("Escape");
  await expect(meaning).toHaveCount(0);
  if (!isMobile) await expect(pill).toBeFocused();

  // An open thread states its own pill's meaning, and channel needs as text.
  const threads = detail.getByRole("region", { name: "Threads" });
  await expect(threads.getByText(/Writes to MEMORY\.md wait for your approval|Every required check passed/).first()).toBeVisible();

  const glossary = page.getByRole("button", { name: "How to read this page" });
  if (isMobile) await glossary.tap();
  else {
    await glossary.focus();
    await page.keyboard.press("Enter");
  }
  const terms = page.getByRole("dialog", { name: "How to read this page" });
  await expect(terms).toContainText("Strand");
  await expect(terms).toContainText("One piece of evidence behind a thread");
  await page.keyboard.press("Escape");
  await expect(terms).toHaveCount(0);

  // Nothing on the page explains itself only on hover. A title that repeats
  // its control's accessible name, or a relative time's exact timestamp (also
  // in every trace), adds nothing hidden.
  const hoverOnly = await page.locator(".wv-page [title]").evaluateAll((els) =>
    els
      .filter((e) => e.tagName !== "TIME" && e.getAttribute("title") !== e.getAttribute("aria-label"))
      .map((e) => e.outerHTML.slice(0, 160)),
  );
  expect(hoverOnly).toEqual([]);
});

test("opening a weave makes one audit read, and a blocked lineage still says so", async ({ page, isMobile }) => {
  await mockWeaves(page);
  const blockedAudit = { ...observed(null), blocked: true, why: "no-audit-store", meta: { ...observed(null).meta, verified: false } };
  await page.route("**/api/weaves/*/audit", route => route.fulfill({ json: observed({ threads: { "memory-binding": blockedAudit } }) }));
  const batch: string[] = [];
  const perThread: string[] = [];
  page.on("request", request => {
    const url = new URL(request.url()).pathname;
    if (/^\/api\/weaves\/[^/]+\/audit$/.test(url)) batch.push(url);
    if (/^\/api\/threads\/[^/]+\/audit$/.test(url)) perThread.push(url);
  });
  await page.goto("/weaves?weave=w-nova");
  const detail = page.getByRole("region", { name: "Weave detail" });
  await expect(detail.getByRole("region", { name: "Threads" })).toBeVisible();
  const thread = detail.getByRole("region", { name: "Threads" }).getByRole("button", { name: /MEMORY\.md/ });
  await thread.click();
  await expect(detail.getByText("The audit store is missing or unreadable.")).toBeVisible();
  // StrictMode mounts effects twice under next dev; the production build reads once.
  expect(new Set(batch).size).toBe(1);
  expect(batch.length).toBeLessThanOrEqual(process.env.CI ? 1 : 2);
  expect(perThread).toEqual([]);

  // Hovering or focusing another weave reads it early, and opening it shows
  // its own heading at once rather than a blank pane.
  if (isMobile) await detail.getByRole("button", { name: "Back to weaves" }).click();
  const rail = page.getByRole("region", { name: "Weaves", exact: true });
  const sageRow = rail.getByRole("button", { name: /Sage/ });
  const prefetch = page.waitForRequest(request => new URL(request.url()).pathname === "/api/weaves/w-sage");
  if (isMobile) await sageRow.focus(); else await sageRow.hover();
  await prefetch;
  await sageRow.click();
  await expect(detail.getByRole("heading", { name: "Sage" })).toBeVisible();
});
