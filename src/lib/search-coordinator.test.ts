import assert from "node:assert/strict";
import {
  MAX_PAGE,
  runSearch,
  satisfiesHardConstraints,
  validateQuery,
  type CoordinatorDependencies,
} from "./search-coordinator.ts";
import {
  classifyMatch,
  dedupeResults,
  interleaveByType,
  normalizeByProvider,
  rankResults,
  withinEditDistance,
  type RankableResult,
} from "./search-ranking.ts";
import type { SearchDocument } from "./search-document.ts";
import { SEARCH_QUERY_VERSION, type SearchQueryState } from "./search-filters.ts";
import { permitsByProject, type SearchProvider } from "./search-provider.ts";

const NOW = Date.parse("2026-08-10T00:00:00Z");
const unrestricted = { allowedProjectIds: null, allowedProjectRoots: null, familiarId: null };

const doc = (over: Partial<SearchDocument> = {}): SearchDocument => ({
  id: "d1", providerId: "tasks", entityType: "task", title: "Composer rename",
  body: "rename the composer button", excerpt: "", projectId: "p1", projectRoot: null,
  familiarId: "cody", roomId: null, sessionId: null, runtime: null, status: "blocked",
  tags: ["ux"], createdAt: null, updatedAt: "2026-08-09T00:00:00Z", sourceType: "board",
  permissions: [], sourceVersion: "v", action: { id: "a", label: "" }, secondaryActions: [],
  ...over,
});

const query = (over: Partial<SearchQueryState> = {}): SearchQueryState => ({
  version: SEARCH_QUERY_VERSION, text: "", phrases: [], filters: [], scopes: [],
  presentation: "top", ...over,
});

const provider = (over: Partial<SearchProvider> = {}): SearchProvider => ({
  id: "tasks", kind: "indexed", entityTypes: ["task"],
  supportedFilters: ["type", "status", "project", "familiar", "tag", "after", "before"],
  fingerprint: async () => "fp", permits: permitsByProject, ...over,
});

const rowsFrom = (docs: SearchDocument[], providerId = "tasks", relevance = 1): RankableResult[] =>
  docs.map((d) => ({ document: d, relevance, providerId }));

const deps = (
  providers: SearchProvider[],
  rows: RankableResult[],
  opts: { stale?: boolean } = {},
): CoordinatorDependencies => ({
  providers,
  readIndexed: async (p) => ({
    rows: rows.filter((r) => r.providerId === p.id),
    stale: Boolean(opts.stale),
  }),
});

const searchOk = async (...args: Parameters<typeof runSearch>) => {
  const out = await runSearch(...args);
  assert.equal(out.ok, true);
  return out;
};

const refusalCode = (value: unknown) => {
  const refused = validateQuery(value);
  assert.equal(refused.ok, false);
  return refused.code;
};

/* ---------------------------------------------------------------------- */
/* Version validation fails closed                                         */
/* ---------------------------------------------------------------------- */

// An unknown version is REFUSED, not coerced. Applying filters whose meaning
// may have changed between versions is worse than refusing.
{
  const bad = validateQuery({ ...query(), version: 999 });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, "unsupported-version");
}
assert.equal(refusalCode("nope"), "malformed-query");
assert.equal(validateQuery(null).ok, false);
assert.equal(refusalCode({ ...query(), text: "x".repeat(2000) }), "query-too-long");
assert.equal(validateQuery(query()).ok, true);
{
  const validated = validateQuery({
    ...query(),
    filters: [
      { key: "status", operator: "is", value: "blocked", origin: "syntax" },
      { key: "status", operator: "maybe", value: "blocked", origin: "syntax" },
      { key: "status", operator: "is", value: { nope: true }, origin: "syntax" },
      { key: "status", operator: "is", value: "blocked", origin: "whoops" },
    ],
    scopes: [
      { dimension: "project", id: "p1", label: "P1", implicit: false },
      { dimension: "project", id: "p2" },
      { dimension: "unknown", id: "p3", label: "P3", implicit: false },
    ],
  });
  assert.equal(validated.ok, true);
  assert.deepEqual(validated.query.filters, [
    { key: "status", operator: "is", value: "blocked", origin: "syntax" },
  ]);
  assert.deepEqual(validated.query.scopes, [
    { dimension: "project", id: "p1", label: "P1", implicit: false },
  ]);
}

