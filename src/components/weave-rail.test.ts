// @ts-nocheck
// Source pins for the weave rail wiring (threads-986.17.3, redesigned in
// cave-f8rdi). The behavior itself is tested in src/lib/weave-rail.test.ts;
// these assertions pin the React layer to the fail-closed contract so a
// refactor cannot quietly reintroduce healthy-by-default rendering.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const rail = await readFile(new URL("./weave-rail.tsx", import.meta.url), "utf8");
const view = await readFile(new URL("./weaves-view.tsx", import.meta.url), "utf8");
const chrome = await readFile(new URL("./threads-chrome.tsx", import.meta.url), "utf8");
const page = await readFile(new URL("../app/weaves/page.tsx", import.meta.url), "utf8");

// --- rail component ---------------------------------------------------------
assert.match(rail, /export function WeaveRail\(/, "WeaveRail must be exported");
assert.match(rail, /export function StatusPill\(/, "StatusPill is the shared pill primitive");
// pills derive from the view-model, never re-interpret raw data
assert.match(rail, /pillForCoherence\(weave\.coherence\)/, "coherence pill comes from pillForCoherence");
assert.match(view, /pillForCoherence\(paneState\.data\.coherence\)/, "detail pill comes from pillForCoherence");
// every tone in the vocabulary has a class, including the two fail-closed ones
for (const tone of ["holds", "frayed", "snapped", "blocked", "stale", "awaiting", "neutral"]) {
  assert.match(rail, new RegExp(`\\b${tone}: "wv-pill--`), `PILL_CLASS carries the ${tone} tone`);
}
// an all-clear pill goes quiet on a dense row, but only for `holds`
assert.match(rail, /quiet && pill\.tone === "holds"/, "only the holds tone may render quiet");
assert.match(rail, /quiet=\{weaveStatus\(weave\) === "healthy"\}/, "quiet derives from the view-model status");
// trace-to-source affordance on the status pill (OpenTrust trace-detail shape)
assert.match(rail, /onTrace/, "pill exposes a trace callback");
assert.match(rail, /Trace to source/, "trace affordance is labeled");
// evidence-first metadata rendered on the surface
// #6745: the footer says how old the observation is; the exact time and the
// source cursor live in every trace, where they are read in full.
assert.match(rail, /<RelativeTime iso=\{meta\.observedAt\} now=\{now\}/, "rail shows the observation age");
assert.match(chrome, /cursor \{trace\.source\.cursor\} · observed \{trace\.source\.observedAt\}/, "the trace carries the cursor and exact time");
// freshness is judged against the clock, not only when a read lands
assert.match(view, /withFreshness\(railRead, new Date\(now\)\)/, "the rail turns stale at staleAfter without a fetch");
assert.match(view, /shouldRevalidate\(\{/, "background reads go through the view-model guard");
assert.match(view, /usePausablePoll\(\(\) => setNow\(Date\.now\(\)\), 15_000\)/, "the relative-time clock pauses in hidden tabs and ticks on return");
assert.match(view, /new AbortController\(\)/, "superseded reads are aborted, not just ignored");
assert.match(view, /"Weaves refreshed\."/, "a manual refresh is announced");
// referent-bound vocabulary: weave counts threads, never conversations
assert.match(rail, /thread\{weave\.threadCount === 1 \? "" : "s"\}/, "rail counts threads");
assert.match(rail, /read-only until repair/, "degraded surfaces render the read-only rule");
assert.match(rail, /ward unreadable — protection not verifiable/, "R12 degraded familiar row renders exact blocked copy");
// #6744: unreadable familiars group under one named cause at the top of the
// rail. A row opens the Repair view through its own callback — never the weave
// selection, never a weave read — so it can't pass for verified state.
assert.match(rail, /groupDegradedByCause\(visibleDegraded\)/, "R12 degraded rows are grouped by cause through the view-model");
assert.match(rail, /causeGroups\.map/, "R12 degraded rows render separately from healthy weaves");
assert.match(
  rail,
  /key=\{`degraded:\$\{entry\.familiarId\}:\$\{entry\.reason\}`\}/,
  "R12 degraded rows have stable keys across reasons for one familiar",
);
const degradedRowsSource = rail.slice(rail.indexOf("{causeGroups.map"), rail.indexOf("{visible.map"));
assert.ok(degradedRowsSource.length > 0, "degraded rows render before the weave rows");
assert.doesNotMatch(degradedRowsSource, /onSelect\(/, "R12 degraded rows never select a weave");
assert.match(degradedRowsSource, /onSelectWard\(entry\.familiarId\)/, "R12 degraded rows open the Repair view");
assert.match(degradedRowsSource, /traceForDegradedFamiliar\(entry, meta\)/, "R12 degraded rows keep their own trace");
assert.match(degradedRowsSource, /DEGRADED_FAMILIAR_PILL/, "R12 degraded rows wear the blocked pill");
const repair = await readFile(new URL("./weave-repair.tsx", import.meta.url), "utf8");
assert.match(repair, /repairModel\(entry\)/, "Repair guidance comes from the view-model");
assert.match(repair, /no threads are listed/, "R12 the Repair view says why nothing is listed");
assert.doesNotMatch(repair, /ThreadPane|WeaveMapCanvas|\/api\//, "R12 the Repair view never renders or reads threads");
assert.match(repair, /Cave never edits ward\.toml/, "Repair is guidance only; Cave does not write authority config");
assert.match(repair, /announce\(/, "copying the example is announced");
assert.match(view, /selectedWard !== null \? \(\s*<WeaveRepair/, "a degraded selection renders the Repair view, not a weave");
assert.match(view, /selection\?\.kind === "weave" \? selection\.weave : null/, "only a weave selection drives the weave read");
// scoping: search + familiar + operator status, all through the view-model
assert.match(rail, /matchesScope\(weave, scope\)/, "rail scopes weaves through the view-model");
assert.match(rail, /rankRailEntries\(weaves\)/, "rail orders worst-first, on the one severity order (#6748)");
assert.match(rail, /useRovingTabIndex\(\{\s*containerRef: rowsRef,\s*itemSelector: "\.wv-row__btn"/, "rows rove with arrows, Home and End");
assert.match(rail, /searchMatchHint\(weave, scope\.query\)/, "a row found by what it binds says so");
assert.match(view, /scopeForTally\(tally\.key\)/, "each tally scopes the list to what it counted");
assert.match(view, /<Link href=\{proposalsHref\} className=\{`wv-tally/, "the pending tally opens the queue");
assert.match(rail, /showStatusFilter \?/, "a one-bucket status filter is not rendered");
assert.match(view, /showStatusFilter=\{statusFilterUseful\(entries\) \|\| scope\.status !== null\}/, "the status filter shows only when it can split the list");
assert.match(rail, /filtered empty, not a blocked read/, "a scoped-out list distinguishes itself from blocked");

// --- composing view ---------------------------------------------------------
assert.match(view, /surfaceStateFromPayload/, "view derives render state via the view-model, not ad hoc");
assert.match(view, /BlockedSurface/, "view has a full blocked-surface treatment");
assert.match(chrome, /export function BlockedSurface\(/, "the blocked treatment is shared chrome");
assert.match(view, /Blocked — cannot verify/, "blocked surface says cannot-verify, calmly");
assert.match(view, /never healthy/, "view states the fail-closed rendering rule");
assert.match(view, /cache: "no-store"/, "reads are never cached — freshness is the contract");
// fetch failure itself fails closed
assert.match(view, /daemon-unreachable/, "fetch failure maps to a blocked state");
// banners render for ready states (fixture-data + stale)
assert.match(view, /SurfaceBanners banners=\{railState\.banners\}/, "banner strip present");
assert.match(view, /TraceDrawer/, "trace drawer renders pill evidence");
assert.match(view, /traceForWeave|traceForTension|traceForDegradedFamiliar/, "traces come from the view-model");
// summary + tallies are derived, never counted inline
assert.match(view, /weaveVerdict\(paneState\.data\)/, "the detail verdict comes from the view-model");
// #6749: explanations reachable by keyboard and touch, not only on hover.
assert.match(view, /<StatusPill pill=\{pillForCoherence\(paneState\.data\.coherence\)\} explain \/>/, "the weave's pill opens its meaning");
assert.match(view, /How to read this page/, "the glossary is one press away");
assert.doesNotMatch(rail, /title=\{pill\.detail\}/, "no pill explains itself only on hover");
assert.match(rail, /aria-haspopup="dialog"/, "an explained pill says it opens something");
assert.match(view, /weaveTallies\(entries, pendingCount \?\? 0\)/, "the overview counts come from the view-model");
// a blocked proposals read must not make a thread claim a decision is pending
assert.match(
  view,
  /if \(proposalsState\.kind !== "ready"\)\s*\n?\s*return \{ stagedByThread: map, pendingCount: null \}/,
  "an unverifiable queue yields neither a staged-thread claim nor a badge count",
);
// One pass over the queue feeds both consumers — they cannot disagree about
// what is pending.
assert.match(view, /const \{ stagedByThread, pendingCount \} = useMemo/, "queue derivation is memoised once");
// empty selection guidance keeps the referent binding
assert.match(view, /binds one protected surface to one\s+writer/, "thread referent stated in empty state");

// --- header chrome -----------------------------------------------------------
assert.match(chrome, /export function ThreadsHeader\(/, "both surfaces share one header");
assert.match(chrome, /href=\{MEMORIES_HREF\}/, "Weaves breadcrumbs back to Memories");
assert.match(chrome, /MEMORIES_HREF = "\/\?mode=grimoire"/, "the Memories parent path is the grimoire mode");
assert.match(chrome, /proposalsHref = "\/proposals"/, "Weaves exposes the nested proposal decision queue");
// #6746: selection, scope and view live in the URL, written through the
// history helpers so Next can still restore the entry.
assert.match(view, /parseWeavesQuery\(window\.location\.search\)/, "the URL restores the Weaves state");
assert.match(view, /pushHistoryUrl\(url\)/, "a new selection is a history entry");
assert.match(view, /replaceHistoryUrl\(url\)/, "scope and view changes replace the entry");
assert.match(view, /router\.push\(`\/proposals\?proposal=/, "Review it navigates in-app");
assert.doesNotMatch(view, /window\.location\.href =/, "no full-page navigation");
assert.match(chrome, /pendingCount !== null && pendingCount > 0/, "the badge is omitted when the queue is unverifiable");

// --- page shell --------------------------------------------------------------
assert.match(page, /AnalyticsPageShell/, "page mounts the standalone shell");
assert.match(page, /<WeavesView \/>/, "the surface owns its own chrome");
assert.match(page, /never healthy/, "page states the fail-closed rendering rule");

console.log("weave-rail wiring: all assertions passed");

// #6750: one audit read per weave, split per thread; early reads on intent.
assert.match(view, /fetch\(`\/api\/weaves\/\$\{encodeURIComponent\(weaveId\)\}\/audit`/, "one audit request per opened weave");
assert.doesNotMatch(view, /\/api\/threads\/\$\{encodeURIComponent\(thread\.id\)\}\/audit/, "no per-thread audit fan-out");
assert.match(view, /auditStatesFromBatch\(payload, ids\)/, "each thread is judged on its own envelope");
assert.match(view, /Date\.now\(\) - warm\.at < PREFETCH_TTL_MS/, "a prefetched read stands in only while young");
assert.match(rail, /onFocus=\{selected \? undefined : \(\) => onPrefetch\?\.\(weave\.id\)\}/, "focus reads a weave early, like hover");
