// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./chat-router.tsx", import.meta.url), "utf8");
const chatSurface = readFileSync(new URL("./chat-surface.tsx", import.meta.url), "utf8");
const familiarChangeEffect =
  source.match(/useEffect\(\(\) => \{[\s\S]*?\}, \[advanceComposeInstance, familiar\?\.id, browseScope\]\);/)?.[0] ?? "";

assert.match(
  familiarChangeEffect,
  /prev\.kind === "chat"/,
  "Changing familiars while viewing a chat should stay in chat mode with a fresh session",
);

assert.match(
  familiarChangeEffect,
  /\{[\s\S]*kind: "chat"[\s\S]*sessionId: null[\s\S]*projectRoot: prev\.projectRoot[\s\S]*initialPrompt: prev\.initialPrompt[\s\S]*familiarId: nextFamiliarId[\s\S]*\}/,
  "A familiar switch in chat mode should preserve pending project context for the fresh chat",
);

assert.doesNotMatch(
  familiarChangeEffect,
  /setView\(\{ kind: "list" \}\)/,
  "Changing familiars should not always bounce the user back to the chat list",
);

assert.match(
  familiarChangeEffect,
  /prev\.familiarId === nextFamiliarId[\s\S]*?\? prev/,
  "A familiar change that matches the chat view's own familiarId (router-initiated open) must keep the view — not wipe the sessionId",
);

// The router no longer owns a rail. The chat surface docks ONE threads rail
// beside the conversation (cave-fh9so), which is what "stays visible in chat
// detail" was asking for — the router's own copy only ever rendered in the
// chat branch and duplicated the list view's.
assert.doesNotMatch(
  source,
  /import \{ ChatProjectSidebar \} from "@\/components\/chat-project-sidebar"/,
  "the router mounts no project rail of its own",
)

// "Visible next to the chat" is exactly the intent that survived — it just
// moved up a level. The chat surface docks the rail as a sibling of the main
// column, so it persists across BOTH the list and an open conversation, which
// the router-owned copy never did (cave-fh9so).
assert.match(
  chatSurface,
  /<ChatThreadRail availableWidth=\{surfaceWidth\}>[\s\S]*<SidebarChatsSection/,
  "the surface docks a threads rail beside the conversation",
)

assert.match(
  source,
  /const chatFamiliar = boundFamiliarId\s*\? familiars\.find\(\(entry\) => entry\.id === boundFamiliarId\)[\s\S]*?retainedFamiliarRef\.current\?\.id === boundFamiliarId/,
  "An opened session keeps its own familiar even if the current browse roster temporarily omits it",
);

assert.match(
  source,
  /<ChatView[\s\S]*?onSessionsChanged=\{onSessionsChanged\}/,
  "ChatRouter forwards Workspace's stable session refresh callback to ChatView unchanged",
);

// ── Chat-first IA (cave-hsa6): boot into a compose view, not the list ───────
const bootComposeEffect =
  source.match(/const bootComposeRef = useRef\(false\);[\s\S]*?\}, \[familiar\?\.id, visibleFamiliars\.length\]\);/)?.[0] ?? "";
assert.match(
  bootComposeEffect,
  /if \(bootComposeRef\.current\) return;/,
  "the boot-compose effect fires once, so returning to the list later sticks",
);
assert.doesNotMatch(
  bootComposeEffect,
  /sessionsLoaded/,
  "boot must not wait for the sessions fetch (cave-qvwu) — /api/sessions/list can take many seconds cold, and gating compose on it left users staring at the list skeletons; the compose landing needs only a familiar",
);
assert.match(
  bootComposeEffect,
  /window\.location\.hash\.startsWith\("#chat-"\)/,
  "a #chat-<id> deep link is deferred to workspace restore, not overridden by the compose boot",
);
assert.match(
  bootComposeEffect,
  /matchMedia\("\(max-width: 1023px\)"\)\.matches/,
  "compose-first boot is desktop-only — mobile keeps the thread list as the chat home",
);
assert.match(
  bootComposeEffect,
  /prev\.kind === "list"\s*\?\s*\{ kind: "chat", sessionId: null, familiarId: familiar\?\.id \?\? null \}/,
  "booting into chat opens a zero-session compose view (ChatEmptyState + composer), no server session created",
);
// …and does NOT choose a familiar. An active one carries; absent one the view
// opens unbound so NewChatLaunch asks, rather than binding the composer to
// visibleFamiliars[0] and sending the user's first message to whichever
// familiar sorted first.
assert.doesNotMatch(
  bootComposeEffect,
  /fallbackFamiliar/,
  "boot-compose does not adopt the first familiar in the roster",
);
assert.match(
  bootComposeEffect,
  /if \(visibleFamiliars\.length === 0\) return;/,
  "boot still waits for the roster to load before leaving the list view",
);

