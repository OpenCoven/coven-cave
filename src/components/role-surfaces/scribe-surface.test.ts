import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  countWords,
  deskSummary,
  parseTags,
  readingTimeLabel,
  scribeStatus,
} from "./scribe-craft.ts";

const surface = readFileSync(new URL("./scribe-surface.tsx", import.meta.url), "utf8");
const register = readFileSync(new URL("./register.tsx", import.meta.url), "utf8");
const docs = readFileSync(new URL("../../../docs/role-surfaces.md", import.meta.url), "utf8");

// ── Craft rules (behavioral, real module) ────────────────────────────────────

test("countWords counts prose tokens, not markdown noise", () => {
  assert.equal(countWords(""), 0);
  assert.equal(countWords("   \n\t "), 0);
  assert.equal(countWords("one two  three\nfour"), 4);
  // Pure punctuation runs aren't words; tokens containing letters/digits are.
  assert.equal(countWords("— * … !!!"), 0);
  assert.equal(countWords("v2 release — 3 fixes"), 4);
});

test("readingTimeLabel rounds at ~200 wpm and stays honest when empty", () => {
  assert.equal(readingTimeLabel(0), "—");
  assert.equal(readingTimeLabel(120), "<1 min read");
  assert.equal(readingTimeLabel(200), "1 min read");
  assert.equal(readingTimeLabel(900), "5 min read");
});

test("parseTags splits like the Knowledge API does", () => {
  assert.deepEqual(parseTags(""), []);
  assert.deepEqual(parseTags("notes, systems  writing"), ["notes", "systems", "writing"]);
  assert.deepEqual(parseTags(" ,  , "), []);
});

test("deskSummary totals drafts, published entries, and words", () => {
  const summary = deskSummary([
    { body: "five words of honest prose", publishedId: "entry-1" },
    { body: "two words", publishedId: null },
    { body: "", publishedId: null },
  ]);
  assert.deepEqual(summary, { drafts: 3, published: 1, words: 7 });
});

test("scribeStatus reads ok on a clear desk and busy while drafting", () => {
  assert.deepEqual(scribeStatus({ drafts: 0, words: 0 }), { label: "desk clear", tone: "ok" });
  assert.deepEqual(scribeStatus({ drafts: 1, words: 40 }), { label: "1 draft · 40 words", tone: "busy" });
  assert.deepEqual(scribeStatus({ drafts: 3, words: 812 }), { label: "3 drafts · 812 words", tone: "busy" });
});

// ── Surface wiring (source pins) ─────────────────────────────────────────────