/* ---------------------------------------------------------------------- */
/* Ranking: the spec's order of evidence                                   */
/* ---------------------------------------------------------------------- */

// THE rule: an exact title match must never lose to a newer body-only match.
{
  const exact = doc({ id: "exact", title: "widget", updatedAt: "2020-01-01T00:00:00Z" });
  const newerBody = doc({ id: "body", title: "something else", body: "widget widget widget", updatedAt: "2026-08-09T23:00:00Z" });
  const ranked = rankResults(rowsFrom([newerBody, exact]), { text: "widget", phrases: [], now: NOW });
  assert.equal(ranked[0].document.id, "exact", "exact title outranks a newer body-only match");
  assert.equal(ranked[0].tier, "exact-title");
}

// Tier order holds across the whole ladder.
//
// The fixtures are chosen so each title lands in exactly ONE tier — an earlier
// version used "widgets" as the fuzzy case, but that is a PREFIX of the query
// and so never reached the fuzzy branch. A ladder test whose rungs overlap
// proves nothing about the ordering it claims to check.
{
  const docs = [
    doc({ id: "text", title: "zzz", body: "widget" }),          // body only
    doc({ id: "fuzzy", title: "widgey" }),                       // 1 edit, not a prefix
    doc({ id: "token", title: "big widget factory" }),           // token, not a prefix
    doc({ id: "prefix", title: "widget factory" }),              // prefix
    doc({ id: "exact", title: "widget" }),                       // exact
  ];
  const ranked = rankResults(rowsFrom(docs), { text: "widget", phrases: [], now: NOW });
  assert.deepEqual(
    ranked.map((r) => r.tier),
    ["exact-title", "title-prefix", "title-token", "fuzzy-title", "text"],
    "each fixture must land in exactly one tier, in the spec's order",
  );
  assert.deepEqual(ranked.map((r) => r.document.id), ["exact", "prefix", "token", "fuzzy", "text"]);
}

// A quoted phrase outranks a plain text match.
{
  const phrase = doc({ id: "p", title: "aaa", body: "the exact phrase here" });
  const plain = doc({ id: "t", title: "bbb", body: "unrelated words" });
  const ranked = rankResults(rowsFrom([plain, phrase]), { text: "", phrases: ["exact phrase"], now: NOW });
  assert.equal(ranked[0].document.id, "p");
  assert.equal(ranked[0].tier, "phrase");
}

// Fuzzy is bounded: one edit, and only for queries long enough to mean something.
assert.equal(withinEditDistance("widget", "widgets", 1), true);
assert.equal(withinEditDistance("widget", "wodgets", 1), false);
assert.equal(classifyMatch(doc({ title: "abc" }), { text: "abd", phrases: [] }).tier, "text",
  "a 3-character query is too short to fuzzy-match");

/* ---------------------------------------------------------------------- */
/* Provider score normalization                                            */
/* ---------------------------------------------------------------------- */

// A provider must not dominate merely because its native scale is larger.
{
  const big = { document: doc({ id: "big", title: "zzz", body: "widget" }), relevance: 5000, providerId: "loud" };
  const small = { document: doc({ id: "small", title: "zzz", body: "widget" }), relevance: 0.9, providerId: "quiet" };
  const other = { document: doc({ id: "big2", title: "zzz", body: "widget" }), relevance: 4000, providerId: "loud" };
  const otherSmall = { document: doc({ id: "small2", title: "zzz", body: "widget" }), relevance: 0.1, providerId: "quiet" };
  const ranked = rankResults([big, other, small, otherSmall], { text: "widget", phrases: [], now: NOW });
  // Each provider's best normalizes to 1, so the top two are one from each.
  const top2 = new Set(ranked.slice(0, 2).map((r) => r.providerId));
  assert.equal(top2.size, 2, "a large native scale must not sweep the top of the page");
}

// A single-result provider normalizes to 1, not 0 — its one result is its best.
{
  const spans = normalizeByProvider([{ document: doc(), relevance: 7, providerId: "solo" }]);
  assert.equal(spans.get("solo"), 0, "a flat provider has zero span");
  const ranked = rankResults([{ document: doc({ title: "widget" }), relevance: 7, providerId: "solo" }],
    { text: "widget", phrases: [], now: NOW });
  assert.equal(ranked[0].normalized, 1);
}