// ── CHAT-D9-01: URL deep links (#chat-<sessionId>) ───────────────────────────

const workspaceSource = readFileSync(new URL("./workspace.tsx", import.meta.url), "utf8");
const chatSurfaceSource = readFileSync(new URL("./chat-surface.tsx", import.meta.url), "utf8");
const workspaceUrlStateSource = readFileSync(new URL("../lib/workspace-url-state.ts", import.meta.url), "utf8");

const hashSyncEffect =
  source.match(/useEffect\(\(\) => \{[\s\S]*?\}, \[syncUrlHash, view\]\);/)?.[0] ?? "";

assert.ok(
  hashSyncEffect.length > 0,
  "ChatRouter should sync the URL hash from an effect keyed on [syncUrlHash, view] — session promotion flows through setView, so the same effect picks up the promoted id",
);

assert.match(
  hashSyncEffect,
  /`#chat-\$\{encodeURIComponent\(view\.sessionId\)\}`/,
  "Opening a chat should write #chat-<sessionId> to the URL hash",
);

assert.match(
  hashSyncEffect,
  /pushHistoryUrl\(next\)/,
  "Opening a chat must push a history entry so browser Back returns to the list",
);

assert.match(
  hashSyncEffect,
  /hash\.startsWith\("#chat-"\)[\s\S]*?replaceHistoryUrl\(/,
  "Returning to the list should clear the chat hash via replaceState (no extra history entry)",
);

assert.match(
  hashSyncEffect,
  /if \(!syncUrlHash/,
  "Hash sync must be opt-in — the companion-rail ChatRouter must not fight the main surface for the URL hash",
);

assert.match(
  hashSyncEffect,
  /isFirstRun/,
  "The first effect run (mount lands on the list view) must not clear a deep-link hash before workspace restores it",
);

assert.match(
  source,
  /shouldRouterPromoteSession\(\s*\{ sessionId: prev\.sessionId, composeInstance: composeInstanceRef\.current \},\s*request,\s*\)/,
  "Session promotion must update the view's sessionId via setView so the hash-sync effect writes the promoted id",
);

assert.match(
  chatSurfaceSource,
  /<ChatRouter[\s\S]*?syncUrlHash[\s\S]*?\/>/,
  "The main chat surface's ChatRouter must opt into URL hash sync",
);

const restoreEffect =
  workspaceSource.match(
    /useEffect\(\(\) => \{\s*if \(!sessionsLoaded\) return;[\s\S]*?\}, \[sessionsLoaded, openChatHashTarget\]\);/,
  )?.[0] ?? "";
const openChatHashTargetBlock =
  workspaceSource.match(
    /const openChatHashTarget = useCallback\([\s\S]*?\n  \}, \[openFamiliarSession, showFamiliarChatList\]\);/,
  )?.[0] ?? "";

assert.ok(
  restoreEffect.length > 0,
  "Workspace's mount-time deep-link restore must wait for the async sessions fetch (sessionsLoaded) before resolving #chat-<sessionId>",
);

assert.match(
  restoreEffect,
  /pendingChatDeepLinkRef/,
  "Mount-time restore should consume the deep-link target captured at mount",
);

assert.ok(openChatHashTargetBlock.length > 0, "Workspace should resolve #chat- targets through openChatHashTarget");

assert.match(
  openChatHashTargetBlock,
  /openFamiliarSession\(sid, listed\.familiarId\)/,
  "A listed deep link should open the session via openFamiliarSession (same lookup as /attach)",
);

assert.match(
  openChatHashTargetBlock,
  /resolveChatDeepLink\(sid, sessionsRef\.current, loadConversation\)/,
  "A target missing from the scoped list must be resolved against the conversation endpoint, not dropped (#5563)",
);

assert.match(
  openChatHashTargetBlock,
  /clearChatHash\(\);[\s\S]*?if \(returning\) history\.missing\(\);\s*else showFamiliarChatList\(\);/,
  "A missing chat clears the hash; history carries on past it, and a link falls back to the chat list — no crash",
);

// ── Deep-link loading hint (2026-07-04) ─────────────────────────────────────
// The restore holds until the sessions fetch settles (~2s warm, longer under a
// cold compile) — the shell must show intent for that beat, not flash Home.
// REGRESSION (2026-07-04): seeding this state from the mount-time hash made
// every #chat- URL a hydration mismatch (SSR renders false — the hash is
// client-only), which regenerated the whole tree and spewed theme-script
// console errors. It must start false and flip in a LAYOUT effect: that runs
// before first paint, so the takeover still appears without a Home flash.
assert.match(
  workspaceSource,
  /const \[chatDeepLinkPending, setChatDeepLinkPending\] = useState\(false\);\s*useLayoutEffect\(\(\) => \{\s*const sid = pendingChatDeepLinkRef\.current;\s*if \(sid === null\) return;\s*setChatDeepLinkPending\(true\);[^}]*?void prefetchConversation\(sid\);\s*\}, \[\]\);/,
  "the pending flag starts hydration-safe (false) and reveals pre-paint via useLayoutEffect, which also asks for the chat first",
);
assert.doesNotMatch(
  workspaceSource,
  /useState<boolean>\(\s*\(\) => pendingChatDeepLinkRef\.current !== null,?\s*\)/,
  "the hash-seeded initializer (hydration mismatch on #chat- URLs) must not return",
);
assert.match(
  restoreEffect,
  /setChatDeepLinkPending\(false\)/,
  "resolving the deep link (found or stale) clears the takeover",
);
assert.match(
  openChatHashTargetBlock,
  /onSettled\?\.\(\); \/\/ even when superseded/,
  "a superseded resolution still settles, so the Opening-chat takeover never sticks",
);
assert.match(
  workspaceSource,
  /\{chatDeepLinkPending && \([\s\S]{0,200}workspace-deeplink-pending[\s\S]{0,120}role="status"[\s\S]{0,200}Opening chat…/,
  "while pending, the shell renders an announced Opening-chat takeover",
);

const readChatHashHelper =
  workspaceUrlStateSource.match(/function readChatHash\(\): string \| null \{[\s\S]*?\n\}/)?.[0] ?? "";

assert.match(
  readChatHashHelper,
  /try \{[\s\S]*decodeURIComponent\(window\.location\.hash\.slice\(CHAT_HASH_PREFIX\.length\)\)[\s\S]*\} catch/,
  "readChatHash should treat malformed percent-encoding as null instead of throwing during render/popstate",
);

// Browser Back/Forward reaches the workspace through the one history (#7204):
// the tracker hears popstate, and showPlace puts the place back on screen.
const showPlaceBlock = workspaceSource.match(/const showPlace = useCallback\([\s\S]*?\n  \}, \[/)?.[0] ?? "";

assert.match(
  workspaceSource,
  /history\.setNavigator\(\{\s*show: showPlace,/,
  "Workspace must show the place the history lands on, so browser Back/Forward navigates between list and chat",
);

assert.match(
  showPlaceBlock,
  /openChatHashTarget\(sid\);/,
  "Returning to a chat should resolve chat hashes through openChatHashTarget, which opens another familiar's chat and clears only a missing one (#5563)",
);

// ── CHAT-D9-04 → cave-7gr08: in-transcript find ──────────────────────────────
// Superseded placement: find was an inline widget in the header meta line;
// Chat.dc.html 2a promotes it to a band under the title row (see
// chat-find-band.test.ts). What survives here is the part that still holds —
// jumps resolve to a TURN, blank queries match nothing, the nav is labelled,
// and ⌘F stays scoped to the chat section rather than the window.

const chatViewSource = [
  readFileSync(new URL("./chat-view.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-header.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-composer-dock.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-overlays.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-transcript.tsx", import.meta.url), "utf8"),
].join("\n");
// The controls moved into the band, so the find-chrome pins read both files.
const findChromeSource =
  chatViewSource + readFileSync(new URL("./chat-find-band.tsx", import.meta.url), "utf8");
// cave-chat.css is a facade of @imports; the runner's css-source-contract-hook
// patches readFileSync so it yields the effective content of the split sheets.
const chatCssSource = ["cave-md", "cave-composer", "chat-list", "calendar", "cave-chat", "cave-chat/transcript", "cave-chat/activity"]
  .map((sheet) => readFileSync(new URL(`../styles/${sheet}.css`, import.meta.url), "utf8"))
  .join("\n");

// 1. Behavioral: the pure turn-level match helper.
const { findMatchingTurnIds } = await import("../lib/transcript-find.ts");

assert.deepEqual(
  findMatchingTurnIds(
    [
      { id: "a", text: "Deploy the staging build" },
      { id: "b", text: "nothing relevant here" },
      { id: "c", text: "redeploy after the fix" },
    ],
    "DEPLOY",
  ),
  ["a", "c"],
  "findMatchingTurnIds must be a case-insensitive substring match over turn text, in transcript order",
);

assert.deepEqual(
  findMatchingTurnIds([{ id: "a", text: "anything" }], "   "),
  [],
  "A blank/whitespace query must match zero turns — not every turn via the empty substring",
);

assert.deepEqual(
  findMatchingTurnIds([], "query"),
  [],
  "An empty transcript has no matches",
);

// 2. The find bar renders in the header meta line with n/m count and
//    prev/next navigation carrying aria-labels.
// The band renders under the header, so the rename/voice/debug/delete actions
// keep their places even when find is open — the original intent, now met by
// moving find out of the cluster entirely instead of squeezing it in.
assert.match(
  chatViewSource,
  /(?:<\/header>|<ChatHeader[\s\S]*?\/>)\s*\)\}[\s\S]*?<ChatFindBand/,
  "the find band renders under the title row, outside the action cluster",
);
assert.doesNotMatch(chatViewSource, /<ChatFindBar/, "the inline find widget is retired");

assert.match(
  findChromeSource,
  /\$\{activeIndex \+ 1\}\/\$\{hits\.length\}/,
  "find must show a 1-based n/m count",
);

assert.match(
  findChromeSource,
  /aria-label="Previous match"/,
  "Prev navigation needs an aria-label",
);

assert.match(
  findChromeSource,
  /aria-label="Next match"/,
  "Next navigation needs an aria-label",
);

assert.match(
  chatViewSource,
  /aria-label="Find in conversation"/,
  "The collapsed search toggle needs an aria-label",
);

// 3. ⌘F is scoped to the chat section root — a React keydown handler with
//    preventDefault, NOT a window-level listener (ChatList's ⌘F session
//    search and browser-native find elsewhere must keep working).
const sectionKeyHandler =
  chatViewSource.match(/const onChatSectionKeyDown = useCallback\([\s\S]*?\[openFind(?:,\s*setExpandedAvatarTurnId)?\],\s*\);/)?.[0] ?? "";

assert.ok(
  sectionKeyHandler.length > 0,
  "ChatView should define onChatSectionKeyDown for section-scoped find activation",
);

assert.match(
  sectionKeyHandler,
  /\(e\.metaKey \|\| e\.ctrlKey\)[\s\S]*?e\.key\.toLowerCase\(\) === "f"[\s\S]*?e\.preventDefault\(\)/,
  "⌘F/Ctrl+F inside the chat section must preventDefault (suppress browser find) and open the find bar",
);

assert.match(
  chatViewSource,
  /<section[\s\S]{0,200}onKeyDown=\{onChatSectionKeyDown\}/,
  "The keydown handler must sit on the chat section root so it only fires while focus is inside the chat",
);

assert.doesNotMatch(
  chatViewSource,
  /window\.addEventListener\(["']keydown["']/,
  "Find must NOT register a window-level keydown listener — that would shadow ChatList's ⌘F and browser find elsewhere",
);

// 4. Navigating to a match releases the streaming follow-pin (CHAT-D10-01)
//    so the next SSE chunk doesn't yank the reader back to the bottom, and
//    the jump itself is instant (behavior: "auto" — reduced-motion-safe).
const jumpFn =
  chatViewSource.match(/const jumpToFindMatch = useCallback\([\s\S]*?\[[^\]]*updateFollowing[^\]]*\],\s*\);/)?.[0] ?? "";

assert.ok(jumpFn.length > 0, "ChatView should define jumpToFindMatch");

assert.match(
  jumpFn,
  /if \(followingRef\.current\) updateFollowing\(false\);/,
  "A find jump must release the follow-pin before scrolling",
);

assert.match(
  jumpFn,
  /setTranscriptWindowStart\(targetWindow\.start\);\s*setPendingFindJump\(/,
  "find selects a bounded target window before queuing the DOM jump",
);

const jumpAfterMount =
  chatViewSource.match(/useLayoutEffect\(\(\) => \{\s*if \(!pendingFindJump\) return;[\s\S]*?\}, \[pendingFindJump,[^\]]*\]\);/)?.[0] ?? "";
assert.ok(jumpAfterMount.length > 0, "find resolves the target after its window commits");

assert.match(
  jumpAfterMount,
  /scrollIntoView\(\{ block: "center", behavior: "auto" \}\)/,
  "Find jumps must scroll instantly (behavior: \"auto\") and center the matching turn",
);

assert.match(
  jumpAfterMount,
  /data-turn-id/,
  "Jump targeting should resolve the turn row via its data-turn-id attribute",
);

// 5. Turn rows expose stable DOM ids for scroll targeting in BOTH branches
//    (user/system and assistant).
assert.equal(
  (chatViewSource.match(/data-turn-id=\{turn\.id\}/g) ?? []).length,
  2,
  "Both TurnRow render branches must stamp data-turn-id",
);

// 6. The Esc layering is self-contained: the find input stops propagation so
//    closing find never reaches the composer's Esc handling, and Enter /
//    Shift+Enter cycle next/prev.
const findBarComponent = readFileSync(new URL("./chat-find-band.tsx", import.meta.url), "utf8");

assert.match(
  findBarComponent,
  /e\.key === "Escape"[\s\S]*?e\.stopPropagation\(\);[\s\S]*?onClose\(\)/,
  "Esc in the find input must close the bar without bubbling into composer Esc layering",
);

assert.match(
  findBarComponent,
  /e\.key === "Enter"[\s\S]*?if \(e\.shiftKey\) onPrev\(\);\s*else onNext\(\);/,
  "Enter = next match, Shift+Enter = prev match in the find input",
);

// 7. Matching is debounced and turn-level over VISIBLE text only (reasoning
//    is excluded; assistant inline <thinking> blocks are split out first).
assert.match(
  chatViewSource,
  /setTimeout\(\(\) => setFindDebouncedQuery\(findQuery\), 150\)/,
  "Query matching should be debounced ~150ms",
);

assert.match(
  chatViewSource,
  /text: chatTurnVisibleText\(t\),/,
  "Find must match the shared visible transcript text — never turn.reasoning or unsplit thinking/control blocks",
);

// 8. Highlight CSS: temporary cave-turn-found flash with reduced-motion
//    safety (explicit static fallback on top of the global kill switch).
assert.match(
  chatCssSource,
  /\.cave-turn-found \{\s*animation: cave-turn-found-fade 1\.5s/,
  "The landing turn gets a one-shot 1.5s cave-turn-found fade",
);

assert.match(
  chatCssSource,
  /@media \(prefers-reduced-motion: reduce\) \{\s*\.cave-turn-found \{\s*animation: none;/,
  "cave-turn-found must disable its animation under prefers-reduced-motion (static tint instead)",
);

// cave-b63 (3): Back/Forward into a #chat-<id> before sessions load shows the
// "Opening chat…" takeover (showPlace's not-loaded branch arms the pending
// flag, matching the mount-restore path).
assert.match(
  workspaceSource,
  /pendingChatDeepLinkRef\.current = sid;\s*setChatDeepLinkPending\(true\);/,
  "returning to a chat before the list has loaded shows the Opening chat… indicator",
);

console.log("chat-router-switching.test.ts: ok");

// ── roster-error state is self-healing (issue #2990) ─────────────────────────
// Workspace auto-retries loadFamiliars while the error shows; the copy must
// not tell the user to retry manually as if nothing else will happen.
assert.match(
  source,
  /retrying automatically/,
  "the roster-error copy states that retries happen automatically",
);
