// @ts-nocheck
// Source pins for the Chat.dc.html session redesign (turn 2 "hybrid"):
//
//   2a — title row in the display serif, a slim mono context row beneath it,
//        full-width suggestion pills, and a user turn that reads as a card in
//        the reading column instead of a right-aligned accent bubble.
//   2b — the new-session page leads with a mono eyebrow and one serif line,
//        then a "Start from" launcher over work that already exists.
//   rail — session rows carry a state tick; groups carry a count and a rule.
//
// These pin the contracts the redesign depends on, not every declaration:
// which facts each row is allowed to state, and that it states them once.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

const contextRow = readFileSync(new URL("./chat-session-context-row.tsx", import.meta.url), "utf8");
const chatView = [
  readFileSync(new URL("./chat-view.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-header.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-composer-dock.tsx", import.meta.url), "utf8"),
].join("\n");
const chatViewActivity = readFileSync(new URL("./chat-view/chat-view-activity.tsx", import.meta.url), "utf8");
const emptyState = readFileSync(new URL("./chat-empty-state.tsx", import.meta.url), "utf8");
const sidebar = readFileSync(new URL("./workspace-sidebar.tsx", import.meta.url), "utf8");
const sidebarMinimal = readFileSync(new URL("./sidebar-minimal.tsx", import.meta.url), "utf8");
// Facade sheets resolve to their effective content: run-tests.mjs loads
// scripts/css-source-contract-hook.cjs, which patches readFileSync so
// cave-chat.css yields everything it @imports. Run these files through the
// runner — invoking them bare skips the hook and fails for the wrong reason.
const styles = ["cave-chat", "chat-list"]
  .map((sheet) => readFileSync(new URL(`../styles/${sheet}.css`, import.meta.url), "utf8"))
  .join("\n");
const shellNav = readFileSync(new URL("../styles/globals/shell-navigation.css", import.meta.url), "utf8");