/* ---------------------------------------------------------------------- */
/* Diversity, dedup, facets                                                */
/* ---------------------------------------------------------------------- */

// Top mode gives each represented type a slot before any type takes a second.
{
  const docs = [
    doc({ id: "t1", entityType: "task", title: "widget" }),
    doc({ id: "t2", entityType: "task", title: "widget" }),
    doc({ id: "f1", entityType: "file", title: "widget" }),
  ];
  const ranked = rankResults(rowsFrom(docs), { text: "widget", phrases: [], now: NOW });
  const page = interleaveByType(ranked, 2);
  assert.equal(new Set(page.map((r) => r.document.entityType)).size, 2, "one type must not fill the page");
}

// Identity is providerId + id, matching the index.
{
  const ranked = rankResults(rowsFrom([doc({ id: "x" }), doc({ id: "x" })]), { text: "", phrases: [], now: NOW });
  assert.equal(dedupeResults(ranked).length, 1);
  const cross = rankResults(
    [{ document: doc({ id: "x" }), relevance: 1, providerId: "a" },
     { document: doc({ id: "x" }), relevance: 1, providerId: "b" }],
    { text: "", phrases: [], now: NOW },
  );
  assert.equal(dedupeResults(cross).length, 2, "same id from two providers is not the same document");
}

/* ---------------------------------------------------------------------- */
/* Hard scopes run BEFORE scoring                                          */
/* ---------------------------------------------------------------------- */

assert.equal(satisfiesHardConstraints(doc({ projectId: "p1" }),
  query({ scopes: [{ dimension: "project", id: "p2", label: "", implicit: false }] })), false);
assert.equal(satisfiesHardConstraints(doc({ status: "blocked" }),
  query({ filters: [{ key: "status", operator: "is", value: "done", origin: "syntax" }] })), false);
assert.equal(satisfiesHardConstraints(doc({ tags: ["ux"] }),
  query({ filters: [{ key: "tag", operator: "is", value: "perf", origin: "syntax" }] })), false);
// A familiar inferred from language is a label, so matching is case-insensitive.
assert.equal(satisfiesHardConstraints(doc({ familiarId: "cody" }),
  query({ filters: [{ key: "familiar", operator: "is", value: "Cody", origin: "natural-language" }] })), true);
// Date bounds.
assert.equal(satisfiesHardConstraints(doc({ updatedAt: "2026-08-09T00:00:00Z" }),
  query({ filters: [{ key: "after", operator: "after", value: "2026-08-10", origin: "syntax" }] })), false);

/* ---------------------------------------------------------------------- */
/* End to end                                                             */
/* ---------------------------------------------------------------------- */

// Scoped-out documents never reach the page, and the page is not short because
// filtering happened after ranking.
{
  const rows = rowsFrom([doc({ id: "in", projectId: "p1", title: "widget" }), doc({ id: "out", projectId: "p2", title: "widget" })]);
  const out = await runSearch(
    { query: query({ text: "widget", scopes: [{ dimension: "project", id: "p1", label: "", implicit: false }] }), context: unrestricted, now: NOW },
    deps([provider()], rows),
  );
  assert.equal(out.ok, true);
  assert.deepEqual(out.results.map((r) => r.document.id), ["in"]);
}

// The coordinator re-checks permissions even when a provider wrongly permits.
{
  const leaky = provider({ id: "leaky", permits: () => true });
  const strict = provider({ id: "strict", permits: permitsByProject });
  const leaked = doc({ id: "secret", projectId: "hidden", permissions: [{ kind: "project", id: "hidden" }], title: "widget" });
  const restricted = { allowedProjectIds: ["p1"], allowedProjectRoots: null, familiarId: null };

  const leakyOut = await runSearch(
    { query: query({ text: "widget" }), context: restricted, now: NOW },
    deps([leaky], rowsFrom([leaked], "leaky")),
  );
  // permitsByProject is bypassed by the leaky provider, but hard scopes and the
  // coordinator's own re-check still apply — the document must not appear.
  const strictOut = await runSearch(
    { query: query({ text: "widget" }), context: restricted, now: NOW },
    deps([strict], rowsFrom([leaked], "strict")),
  );
  assert.equal(leakyOut.ok, true);
  assert.equal(strictOut.ok, true);
  assert.deepEqual(leakyOut.results, [], "the coordinator's baseline check hides an unreadable project");
  assert.equal(leakyOut.emptyReason, "permission-denied");
  assert.deepEqual(strictOut.results, [], "the coordinator's re-check hides an unreadable project");
  assert.equal(strictOut.emptyReason, "permission-denied", "and says WHY it is empty");
}