test("publishing writes real Knowledge Vault entries and republishes in place", () => {
  assert.match(surface, /fetch\("\/api\/knowledge"/);
  assert.match(surface, /method: "POST"/);
  assert.match(surface, /selected\.publishedId \? \{ id: selected\.publishedId \} : \{\}/);
  assert.match(surface, /scope: state\.scope === "global" \? "global" : \[familiarId\]/);
  assert.match(surface, /Republish/);
  assert.match(surface, /openGrimoireDoc\("knowledge"/);
});

test("source material comes from real memory and journal, published works from the vault", () => {
  assert.match(surface, /context\.memory\.listEntries\(\)/);
  // The desk belongs to one familiar, so it reads that familiar's own days.
  assert.match(surface, /fetch\(`\/api\/journal\?familiar=\$\{encodeURIComponent\(familiarId\)\}`/);
  assert.match(surface, /<li key=\{`\$\{day\.date\}\|\$\{day\.reflectedBy \?\? ""\}`\}>/, "rows key by day and familiar");
  // Rows open the familiar's own entry: a bare date can resolve to another
  // familiar's entry for the same day (review on #5723).
  assert.match(surface, /openGrimoireDoc\("journal", grimoireJournalId\(day\.date, day\.reflectedBy\)\)/);
  assert.match(surface, /\/api\/knowledge\?familiarId=\$\{encodeURIComponent\(familiarId\)\}/);
  assert.match(surface, /SurfaceEmpty/);
  assert.match(surface, /useRoleSurfaceState<ScribeState>/);
});

test("the desk exposes errors and state accessibly", () => {
  assert.doesNotMatch(
    surface,
    /<p role="alert" className="role-surface-hint">\s*\{publishError\}/,
    "the global assertive announcer owns publish failures",
  );
  assert.match(surface, /<p className="role-surface-hint">\s*\{publishError\}/);
  assert.match(surface, /aria-current=\{draft\.id === state\.selectedId/);
  assert.match(surface, /aria-pressed=\{state\.scope === "familiar"\}/);
  assert.match(surface, /aria-label="Draft body"/);
});

test("source and vault failures stay retryable and distinct from empty data", () => {
  assert.match(surface, /import[\s\S]*?\bSurfaceLoading\b[\s\S]*?from "\.\/surface-room"/);
  assert.match(surface, /import[\s\S]*?\bSurfaceError\b[\s\S]*?from "\.\/surface-room"/);
  assert.match(surface, /const \[sourcesError, setSourcesError\] = useState<string \| null>\(null\)/);
  assert.match(surface, /const loadSources = useCallback\(async \(\) =>/);
  assert.match(surface, /const \[journalError, setJournalError\] = useState<string \| null>\(null\)/);
  assert.match(surface, /const loadJournal = useCallback\(async \(\) =>/);
  assert.doesNotMatch(surface, /setJournalDays\(\[\]\)/);
  assert.match(surface, /const \[worksError, setWorksError\] = useState<string \| null>\(null\)/);
  assert.match(surface, /const loadWorks = useCallback\(async \(\) =>/);
  assert.doesNotMatch(surface, /setWorks\(\[\]\)/);
  assert.match(
    surface,
    /worksError\s*\?\s*\([\s\S]*?<SurfaceError[\s\S]*?onRetry=\{loadWorks\}[\s\S]*?\)\s*:\s*works == null\s*\?\s*\([\s\S]*?<SurfaceLoading/,
  );
  assert.match(surface, /works\.length === 0\s*\?\s*\([\s\S]*?<SurfaceEmpty/);
});

test("source retries ignore stale success and failure after a memory-context change", () => {
  assert.match(surface, /import \{[^}]*\buseRef\b[^}]*\} from "react"/);
  assert.match(surface, /const sourcesLoadSeq = useRef\(0\)/);
  assert.match(
    surface,
    /const seq = \+\+sourcesLoadSeq\.current;\s*setSources\(null\)/,
    "every source retry clears stale inventory while the fresh request is pending",
  );
  assert.match(
    surface,
    /const entries = await context\.memory\.listEntries\(\);\s*if \(seq !== sourcesLoadSeq\.current\) return;\s*setSources\(/,
  );
  assert.match(
    surface,
    /\} catch \{\s*if \(seq !== sourcesLoadSeq\.current\) return;\s*setSourcesError\("Couldn't load source material\."\)/,
  );
  assert.match(surface, /\}, \[context\.memory, familiarId\]\)/);
  assert.match(
    surface,
    /useEffect\(\(\) => \{\s*setSources\(null\);\s*void loadSources\(\);\s*return \(\) => \{\s*sourcesLoadSeq\.current \+= 1;\s*\};\s*\}, \[loadSources\]\)/,
  );
});

test("publishing announces outcomes and discard stays behind secondary disclosure", () => {
  assert.match(surface, /import \{ useAnnouncer \} from "@\/components\/ui\/live-region"/);
  assert.match(surface, /const \{ announce \} = useAnnouncer\(\)/);
  assert.match(surface, /announce\(`\$\{verb\} "\$\{title\}" to the Knowledge Vault\.`\)/);
  assert.match(surface, /setPublishError\(message\)[\s\S]*?announce\(message, "assertive"\)/);
  assert.match(surface, /<OverflowMenu ariaLabel="Draft actions">/);
  assert.match(surface, /<PopoverItem[\s\S]*?danger[\s\S]*?onSelect=\{discardSelected\}[\s\S]*?>[\s\S]*?Discard draft/);
  assert.doesNotMatch(surface, /<button[^>]*onClick=\{discardSelected\}[^>]*>[\s\S]*?Discard draft/);
});

test("compact discard reopens Drafts before restoring focus", () => {
  assert.match(surface, /const newDraftButtonRef = useRef<HTMLButtonElement \| null>\(null\)/);
  assert.match(surface, /const restoreDraftFocusRef = useRef\(false\)/);
  assert.match(surface, /const \[leftRailExpanded, setLeftRailExpanded\] = useState\(false\)/);
  assert.match(
    surface,
    /const \[rightRailExpanded, setRightRailExpanded\] = useActiveSelectionRail\(state\.selectedId\)/,
  );
  assert.match(
    surface,
    /const setDraftsExpanded = \(next: boolean\) => \{\s*setLeftRailExpanded\(next\);\s*if \(next\) setRightRailExpanded\(false\);\s*\}/,
  );
  assert.match(
    surface,
    /const setPublishingExpanded = \(next: boolean\) => \{\s*setRightRailExpanded\(next\);\s*if \(next\) setLeftRailExpanded\(false\);\s*\}/,
  );
  assert.match(
    surface,
    /patch\(\{ drafts: \[draft, \.\.\.state\.drafts\], selectedId: draft\.id \}\);\s*setPublishingExpanded\(true\)/,
  );
  assert.match(
    surface,
    /const discardSelected = \(\) => \{[\s\S]*?const title = selected\.title\.trim\(\) \|\| "Untitled";[\s\S]*?setPublishingExpanded\(false\);[\s\S]*?setDraftsExpanded\(true\);[\s\S]*?restoreDraftFocusRef\.current = true;[\s\S]*?patch\([\s\S]*?announce\(`Discarded draft "\$\{title\}"\.`\)/,
  );
  assert.match(
    surface,
    /useEffect\(\(\) => \{\s*if \(!restoreDraftFocusRef\.current\) return;\s*restoreDraftFocusRef\.current = false;\s*const focusFrame = requestAnimationFrame\(\(\) => newDraftButtonRef\.current\?\.focus\(\)\);\s*return \(\) => cancelAnimationFrame\(focusFrame\);\s*\}, \[state\.drafts\]\)/,
  );
  assert.match(
    surface,
    /<CovenButton\s+variant="outline"\s+density="compact"\s+ref=\{newDraftButtonRef\}\s+type="button"\s+className="focus-ring"\s+onClick=\{newDraft\}\s*>/,
  );
  assert.match(
    surface,
    /<SurfaceRail\s+side="left"\s+label="Drafts and sources"\s+expanded=\{leftRailExpanded\}\s+onExpandedChange=\{setDraftsExpanded\}/,
  );
  assert.match(
    surface,
    /<SurfaceRail\s+side="right"\s+label="Publishing"\s+expanded=\{rightRailExpanded\}\s+onExpandedChange=\{setPublishingExpanded\}/,
  );
});

test("registration names the Writing Desk with its own accent and drawer chrome", () => {
  assert.match(register, /id: SCRIBE_SURFACE_ID/);
  assert.match(register, /role: "scribe"/);
  assert.match(register, /title: "Writing Desk"/);
  assert.match(register, /iconName: "ph:feather"/);
  assert.match(register, /accentHue: 320/);
  assert.match(register, /combo: "mod\+shift\+d",\s*\n\s*description: "Toggle the published works drawer"/);
  assert.match(register, /scribeStatus\(deskSummary\(/);
});

test("the Writing Desk is documented as an initial room", () => {
  assert.match(docs, /\*\*Writing Desk\*\* \(`scribe-writing-desk`, role `scribe`\)/);
});
