// @ts-nocheck
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const chatSurface = await readFile(new URL("./chat-surface.tsx", import.meta.url), "utf8");
const railController = await readFile(new URL("../lib/use-workspace-rail-controller.ts", import.meta.url), "utf8");
const chatRouter = await readFile(new URL("./chat-router.tsx", import.meta.url), "utf8");
const agentsMemoryView = await readFile(new URL("./familiars-memory-view.tsx", import.meta.url), "utf8");
const workspace = await readFile(new URL("./workspace.tsx", import.meta.url), "utf8");
const auxiliarySurfaces = await readFile(
  new URL("../styles/cave-chat/auxiliary-surfaces.css", import.meta.url),
  "utf8",
);

assert.match(
  chatSurface,
  /export function ChatSurface/,
  "ChatSurface should be the integrated top-level chat surface",
);

assert.doesNotMatch(
  chatSurface,
  /placeholder="Search"|\bActive <span|\bDone <span|\bDate<\/button>|\bStatus<\/button>|\bFlat<\/button>/,
  "ChatSurface should not render a redundant search/status/group command strip above the chat UI",
);

assert.match(
  chatSurface,
  /className=\{?`?"?chat-scope-tabs chat-scope-tabs--minimal/,
  "ChatSurface keeps its compact header row above the chat UI",
);

// With Projects on the Familiar page (#6731) Chats was the only section left.
// A tablist of one tab is not navigation, so the header row has no tablist:
// it keeps the chat-list toggle, the browse filter, Group and the code rail.
assert.doesNotMatch(chatSurface, /PageTabs/, "Chat has no section tablist");
assert.doesNotMatch(chatSurface, /ariaLabel="Chat sections"/, "nothing announces Chat sections");
assert.doesNotMatch(chatSurface, /CHAT_SECTION_ITEMS/, "the single-item section list is gone");
{
  const header = chatSurface.match(/const sectionHeader = \([\s\S]*?\n  \);/)?.[0] ?? "";
  assert.ok(header, "the header row is still built once");
  for (const [part, why] of [
    [/className="mobile-threads-toggle focus-ring"/, "the chat-list toggle"],
    [/<div className="chat-browse-filter__inline">\{browseFilter\}<\/div>/, "the browse filter"],
    [/className=\{`chat-scope-group-btn focus-ring/, "the Group button"],
    [/<CodeRailToggle/, "the code-rail toggle"],
  ] as const) assert.match(header, part, `the header row keeps ${why}`);
}

// The redundant "+ New" action was removed from the scope-tab strip — the
// chat list rail's "New Session" button is the single new-chat launch point.
assert.doesNotMatch(
  chatSurface,
  /className="chat-scope-tabs__new/,
  "ChatSurface should not render a redundant New action in the scope-tab strip",
);

assert.doesNotMatch(
  chatSurface,
  /ph:plug|Configure plugins|onOpenMode/,
  "ChatSurface should not render the plugin/config icon in the chat interface",
);