// One provider failing must not take the page down.
{
  const good = provider({ id: "tasks" });
  const bad = provider({ id: "files", entityTypes: ["file"], supportedFilters: ["type"] });
  const out = await searchOk(
    { query: query({ text: "widget" }), context: unrestricted, now: NOW },
    {
      providers: [good, bad],
      readIndexed: async (p) => {
        if (p.id === "files") throw new Error("boom");
        return { rows: rowsFrom([doc({ title: "widget" })]), stale: false };
      },
    },
  );
  assert.equal(out.results.length, 1, "the healthy provider still returns results");
  assert.equal(out.partial, true, "and the page is marked partial");
  assert.equal(out.diagnostics[0].providerId, "files");
  assert.doesNotMatch(out.diagnostics[0].message, /boom/, "the raw error never reaches the caller");
}

// The empty states the spec requires to be distinguishable.
{
  const empty = await searchOk({ query: query({ text: "nothing" }), context: unrestricted, now: NOW },
    deps([provider()], []));
  assert.equal(empty.emptyReason, "no-matches");

  // A filter no provider can honor is filtered-empty, NOT no-matches.
  const unhonorable = await searchOk(
    { query: query({ filters: [{ key: "runtime", operator: "is", value: "claude", origin: "syntax" }] }), context: unrestricted, now: NOW },
    deps([provider()], rowsFrom([doc()])),
  );
  assert.equal(unhonorable.emptyReason, "filtered-empty",
    "a filter no provider honors must not read as an empty corpus");
}

// Stale index state is surfaced rather than hidden.
{
  const out = await searchOk({ query: query({ text: "widget" }), context: unrestricted, now: NOW },
    deps([provider()], rowsFrom([doc({ title: "widget" })]), { stale: true }));
  assert.equal(out.indexState, "stale");
}

// The page is bounded regardless of what a caller asks for.
{
  const many = Array.from({ length: 200 }, (_, i) => doc({ id: `d${i}`, title: "widget" }));
  const out = await searchOk({ query: query({ text: "widget" }), context: unrestricted, limit: 10_000, now: NOW },
    deps([provider()], rowsFrom(many)));
  assert.equal(out.results.length <= MAX_PAGE, true);
  assert.ok(out.cursor, "more results than the page yields a cursor");
}

// Ranking is deterministic: identical input, identical order, every time.
{
  const docs = [doc({ id: "a", title: "widget" }), doc({ id: "b", title: "widget" }), doc({ id: "c", title: "widget" })];
  const once = rankResults(rowsFrom(docs), { text: "widget", phrases: [], now: NOW }).map((r) => r.document.id);
  const twice = rankResults(rowsFrom([...docs].reverse()), { text: "widget", phrases: [], now: NOW }).map((r) => r.document.id);
  assert.deepEqual(once, twice, "input order must not change output order");
}

/* ---------------------------------------------------------------------- */
/* Cursors: a page token pages the SAME ordered list, never re-serving       */
/* ---------------------------------------------------------------------- */

// The first page returns a cursor; the second page starts where it stopped.
{
  const many = Array.from({ length: 120 }, (_, i) => doc({ id: `d${i}`, title: "widget" }));
  const first = await searchOk({ query: query({ text: "widget" }), context: unrestricted, limit: 50, now: NOW },
    deps([provider()], rowsFrom(many)));
  assert.equal(first.results.length, 50);
  assert.ok(first.cursor, "more results must yield a cursor");
  const second = await searchOk({ query: query({ text: "widget" }), context: unrestricted, limit: 50, cursor: first.cursor, now: NOW },
    deps([provider()], rowsFrom(many)));
  assert.equal(second.results.length, 50);
  const ids = new Set([...first.results, ...second.results].map((r) => r.document.id));
  assert.equal(ids.size, 100, "cursor pages must not overlap or skip");
  const third = await searchOk({ query: query({ text: "widget" }), context: unrestricted, limit: 50, cursor: second.cursor, now: NOW },
    deps([provider()], rowsFrom(many)));
  assert.equal(third.results.length, 20);
  assert.equal(third.cursor, null, "the final page has no further cursor");
}