test("2a ③ — the context stats ride the title row, from the same facts as the header", () => {
  // #5953: the stats were a band under the header; they sit in the title row's
  // status cluster now, between the identity and the actions.
  assert.match(
    chatView,
    /<div className="cave-chat-header-status">\s*\{sessionId !== null \|\| turns\.length > 0 \? \(\s*<ChatSessionContextRow/,
    "the stats open the title row's status cluster",
  );
  const headerStart = chatView.indexOf('<header className="cave-chat-linear-header');
  const headerEnd = chatView.indexOf("</header>", headerStart);
  const statsAt = chatView.indexOf("<ChatSessionContextRow");
  assert.ok(headerStart < statsAt && statsAt < headerEnd, "inside the header, not a band under it");
  // One derivation for the model: the header meta line and the context row
  // must never disagree about which model answered.
  assert.match(
    chatView,
    /const contextRowModel = responseMetadataModel\(displayResponseMetadata\);/,
    "the row's model comes only from the same current response metadata as the header",
  );
  // 2b: a brand-new chat renders NO context band — the new-session dashboard
  // already states the harness and model, so a lone model chip would repeat it.
  assert.match(
    chatView,
    /\{sessionId !== null \|\| turns\.length > 0 \? \(\s*\n\s*<ChatSessionContextRow/,
    "the band waits for a session or a first turn before it renders",
  );
});

test("2a ③ — the row is presentation over a pure model and never renders empty chrome; project/branch/model chips were dropped as redundant with the header identity line", () => {
  assert.match(
    contextRow,
    /import \{\s*\n\s*chatContextStats,/,
    "stats derive from the pure chat-session-context model",
  );
  assert.doesNotMatch(
    contextRow,
    /chatContextChips/,
    "the row no longer renders project/branch/model/cwd chips — the header identity line already states them",
  );
  assert.doesNotMatch(
    contextRow,
    /ProjectPickerPopover/,
    "the project selector was dropped from this row along with the other chips",
  );
  assert.match(
    contextRow,
    /if \(!stats\.length\) return null;/,
    "a session with no facts yet renders no band at all",
  );
  assert.match(
    contextRow,
    /<div className="cave-chat-context-row" role="group" aria-label="Session context">/,
    "the context row exposes its accessible name through a semantic group",
  );
  // #6927 item 4: one popover for the run, opened from the run summary. The
  // row's facts open nothing of their own.
  assert.doesNotMatch(contextRow, /<Popover|<button/, "usage facts carry no second popover");
  assert.match(contextRow, /export function RunTotalsBreakdown\(/, "the chat's breakdown renders inside the run summary");
  assert.match(chatViewActivity, /<h3 id=\{`\$\{panelId\}-chat`\}[^>]*>This chat<\/h3>\s*<RunTotalsBreakdown totals=\{totals\} \/>/, "under its own This chat heading");
});

test("2a ③ — the instrument strip keeps every metric reachable at narrow widths", () => {
  assert.match(
    styles,
    /\.cave-chat-context-row\s*\{[\s\S]*?overflow-x:\s*auto/,
    "the detail row scrolls horizontally instead of deleting metrics",
  );
  // Context fill has one home, the composer meter (#5944). The strip and the
  // title line used to repeat it, and on a run total each read a different red.
  assert.doesNotMatch(contextRow, /stat\.id === "context"/, "the strip carries no context card");
  assert.doesNotMatch(styles, /\.cave-chat-context-breakdown__bar/, "the context card's segmented bar is gone with it");
  assert.doesNotMatch(chatView, /<ContextMeterChip\b/, "the title line's hover cluster carries no context meter");
  // The composer renders the one context meter: in the control row on phones,
  // in the chips row from tablet width up (#5954 E-b2) — never both.
  assert.equal(chatView.match(/<ComposerContextMeter\b/g)?.length, 2, "one meter site per width branch");
  assert.match(chatView, /\{composerOnEdge \? \(\s*<ComposerContextMeter/, "the phone branch renders it in the control row");
  assert.match(chatView, /\{!composerOnEdge \? \(\s*<ComposerContextMeter/, "the wider branch renders it in the chips row");
  // The rule BODY is [^}]* rather than [\s\S]*?: `styles` is the whole expanded
  // facade, so a body that may cross `}` matches an @media here, this selector
  // there, and a `display: none` from an unrelated rule in a different imported
  // file — which is exactly what it did when cave-w716g added
  // `.cave-runrail--narrow { display: none }`. The intent is unchanged and still
  // pinned below: display:none INSIDE this rule, inside that media query.
  assert.doesNotMatch(
    styles,
    /@media \(max-width: 900px\)[\s\S]*?\.cave-chat-context-row__stats\s*\{[^}]*display:\s*none/,
    "narrow panes do not hide the right-side metrics",
  );
});

test("2a — the title row and turn names wear the display serif", () => {
  assert.match(
    styles,
    /\.cave-chat-meta-line \.cave-chat-title button,\s*\n\.cave-chat-meta-line \.cave-chat-title-input \{[\s\S]*?font-family: var\(--font-serif/,
    "the session title reads in EB Garamond in both display and edit modes",
  );
  assert.match(
    styles,
    /\.cave-chat-linear \.cave-linear-turn--assistant \.cave-linear-turn-name \{[\s\S]*?font-family: var\(--font-serif/,
    "the familiar's name in a turn is the second identity moment",
  );
});

test("2a ⑤ — the composer omits the recommendation-card band", () => {
  assert.doesNotMatch(
    styles,
    /\.cave-chat-followups/,
    "composer-specific recommendation chrome stays removed",
  );
  // The shared in-turn chip grammar (intrinsic width, count-keyed row) is
  // untouched.
  assert.doesNotMatch(
    styles.match(/^\.cave-next-path \{[\s\S]*?\n\}/m)?.[0] ?? "",
    /flex: 1 1 0/,
    "in-turn next-path chips keep their intrinsic width",
  );
});

test("2a ④ — the user turn is a card in the reading column, not a right-aligned bubble", () => {
  const bubble = styles.match(/\.cave-chat-linear \.cave-bubble-user \{[\s\S]*?\n\}/g)?.at(-1) ?? "";
  assert.match(bubble, /border-radius: var\(--radius-card\)/, "uniform 12px corners");
  assert.match(bubble, /background: color-mix\(in oklch, var\(--accent-presence\) 7%, var\(--bg-raised\)\)/, "raised fill with a subtle presence tint");
  assert.doesNotMatch(bubble, /14px 14px 4px 14px/, "the old tail-cornered bubble is gone");
  // #5954: sized to its content, up to ~80% of the column, instead of a
  // full-width card for a one-line message.
  assert.match(bubble, /width: fit-content;/, "a short message gets a short card");
  assert.match(bubble, /max-width: min\(80%, 800px\);/, "a long one stops at about 80% of the column");
});

test("2b — the new session leads with a mono eyebrow and one serif line", () => {
  assert.match(
    emptyState,
    /className="cave-chat-empty-eyebrow">\{`New session · \$\{familiar\.display_name\}`\}/,
    "the eyebrow names the session and its familiar",
  );
  assert.match(
    emptyState,
    /<p className="cave-chat-empty-hero">\s*\n\s*\{project \? "Brief the familiar" : "What should we begin\?"\}/,
    "the hero line states what the page is for and flips once a project is chosen",
  );
  assert.match(
    styles,
    /\.cave-chat-empty-hero \{[\s\S]*?font-family: var\(--font-serif/,
    "the hero is the surface's identity moment",
  );
});

test("2b — 'Start from' is always visible and launches work that already exists", () => {
  // The launcher appears when ANY of its sources has work — each group added
  // since (Queue, cave-3lonn) joins this same disjunction.
  assert.match(
    emptyState,
    /\{bands\.length > 0 \? <ChatStartFromBands bands=\{bands\} \/> : null\}/,
    "the launcher shows whenever any source contributed a band",
  );
  assert.doesNotMatch(
    emptyState,
    /cave-chat-empty-context-toggle/,
    "the open-work/recents disclosure is replaced by the always-visible launcher",
  );
  assert.match(
    emptyState,
    /startFromGroup\("tasks", railCards\.length, openCards\.length\)/,
    "the Tasks header counts the capped strip against every open card",
  );
  assert.match(
    emptyState,
    /startFromGroup\("chats", recents\.length, continuableCount\)/,
    "the Chats header counts the capped strip against every resumable thread",
  );
  // Resume/open contracts survive the restructure — and the groups reuse the
  // starting page's existing row grammar rather than a second vocabulary, so
  // the redesign adds structure without adding weight to the home CSS.
  assert.match(
    emptyState,
    /meta: tasksGroup,[\s\S]{0,1600}?onPick: \(\) => void resumeCard\(card\)/,
    "task tiles still resume through the board chat route",
  );
  assert.match(
    emptyState,
    /meta: chatsGroup,[\s\S]{0,900}?onPick: \(\) => openSession\(session\.id, session\.familiarId\)/,
    "thread tiles still open through the shared open-session event",
  );
  // Each source tab states how much work it contains — the count comes from
  // the shared launcher, so it cannot drift per surface.
  assert.match(
    readFileSync(new URL("./chat-start-from-bands.tsx", import.meta.url), "utf8"),
    /className="cave-sf__source-count">\{meta\.count\}/,
    "each source states how much work it contains",
  );
});

test("rail — rows carry a state tick and groups carry a count and a rule", () => {
  assert.match(
    sidebar,
    /<span className=\{`cnav__tick \$\{statusDotClass\(session\.status\)\}`\} aria-hidden \/>/,
    "the tick reuses the dot's state palette so a new status only teaches one place",
  );
  assert.match(
    sidebar,
    /<span className="cnav__label-count">\{bucket\.sessions\.length\}<\/span>/,
    "group headers count their rows",
  );
  assert.match(
    shellNav,
    /\.cnav__thread\.is-active \.cnav__tick \{\s*\n\s*opacity: 0;/,
    "the active row's accent tick replaces the state tick instead of doubling it",
  );
  assert.match(
    shellNav,
    /\.cnav__tick\.cnav__dot--running \{[\s\S]*?animation: none;/,
    "ticks borrow the running colour but never the pulse — a rail of breathing bars is noise",
  );
  // The hint moved with the New-chat button: the chat sidebar's rail header is
  // gone and SidebarMinimal's is the one that is always mounted (cave-fh9so).
  assert.match(sidebarMinimal, /<kbd className="rail-header__new-kbd">\{platformizeHint\("⌘N", keys\)\}<\/kbd>/, "the primary action shows its shortcut");
});

test("rail — the selected chat is a raised card with one accent rail", () => {
  const activeRow = shellNav.match(/\.cnav__thread\.is-active \{[\s\S]*?\n\}/)?.[0] ?? "";
  const activeRail = shellNav.match(/\.cnav__thread\.is-active::before \{[\s\S]*?\n\}/)?.[0] ?? "";
  const scroll = shellNav.match(/\.cnav__scroll \{[\s\S]*?\n\}/)?.[0] ?? "";

  // The inset is still there, but it is no longer private to the selected row:
  // the scroll region carries the rail's one inset (--rail-pad), so the card
  // lines up with the header and search above it instead of with nothing.
  // Asserting the row's own margin would pin the old mechanism, not the intent.
  assert.match(
    scroll,
    /padding-inline: var\(--rail-pad\);/,
    "the selection is inset from the list edge, on the rail's shared inset",
  );
  assert.doesNotMatch(
    activeRow,
    /\n\s*margin:/,
    "the selected row takes no inset of its own — it would double the container's",
  );
  assert.match(activeRow, /border-radius: var\(--radius-card\)/, "the selection reads as a rounded raised card");
  assert.match(activeRow, /background: var\(--bg-raised\)/, "the selection uses the raised surface rather than a second accent tint");
  assert.match(activeRail, /background: var\(--accent-presence\)/, "the selection keeps one lavender identity rail");
});