assert.match(
  workspace,
  /runWorkspaceDaemonStart\(\{[\s\S]*fetchImpl: fetch/,
  "Workspace should make the offline daemon state actionable via the shared banner channel",
);

assert.match(
  workspace,
  /Open setup/,
  "Workspace should offer setup recovery in the shared banner channel when daemon is offline",
);

assert.doesNotMatch(
  chatSurface,
  /Get started with agents|Give an agent a background task to work on/,
  "ChatSurface should not reintroduce the busy GitHub-style hero/composer cards",
);

// The chat surface no longer hosts a memory scope — familiar memory lives in
// the Familiars surface and the Grimoire editor (cave-liut). The "familiar"
// scope is the capability panel promoted out of the retired inspector
// sidepanel; chat settings now live inside the Familiar surface.
assert.match(
  chatSurface,
  /type FamiliarsScope = "conversation" \| "coven" \| "familiar" \| "projects";/,
  "ChatSurface scopes are Chats and Group; the Familiar and Projects scopes stay readable only to redirect (#6731)",
);
assert.doesNotMatch(
  chatSurface,
  /\{\s*id:\s*"settings",\s*label:\s*"Settings"\s*\}/,
  "ChatSurface should merge chat Settings into the Familiar tab instead of keeping a fifth top-level tab",
);
assert.doesNotMatch(
  chatSurface,
  /FamiliarsMemoryView/,
  "ChatSurface should not mount FamiliarsMemoryView — memory is not a chat scope",
);

assert.doesNotMatch(
  chatSurface,
  /SessionsView/,
  "ChatSurface should not render SessionsView — the dossier ChatList from ChatRouter is the single chat list",
);

assert.doesNotMatch(
  chatSurface,
  /\{\s*id:\s*"projects",\s*label:\s*"Projects"\s*\}/,
  "ChatSurface has no Projects tab: Projects is a section of the Familiar page (#6731)",
);

// Group Chat ("coven") is demoted from a co-equal tab (cave-xsq.5): it's a quiet
// icon-button on the right of the scope-tab row that switches to the coven scope,
// not a second tab — so the default surface reads as a conversation.
assert.doesNotMatch(
  chatSurface,
  /\{\s*id:\s*"coven",\s*label:\s*"Group"/,
  "Group is no longer a co-equal scope tab",
);
assert.match(
  chatSurface,
  /const toggleGroupChat = useCallback\(\(trigger\?: HTMLElement \| null\) => \{\s*if \(scopeRef\.current === "coven"\) \{[\s\S]*?setScope\("conversation"\);\s*window\.dispatchEvent\(new CustomEvent\("cave:navigate-mode", \{ detail: \{ mode: "chat" \} \}\)\);\s*\} else selectScope\("conversation"\);\s*window\.setTimeout\(\(\) => \{\s*routerRef\.current\?\.goToList\(\);[\s\S]*?\}, 0\);\s*return;\s*\}\s*window\.dispatchEvent\(new CustomEvent\("cave:navigate-mode", \{ detail: \{ mode: "groupchat" \} \}\)\);/,
  "Group is a toggle: it opens through workspace history, and pressed again it returns to the chat list (the Chats tab's old job)",
);
assert.equal(
  chatSurface.match(/className=\{`chat-scope-group-btn focus-ring\$\{scope === "coven" \? " is-active" : ""\}`\}[\s\S]{0,260}?aria-pressed=\{scope === "coven"\}/g)?.length,
  2,
  "the header row and the phone chat-list sheet both expose Group as a pressed-state toggle",
);
assert.match(chatSurface, /onClick=\{\(event\) => toggleGroupChat\(event\.currentTarget\)\}/, "the header row's Group button toggles, and names itself for focus return");
assert.match(
  chatSurface,
  /if \(active && active !== document\.body\) return;[\s\S]{0,240}?trigger\.isConnected && showing\(trigger\)\s*\? trigger\s*: Array\.from\(surfaceRef\.current\?\.querySelectorAll<HTMLElement>\("\.chat-scope-group-btn"\)[^)]*\)\.find\(showing\);\s*target\?\.focus\(\{ preventScroll: true \}\);/,
  "leaving Group hands focus back to the pressed button, or to the Group copy now showing when its strip folds, rather than the page body, without taking it from anything else",
);
assert.match(
  chatSurface,
  /onClick=\{\(\) => \{\s*setThreadsSheetOpen\(false\);\s*toggleGroupChat\(\);\s*\}\}/,
  "the sheet's Group button closes the sheet, then toggles",
);
assert.match(
  chatSurface,
  /scope === "coven" \?[\s\S]*<GroupChatView[\s\S]*familiars=\{resolvedFamiliars\}/,
  "ChatSurface should render GroupChatView for the coven scope",
);
// The familiar is chosen only at the top of the page, beside the project
// selector (workspace context switcher / top bar). Chat renders no picker of
// its own on any width (#5565).
assert.doesNotMatch(
  chatSurface,
  /chat-familiar-context|<FamiliarQuickSwitch|<FamiliarSwitcher/,
  "ChatSurface must not render its own familiar picker; the top-of-page switcher is the only one",
);
assert.doesNotMatch(
  auxiliarySurfaces,
  /\.chat-familiar-context/,
  "the removed in-chat familiar row leaves no stylesheet rules behind",
);
assert.doesNotMatch(
  chatSurface,
  /\{\s*id:\s*"familiar",\s*label:\s*"Familiar"\s*\}/,
  "Familiar lives in the primary sidebar",
);
assert.doesNotMatch(
  chatSurface,
  /\{\s*id:\s*"familiar",\s*label:\s*"Skills"\s*\}/,
  "ChatSurface should not leave the merged familiar scope labeled Skills",
);

assert.match(
  chatSurface,
  /initialScope = "conversation"[\s\S]*?useSurfaceHistory<FamiliarsScope>\(\{[\s\S]*?initial:\s*initialScope/,
  "ChatSurface should default the scope to conversation so the ChatList shows when Chat is selected",
);

assert.match(
  chatSurface,
  /hasFamiliarSettingsPending\(\)[\s\S]*?new CustomEvent\("cave:navigate-mode", \{ detail: \{ mode: "familiar"/,
  "a persisted Studio handoff must select the Familiar scope on a fresh Chat mount",
);

assert.match(
  chatSurface,
  /MAIN_SCOPE_HISTORY_ID = "chat:scope"[\s\S]*?scopeHistoryId = MAIN_SCOPE_HISTORY_ID[\s\S]*?id:\s*scopeHistoryId/,
  "ChatSurface keeps its scope as a navigation level, so Back returns to the scope a chat was left on",
);

assert.equal(
  chatSurface.match(/selectScope\(/g)?.length,
  1,
  "leaving Group in a pane beside the page is the one scope change that records a step; the page itself is recorded by the Workspace",
);

assert.doesNotMatch(
  chatSurface,
  /groupBy|setGroupBy|filteredSessions|groupedSessions|showClosed|setShowClosed|const \[query, setQuery\]/,
  "ChatSurface should not keep unused command-strip filtering state",
);

assert.doesNotMatch(
  chatSurface,
  /Traces/,
  "ChatSurface should not foreground trace terminology in the primary tabs",
);

// The daemon-backed canonical landing resources went with the vault. What the
// memory view loads now is the filesystem scan, through the shared resource —
// asserted immediately below, which is the half that still exists.
assert.doesNotMatch(
  agentsMemoryView,
  /loadCanonicalMemoryList|loadCanonicalMemoryOverview/,
  "the retired vault loaders are gone",
);

assert.match(
  agentsMemoryView,
  /readSurfaceResource<FileMemoryResponse>\(\s*"memory:list",\s*force,\s*\)/,
  "Familiars memory should load filesystem memory through the shared resource",
);

assert.match(
  agentsMemoryView,
  /const memorySourceSummary = `Coven origin \$\{fileSourceCounts\.covenOrigin\}; External runtimes \$\{fileSourceCounts\.externalHarnesses\}; Runtime memory \$\{fileSourceCounts\.runtimeMemory\}`[\s\S]*id=\{sourceSummaryId\}[\s\S]*Sources: \{memorySourceSummary\}[\s\S]*aria-describedby=\{sourceSummaryId\}/,
  "Agents memory view should summarize native Coven, external runtime, and runtime memory source counts through the filter trigger",
);

assert.match(
  agentsMemoryView,
  /familiarFilter/,
  "Agents memory view should support familiar-scoped memory filtering",
);

assert.doesNotMatch(
  chatSurface,
  /Left nav|w-\[44px\]/,
  "ChatSurface should not render a second persistent left navigation rail inside the app shell",
);

assert.match(
  chatSurface,
  /<ChatRouter/,
  "ChatSurface should keep live chat available inside the Chat tab",
);

// Retired Code mode: ChatSurface is now the only chat surface. The left
// WorkspaceSidebar owns project/thread navigation in chat mode, so ChatSurface
// only needs the explicit hideThreadRail compact flag.
assert.doesNotMatch(
  chatSurface,
  /surface\s*=\s*"chat"|surface === "code"|isCodeSurface|CodeInlineToolbar/,
  "ChatSurface should not keep the retired code-surface switch",
);
assert.doesNotMatch(
  chatSurface,
  /compactRail|hideRail=/,
  "ChatSurface should not forward a rail flag into ChatRouter — the in-list project rail is retired; hideThreadRail only gates the surface's own docked rail",
);

assert.match(
  chatSurface,
  /onOpenUrl\?: \(url: string\) => void/,
  "ChatSurface should accept a URL opener for chat transcript links",
);

assert.match(
  chatSurface,
  /<ChatRouter[\s\S]*onOpenUrl=\{onOpenUrl\}/,
  "ChatSurface should route ChatRouter link opens to Workspace instead of the default anchor target",
);

assert.doesNotMatch(
  chatSurface,
  /right-panel-tab[\s\S]*ph:chats[\s\S]*Chat[\s\S]*onSetPanel\("chat"\)/,
  "ChatSurface right sidebar should not show a redundant Chat tab while the main page is Chats",
);

assert.doesNotMatch(
  chatSurface,
  /panel === "chat"/,
  "ChatSurface right sidebar should not render a second chat panel on the Chats page",
);

assert.doesNotMatch(chatSurface, /<ChatFamiliarView/, "Chat no longer owns Familiar");
assert.match(workspace, /mode === "familiar"[\s\S]*?<ChatFamiliarView/, "Familiar has a standalone workspace destination");
const familiarPage = await readFile(new URL("./chat-familiar-capabilities.tsx", import.meta.url), "utf8");
assert.match(familiarPage, /consumeSkillsTabPending\(\).*setSection\("skills"\)/, "Manage skills opens its section");
assert.match(
  chatSurface,
  /scope === "coven" \? \([\s\S]*?\) : \(\s*<Group\s+className="flex min-h-0 min-w-0 flex-1"\s+orientation="horizontal"/,
  "ChatSurface conversation branch should use remaining height below the tab bar instead of h-full",
);

// cave-liut → inspector retirement: the right panel channel is gone entirely.
// No RightPanel component, no rightPanel prop seam, no legacy boolean fallback.
assert.doesNotMatch(
  chatSurface,
  /inspectorOpen|onSetInspectorOpen|onSetRightPanel|RightPanelKind|<RightPanel\b|INSPECTOR_SECTIONS/,
  "ChatSurface must not keep any right-panel channel — the inspector sidepanel is retired",
);
// The old right-panel launch events now land on surviving surfaces: Inspect →
// the Familiar chat tab; Git/Changes → the code rail's Changes tab.
assert.match(
  chatSurface,
  /const onInspectorOpen = \(\) => window.dispatchEvent\(new CustomEvent\("cave:navigate-mode", \{ detail: \{ mode: "familiar"/,
  "cave:inspector-open routes to the promoted Familiar tab, recording a history entry because it moves only this level",
);
assert.match(
  railController,
  /const openChanges = useCallback\(\(\) => \{[\s\S]*?rail\.reopen\(\);\s*rail\.setActiveTab\("changes"\)/,
  "cave:changes-open routes to the code rail's Changes tab",
);

assert.match(
  workspace,
  /mode === "chat"[\s\S]*<ChatSurface/,
  "Workspace should mount ChatSurface for the internal chat mode",
);

assert.match(
  workspace,
  /if \(hasFamiliarSettingsPending\(\) \|\| hasFamiliarProjectsPending\(\)\) \{\s*commitMode\("familiar"\);\s*return;/,
  "Workspace must not emit the generic conversation landing after a Familiar Settings or Projects handoff",
);

// The bell's open path (#6483) keeps cave-ipze: a row lands on Routines with
// its detail open. Only a waiting reply, which never exists in Routines,
// opens its chat. daily-summary-notifications.test.ts pins the full shape.
assert.match(
  workspace,
  /onOpenInboxItem=\{openBellItem\}/,
  "Workspace should route the mobile bell through the shared openBellItem path",
);
assert.match(
  workspace,
  /const openBellItem = useCallback\(\(item: InboxItem\) => \{[\s\S]*?setInboxFocus\(\{ id: item\.id, nonce: Date\.now\(\) \}\);\s*setMode\("inbox"\);/,
  "Workspace should route notification-bell Open to the Inbox view (cave-ipze)",
);

// The agents-new-chat bridge forwards an optional initialPrompt so callers
// (e.g. the Contract tab's rehabilitation button) can seed the first message.
assert.match(
  chatSurface,
  /import type \{ AgentsNewChatRequest \} from "@\/lib\/agents-new-chat"[\s\S]*CustomEvent<AgentsNewChatRequest>/,
  "ChatSurface new-chat handler should accept an initialPrompt in the event detail",
);
assert.match(
  chatSurface,
  /newChat\([\s\S]*d\?\.projectRoot \?\? undefined,[\s\S]*d\?\.initialPrompt \?\? undefined,[\s\S]*d\?\.familiarId,[\s\S]*d\?\.origin,[\s\S]*d\?\.initialControls \?\? undefined/,
  "ChatSurface should forward the seeded initialPrompt into newChat",
);

assert.match(
  chatRouter,
  /newChat: \([\s\S]*?initialControls\?: InitialCommandControls[\s\S]*?\) => void/,
  "ChatRouterHandle.newChat should accept initial command controls",
);

assert.match(
  chatRouter,
  /<ChatView[\s\S]*initialControls=\{view\.kind === "chat" \? view\.initialControls : undefined\}/,
  "ChatRouter should pass initial command controls into ChatView",
);

// Workspace accepts launch requests even before the lazy Chat surface mounts.
assert.match(
  workspace,
  /const onAgentsNewChat = \(e: Event\) => \{\s*e\.preventDefault\(\);\s*const d = \(e as CustomEvent<AgentsNewChatRequest>\)\.detail;\s*startWorkspaceChat\(d \?\? \{\}\);\s*\};\s*window\.addEventListener\(AGENTS_NEW_CHAT_EVENT, onAgentsNewChat\)/,
  "Workspace accepts new-chat requests through the actor gate regardless of the current surface",
);
assert.match(
  chatSurface,
  /if \(!onRequestNewChat\) window\.addEventListener\("cave:agents-new-chat", onNewChat\)/,
  "ChatSurface registers a fallback listener only when there is no shell launch gate",
);

// cave-b63 (2): the change-count fetch dedupe is per effect-run (local), not a
// cross-run ref — so a quick root switch's new fetch isn't blocked by the old
// root's still-in-flight fetch (which left the badge showing a stale count), and
// the count resets on a real root change.
assert.match(
  railController,
  /let inFlight = false;[\s\S]*?const load = async \(opts\?: \{ force\?: boolean; cause\?: Event \}\) => \{\s*\n\s*if \(inFlight\) return;/,
  "change-count fetch dedupe is scoped per effect-run, not a cross-run ref",
);
assert.match(
  railController,
  /if \(changeCountRootRef\.current !== root\) \{\s*\n\s*setChangeCount\(null\);/,
  "changeCount drops to null (unknown) on a real root change — clears the stale badge AND keeps first-load dirt from faking a fresh-batch reveal (cave-xsq.7)",
);

// Workspace → ChatSurface onSessionStarted wiring:
// - Workspace must pass onSessionStarted so GroupChatView can refresh the
//   session list after a new group chat is created.
// - ChatSurface must forward onSessionStarted to GroupChatView.
// - ChatSurface must NOT forward onSessionStarted to ChatRouter: the
//   single-chat path uses the creation-refresh helper (onSessionsChanged) to
//   avoid a redundant pre-persistence sidebar load (Task 1 fix).
assert.match(
  workspace,
  /<ChatSurface[\s\S]*?onSessionStarted=\{loadSessions\}/,
  "Workspace must pass onSessionStarted={loadSessions} to ChatSurface so GroupChatView gets session-list refreshes",
);
assert.match(
  chatSurface,
  /<GroupChatView[\s\S]*?onSessionStarted=\{onSessionStarted\}/,
  "ChatSurface must forward onSessionStarted to GroupChatView",
);
assert.doesNotMatch(
  chatSurface,
  /<ChatRouter\b[\s\S]*?onSessionStarted=/,
  "ChatSurface must not forward onSessionStarted to ChatRouter (single-chat path uses creation-refresh helper)",
);

assert.match(
  chatSurface,
  /initialScope\?: FamiliarsScope/,
  "split Chat pages accept a concrete initial scope instead of relying on window events",
);
assert.match(
  chatSurface,
  /scopeHistoryId\?: string/,
  "split Chat pages keep their scope history isolated by pane instance",
);