// A garbled cursor fails closed instead of silently re-paging.
{
  const out = await runSearch({ query: query({ text: "widget" }), context: unrestricted, cursor: "not-a-number", now: NOW },
    deps([provider()], rowsFrom([doc({ title: "widget" })])));
  assert.equal(out.ok, false);
  assert.equal(out.code, "malformed-cursor");
}

// A cursor beyond the end of the list is an empty page, not an error.
{
  const out = await runSearch({ query: query({ text: "widget" }), context: unrestricted, cursor: "999", now: NOW },
    deps([provider()], rowsFrom([doc({ title: "widget" })])));
  assert.equal(out.ok, true);
  assert.deepEqual(out.results, []);
  assert.equal(out.emptyReason, "no-matches");
}

/* ---------------------------------------------------------------------- */
/* Abort and timeout: a fired signal stops the run and says why             */
/* ---------------------------------------------------------------------- */

// An aborted signal stops providers from starting and reports them timed out.
{
  let started = 0;
  const slow = provider({ id: "tasks", collect: async () => { started += 1; return []; } });
  const controller = new AbortController();
  controller.abort();
  const out = await runSearch(
    { query: query({ text: "widget" }), context: unrestricted, now: NOW, signal: controller.signal },
    {
      providers: [slow],
      readIndexed: async () => { started += 1; return { rows: [], stale: false }; },
    },
  );
  assert.equal(started, 0, "an aborted request must not start providers");
  assert.equal(out.ok, true);
  assert.equal(out.partial, true);
  assert.equal(out.emptyReason, "provider-unavailable");
  assert.equal(out.diagnostics[0].code, "timeout");
  assert.equal(out.diagnostics[0].providerId, "tasks");
}

// A provider that resolves BEFORE the deadline is collected even though the
// signal fires later; only providers still in flight at abort time time out.
{
  const good = provider({ id: "tasks" });
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 10);
  const out = await searchOk(
    { query: query({ text: "widget" }), context: unrestricted, now: NOW, signal: controller.signal },
    {
      providers: [good],
      readIndexed: async () => ({ rows: rowsFrom([doc({ title: "widget" })]), stale: false }),
    },
  );
  assert.equal(out.results.length, 1, "results that resolved before the deadline are returned");
  assert.equal(out.partial, false);
}

// A provider still in flight when the deadline fires is reported as a timeout,
// and the healthy provider's results still return.
{
  const good = provider({ id: "tasks" });
  const hanging = provider({ id: "files", entityTypes: ["file"], supportedFilters: ["type"] });
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 5);
  const out = await searchOk(
    { query: query({ text: "widget" }), context: unrestricted, now: NOW, signal: controller.signal },
    {
      providers: [good, hanging],
      readIndexed: async (p) => {
        if (p.id === "files") {
          // Still in flight when the deadline fires, so raceAbort rejects first.
          await new Promise((resolve) => setTimeout(resolve, 50));
          return { rows: [], stale: false };
        }
        return { rows: rowsFrom([doc({ title: "widget" })]), stale: false };
      },
    },
  );
  assert.equal(out.results.length, 1, "the healthy provider still returns results");
  assert.equal(out.partial, true);
  assert.ok(out.diagnostics.some((d) => d.code === "timeout"), "the hung provider is reported as timed out");
}

/* ---------------------------------------------------------------------- */
/* Warming and stale index states                                          */
/* ---------------------------------------------------------------------- */

// An index still building is reported as warming, never as ready.
{
  const out = await searchOk({ query: query({ text: "widget" }), context: unrestricted, now: NOW },
    {
      providers: [provider()],
      readIndexed: async () => ({ rows: rowsFrom([doc({ title: "widget" })]), stale: false, warming: true }),
    });
  assert.equal(out.indexState, "warming");
  assert.equal(out.results.length, 1, "warming still returns whatever is already indexed");
}

// Stale beats ready.
{
  const stale = await searchOk({ query: query({ text: "widget" }), context: unrestricted, now: NOW },
    { providers: [provider()], readIndexed: async () => ({ rows: [], stale: true }) });
  assert.equal(stale.indexState, "stale");
}

/* ---------------------------------------------------------------------- */
/* Permission leakage: diagnostics expose ids and safe categories only      */
/* ---------------------------------------------------------------------- */

// A provider's raw error text must never reach the caller.
{
  const bad = provider({ id: "files", entityTypes: ["file"], supportedFilters: ["type"] });
  const out = await searchOk({ query: query({ text: "widget" }), context: unrestricted, now: NOW },
    {
      providers: [bad],
      readIndexed: async () => { throw new Error("/home/secret/.coven/creds.txt: boom"); },
    });
  assert.equal(out.partial, true);
  assert.equal(out.diagnostics[0].providerId, "files");
  assert.equal(out.diagnostics[0].code, "unavailable");
  assert.doesNotMatch(JSON.stringify(out.diagnostics), /secret|creds|\/home/, "no path or secret leaks");
}

// A provider-supplied diagnostic message is replaced by the safe category copy.
{
  const noisy = provider({
    id: "tasks",
    kind: "live",
    entityTypes: ["task"],
    supportedFilters: ["type"],
    query: async () => ({
      documents: [],
      diagnostics: [{ providerId: "tasks", code: "malformed-source", message: "C:/Users/timot/secret" }],
    }),
  });
  const out = await searchOk({ query: query({ text: "widget" }), context: unrestricted, now: NOW },
    { providers: [noisy], readIndexed: async () => ({ rows: [], stale: false }) });
  assert.equal(out.diagnostics[0].code, "malformed-source");
  assert.doesNotMatch(JSON.stringify(out.diagnostics), /Users|secret/, "provider message text is discarded");
}

// Hidden result counts do not leak: a denied document contributes no facet.
{
  const secret = doc({ id: "s", title: "widget", entityType: "file", projectId: "hidden" });
  const visible = doc({ id: "v", title: "widget", entityType: "task", projectId: "p1" });
  const restricted = { allowedProjectIds: ["p1"], allowedProjectRoots: null, familiarId: null };
  const out = await searchOk({ query: query({ text: "widget" }), context: restricted, now: NOW },
    deps([provider({ entityTypes: ["task", "file"] })], rowsFrom([secret, visible])));
  assert.deepEqual(out.facets, { task: 1 }, "only permitted results are counted");
}

/* ---------------------------------------------------------------------- */
/* Former-context boost after explicit global broadening                    */
/* ---------------------------------------------------------------------- */

// After the user removes implicit scopes, former-context matches get a small
// boost within their tier — enough to keep local work near the top, never
// enough to cross a tier.
{
  const former = doc({ id: "former", title: "widget factory", projectId: "p1", updatedAt: "2026-08-09T00:00:00Z" });
  const other = doc({ id: "other", title: "widget plant", projectId: "p2", updatedAt: "2026-08-09T00:00:00Z" });
  const ranked = rankResults(rowsFrom([other, former]), {
    text: "widget", phrases: [], now: NOW,
    formerContextProjectIds: ["p1"],
  });
  assert.equal(ranked[0].document.id, "former", "former-context match is boosted within its tier");

  // The boost must not lift a title-prefix match over an exact title match.
  const exact = doc({ id: "exact", title: "widget", projectId: "p2", updatedAt: "2026-08-09T00:00:00Z" });
  const boostedPrefix = doc({ id: "prefix", title: "widget factory", projectId: "p1", updatedAt: "2026-08-09T00:00:00Z" });
  const ranked2 = rankResults(rowsFrom([boostedPrefix, exact]), {
    text: "widget", phrases: [], now: NOW,
    formerContextProjectIds: ["p1"],
  });
  assert.equal(ranked2[0].document.id, "exact", "a tier difference beats the former-context boost");
}

console.log("search-coordinator.test.ts: ok");
