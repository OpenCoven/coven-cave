// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const workspace = readFileSync(new URL("./workspace.tsx", import.meta.url), "utf8");
const rightChatPanel = readFileSync(new URL("./right-chat-panel.tsx", import.meta.url), "utf8");
const sidebar = readFileSync(new URL("./sidebar-minimal.tsx", import.meta.url), "utf8");
const navigation = readFileSync(new URL("../lib/workspace-navigation.ts", import.meta.url), "utf8");
const topBar = readFileSync(new URL("./top-bar.tsx", import.meta.url), "utf8");
const workspaceMode = readFileSync(
  new URL("../lib/workspace-mode.ts", import.meta.url),
  "utf8",
);

assert.match(
  workspaceMode,
  /\|\s*"agents"/,
  "WorkspaceMode union keeps \"agents\" for internal familiar detail flows",
);

// Home-first boot: the app opens on the Home overview; Chat is one step away.
assert.match(
  workspace,
  /const \[mode, setModeRaw\] = useState<CaveMode>\("home"\)/,
  "Default workspace mode lands on Home (home-first boot)",
);
assert.doesNotMatch(workspace, /lastNonChatMode/, "Workspace should not track an unused chat-return surface");

// The "Coven" surface (docs-pane) was purged — its docs/feedback/social live as
// default Browser tabs now. Guard that the surface stays gone.
assert.doesNotMatch(
  workspace,
  /CovenPane|docs-pane/,
  "Workspace should no longer reference the removed Coven (docs-pane) surface",
);

assert.match(
  workspace,
  /import \{[\s\S]*FamiliarsView[\s\S]*\} from "@\/components\/lazy-surfaces"/,
  "workspace.tsx imports FamiliarsView through the lazy surface boundary",
);

assert.match(
  workspace,
  /mode === "agents" \? \(\s*<FamiliarsView/,
  "workspace.tsx renders FamiliarsView when mode === \"agents\"",
);

assert.match(
  workspace,
  /<FamiliarsView[\s\S]*activeFamiliar=\{active\}/,
  "Workspace passes the selected familiar into the Familiars page",
);

// Home is the default boot surface. Chat has its own loading state, so its
// large graph must not inflate Home's first-load bundle.
assert.doesNotMatch(
  workspace,
  /from "@\/components\/chat-surface"/,
  "Workspace does not statically import ChatSurface into Home's boot graph",
);
assert.match(
  workspace,
  /import \{[\s\S]*ChatSurface[\s\S]*\} from "@\/components\/lazy-surfaces"/,
  "Workspace reaches ChatSurface through the shared lazy boundary",
);
assert.doesNotMatch(
  rightChatPanel,
  /ref=\{routerRef\}/,
  "the next/dynamic wrapper does not receive ChatRouter's imperative ref",
);
assert.match(
  rightChatPanel,
  /import dynamic from "next\/dynamic"/,
  "the panel lazily loads ChatRouter after Home boots",
);
assert.match(
  rightChatPanel,
  /dynamic\(\s*\(\) => import\("@\/components\/chat-router"\)/,
  "the panel keeps the ChatRouter graph behind its lazy boundary",
);
assert.match(
  rightChatPanel,
  /handleRef=\{handleRouterRef\}/,
  "the lazy ChatRouter receives its imperative handle as a normal prop",
);
assert.match(
  workspace,
  /const rightChat = \([\s\S]*?<RightChatPanel/,
  "Workspace keeps the panel DOM available while it is closed",
);
assert.match(
  workspace,
  /onRightChatOpenChange=\{setRightChatOpen\}/,
  "Shell visibility reaches the persistent panel",
);
assert.match(
  workspace,
  /import \{ HomeComposer \} from "@\/components\/home-composer"/,
  "HomeComposer stays eager for the adjacent critical path",
);
for (const component of [
  "CommandPalette",
  "FamiliarsView",
  "GrimoireView",
  "InboxEscalationsView",
  "MobileHandoffModal",
  "NewReminderModal",
  "OnboardingOverlay",
  "OpenCovenSubmissionPage",
  "RailInspector",
  "AskSalemView",
  "ShortcutsSheet",
]) {
  assert.match(
    workspace,
    new RegExp(`import \\{[\\s\\S]*${component}[\\s\\S]*\\} from "@/components/lazy-surfaces"`),
    `${component} is imported through the lazy surface boundary`,
  );
}
for (const gate of [
  /\{paletteOpen && \(\s*<CommandPalette/,
  /\{shortcutsOpen && <ShortcutsSheet/,
  /\{reminderModalOpen && \(\s*<NewReminderModal/,
  /\{mobileHandoffOpen && \(\s*<MobileHandoffModal/,
]) {
  assert.match(workspace, gate, "lazy modal chunks load only after their open intent");
}
assert.match(
  workspace,
  /\{\(onboardingOpen \|\| onboardingMounted\) && \(\s*<OnboardingOverlay[\s\S]*open=\{onboardingOpen\}/,
  "onboarding loads on first open but remains mounted so local refs survive close/reopen while the server owns job progress",
);
assert.match(
  workspace,
  /const openOnboarding = useCallback\(\(\) => \{\s*setOnboardingOpen\(true\);/s,
  "shared openOnboarding opens onboarding manually after normal startup",
);
assert.match(
  workspace,
  /const openCreate = \(\) => \{\s*setOnboardingOpen\(true\);/s,
  "the cave:onboarding-open bridge opens onboarding manually",
);
assert.doesNotMatch(workspace, /fetch\("\/api\/onboarding\/bootstrap"/, "Workspace does not repeat the server startup bootstrap request");
assert.match(
  workspace,
  /onDismiss=\{\(\) => \{\s*setOnboardingMounted\(true\);[\s\S]*closeOnboarding\(\);/s,
  "manual overlay dismissal retains its lazy host before closing onboarding",
);

// The right companion rail was removed in favour of drag-to-split, so the
// workspace no longer computes rail visibility (showCompanionRail), a rail Chat
// tab, or a per-familiar rail-open restore effect.

assert.match(
  workspace,
  /const SURFACE_ORDER: WorkspaceMode\[\] = \[\s*"home", "chat", "board", "inbox", "browser",\s*\]/,
  "SURFACE_ORDER ascends with the merged sidebar top-to-bottom order (⌘1..⌘5)",
);

// ⌘[ / ⌘] cycle to the previous / next surface through SURFACE_ORDER (wraps).
assert.match(
  workspace,
  /e\.key === "\[" \|\| e\.key === "\]"[\s\S]{0,450}?SURFACE_ORDER\[next\]/,
  "⌘[ / ⌘] step through SURFACE_ORDER and setMode to the neighbouring surface",
);

// After the top-bar streamline: no breadcrumb, no Home button, no brand
// mark. The sidebar carries section + familiar identity instead.
assert.doesNotMatch(
  workspace,
  /surfaceLabel|subContext|SURFACE_LABELS|onOpenHome/,
  "Workspace no longer computes breadcrumb labels for the top bar",
);

assert.doesNotMatch(
  topBar,
  /top-bar__home-btn|top-bar__brand|top-bar__crumb/,
  "TopBar drops the brand/home/breadcrumb chrome — sidebar carries identity and nav",
);

assert.doesNotMatch(
  navigation,
  /\{ id: "agents", label: "Familiars"/,
  "The navigation registry should not expose a Familiars subpage",
);

assert.doesNotMatch(
  sidebar,
  /<FamiliarDock/,
  "Sidebar no longer renders the familiar dock (scope moved to the top-bar switcher)",
);

assert.match(
  topBar,
  /<FamiliarQuickSwitch/,
  "The top bar renders the familiar quick-switch strip (recent/pinned avatars + switcher)",
);

assert.match(
  workspace,
  /onSelectFamiliar: \(id, opts\) => selectFamiliarScope\(id, \{ \.\.\.opts, preserveSurface: modeRef\.current === "chat" \}\)/,
  "Workspace wires the top-bar familiar switcher into nullable familiar scope state",
);

assert.match(
  workspace,
  /const \[scopeIds, setScopeIds\] = useState<Set<string>>\(\(\) => new Set\(\)\)/,
  "Workspace should SSR-render the familiar scope as an empty set so server/client first render match",
);
assert.match(
  workspace,
  /const requestedActiveId = scopeIds\.size === 1 \? \[\.\.\.scopeIds\]\[0\]! : null/,
  "Workspace derives the requested single-primary familiar id from the scope set",
);
assert.match(
  workspace,
  /import \{[\s\S]*resolveLoadedActiveFamiliarId,[\s\S]*resolveWorkspaceActiveFamiliarId,[\s\S]*\} from "@\/lib\/active-familiar";[\s\S]*const loadedActiveId = resolveLoadedActiveFamiliarId\(requestedActiveId, visibleFamiliars\);[\s\S]*const activeId = resolveWorkspaceActiveFamiliarId\(\s*requestedActiveId,\s*visibleFamiliars,\s*familiarsLoaded,\s*familiarRosterLoadedSuccessfully,\s*\);/,
  "workspace keeps the requested familiar through roster hydration and clears it only after a successful roster proves it stale",
);

assert.match(
  workspace,
  /const active = visibleFamiliars\.find\(\(f\) => f\.id === activeId\) \?\? null;/,
  "Workspace detail surfaces read the active familiar from the loaded non-archived roster only",
);
assert.match(
  workspace,
  /const calendarFamiliarId = activeId \?\? visibleFamiliars\[0\]\?\.id \?\? null;/,
  "calendar fallback prefers the first loaded non-archived familiar",
);
assert.doesNotMatch(workspace, /chatProjectBlockedRef/);
assert.doesNotMatch(
  workspace,
  /const activeId = scopeIds\.size === 1 \? \[\.\.\.scopeIds\]\[0\]! : null/,
  "Workspace should not use an unchecked persisted familiar id directly once the loaded roster is known",
);
assert.doesNotMatch(
  workspace,
  /useState<Set<string>>\(\(\) => new Set\(getFamiliarScope\(\)\)\)/,
  "Workspace must not read localStorage in the scope useState initializer",
);
assert.match(
  workspace,
  /if \(storage === null\) \{[\s\S]*?blockWorkspaceContextPersistence\(["']Couldn't restore saved workspace context\. Using your familiar scope\.[\s\S]*?\}/,
  "mount restore treats a missing browser storage adapter as a failed restore and falls back to the legacy familiar scope",
);
assert.match(
  workspace,
  /catch \(err\) \{[\s\S]*?blockWorkspaceContextPersistence\([\s\S]*?readWorkspaceContext failed on mount:[\s\S]*?err[\s\S]*?\)/,
  "mount restore shares the thrown read failure path with the null-adapter path",
);
assert.match(
  workspace,
  /setActiveFamiliarHydrated\(true\)[\s\S]{0,50}setWorkspaceContextHydrated\(true\)/,
  "mount restore always completes hydration flags even when readWorkspaceContext fails",
);
assert.match(
  workspace,
  /if \(!workspaceContextPersistenceBlocked\) \{[\s\S]*?if \(storage === null\) \{[\s\S]*?blockWorkspaceContextPersistence\(["']Couldn't save workspace context\.[\s\S]*?\}/,
  "persist blocks versioned writes and announces save failure when the browser storage adapter is missing",
);
assert.match(
  workspace,
  /if \(!workspaceContextPersistenceBlocked\) \{[\s\S]*?try \{[\s\S]*?writeWorkspaceContext\(storage, \{[\s\S]*?projectId: null,[\s\S]*?familiarIds: \[\.\.\.scopeIds\],[\s\S]*?\}\)[\s\S]*?\} catch \(err\) \{[\s\S]*?blockWorkspaceContextPersistence\([\s\S]*?writeWorkspaceContext failed during persist:[\s\S]*?err[\s\S]*?\)/,
  "persist still catches thrown writes and routes them through the shared blocked/announce helper",
);
assert.match(
  workspace,
  /setFamiliarScope\(\[\.\.\.scopeIds\]\)/,
  "persist continues setFamiliarScope even when versioned persistence is blocked (legacy mirror not suppressed)",
);


assert.match(
  workspace,
  /resolveActingFamiliar\(workspaceFamiliarScope, eligibleFamiliarIds\)/,
  "workspace derives one actor without a first-member fallback",
);

assert.doesNotMatch(
  workspace,
  /if \(!id\) return;[\s\S]*getLastSurface\(id\)/,
  "main context selection no longer restores an unrelated familiar surface",
);
assert.doesNotMatch(
  workspace,
  /Applies to new chats\. This view is not filtered by project yet\./,
  "the left rail does not show the obsolete project-scope disclaimer",
);

// Global familiar eligibility comes from the verified roster.
assert.match(workspace, /const eligibleWorkspaceFamiliars = familiarRosterLoadedSuccessfully && !familiarRosterLoading \? resolvedFamiliars : \[\]/);
assert.match(workspace, /selectedFamiliarIds: scopeIds/);
assert.match(workspace, /allFamiliars: resolvedFamiliars/);
assert.match(workspace, /eligibleFamiliars=\{eligibleWorkspaceFamiliars\}/);
assert.doesNotMatch(workspace, /selectedWorkspaceProjectId|selectWorkspaceProject|effectiveProjectCrewLoading/);

const sidebarMinimalSrc = readFileSync(new URL("./sidebar-minimal.tsx", import.meta.url), "utf8");
const workspaceSidebarSrc = readFileSync(new URL("./workspace-sidebar.tsx", import.meta.url), "utf8");

assert.doesNotMatch(sidebarMinimalSrc, /projectCrewLoading|onProjectChange/);
assert.doesNotMatch(
  workspaceSidebarSrc,
  /\/\/ ── Project \/ workspace context \(Task 6\)/,
  "the embedded chat list no longer re-declares the Task 6 context block",
);
// b7ecf460e ("decouple heartbeat from daemon diagnostics") retired the 5s
// usePausablePoll for daemon status: the connection supervisor owns its own
// cadence and backoff now, so the workspace only delegates to it. That commit
// updated daemon-start-button and settings-overview but missed this file, and
// the stale assertion sat red until the frontend gate ran again.
assert.match(
  workspace,
  /createDaemonConnectionSupervisor\(\{/,
  "Workspace delegates daemon status to the connection supervisor",
);
assert.match(
  workspace,
  /await daemonConnectionSupervisorRef\.current\?\.refresh\(\{\s*fresh: opts\?\.fresh === true \|\| opts\?\.trusted === true,?\s*\}\)/,
  "refreshDaemonStatus is a thin delegate to the supervisor, not its own fetch",
);
assert.doesNotMatch(
  workspace,
  /usePausablePoll\(\(\) => void refreshDaemonStatus\(\)/,
  "the retired 5s daemon-status poll must not come back — that is the decoupling",
);
assert.match(
  workspace,
  /usePausablePoll\(\(\) => loadSessions\(\), sessionsPollIntervalMs\(sessionsFailureStreak\), \{\s*serialize: true,\s*pauseWhileInputActive: true,?\s*\}\)/,
  "Workspace pauses the heavy sessions poll while a mobile text input is active",
);
assert.match(
  workspace,
  /usePausablePoll\(\(\) => refreshEscalations\(\), 30_000, \{\s*serialize: true,\s*pauseWhileInputActive: true,?\s*\}\)/,
  "Workspace pauses the escalation poll while a mobile text input is active",
);
assert.match(
  workspace,
  /usePausablePoll\(\(\) => void refreshOpenTaskCards\(\), 60_000, \{\s*pauseWhileInputActive: true,[\s\S]*?\}\)/,
  "Workspace pauses the task-card poll while a mobile text input is active",
);
assert.match(
  workspace,
  /readSurfaceResource<[\s\S]*?>\("board:cards", opts\?\.force === true\)/,
  "Workspace shares the board landing resource for task badges and deadlines",
);
const openTaskRefresh = workspace.match(
  /const refreshOpenTaskCards = useCallback\(async \(opts\?: \{ force\?: boolean \}\) => \{[\s\S]*?\n  \}, \[\]\);/,
)?.[0];
assert.ok(openTaskRefresh, "Workspace keeps a bounded task-card refresh callback");
assert.doesNotMatch(
  openTaskRefresh,
  /fetch\("\/api\/board"/,
  "Workspace must not bypass board request coalescing with an independent raw fetch",
);

assert.doesNotMatch(
  workspace,
  /FamiliarAvatarRail|familiarRail=\{|sidebar-trigger-rail/,
  "Workspace no longer mounts the far-left familiar mini panel",
);

assert.match(
  navigation,
  /\{ id: "home", label: "Home", iconName: "ph:house-bold", kbd: "⌘1", description:/,
  "Home keeps its canonical shortcut hint",
);

assert.match(
  navigation,
  /\{ id: "browser", label: "Browser", iconName: "ph:globe", kbd: "⌘5", description: "Built-in web browser", group: "work", navHidden: true \}/,
  "Browser is kept for ⌘5/palette but navHidden from rendered navigation rows",
);

assert.doesNotMatch(navigation, /id:\s*"terminal"/, "Navigation does not expose Terminal as a standalone destination");

// ── Task 6: storage corruption guard ─────────────────────────────────────────
// workspaceContextPersistenceBlocked: boolean state, initially false.
assert.match(
  workspace,
  /const \[workspaceContextPersistenceBlocked, setWorkspaceContextPersistenceBlocked\] = useState\(false\)/,
  "workspaceContextPersistenceBlocked state is declared as boolean, initially false",
);
// Persist effect blocks writes on a missing adapter, not just on thrown writes.
assert.match(
  workspace,
  /if \(!workspaceContextPersistenceBlocked\) \{[\s\S]*?if \(storage === null\) \{[\s\S]*?blockWorkspaceContextPersistence\(["']Couldn't save workspace context\./,
  "persist effect announces and blocks versioned writes when browser storage is missing",
);
// workspaceContextPersistenceBlocked is in the persist effect's dependency array.
assert.match(
  workspace,
  /blockWorkspaceContextPersistence,\s*scopeIds,\s*workspaceContextHydrated,\s*workspaceContextPersistenceBlocked/,
  "persist effect dependency array includes the blocked flag and shared helper",
);
// setFamiliarScope (legacy mirror) runs unconditionally outside the gate.
assert.match(
  workspace,
  /setFamiliarScope\(\[\.\.\.scopeIds\]\);/,
  "setFamiliarScope (legacy mirror) still runs even when versioned persistence is blocked",
);
// Mount restore failure shares the null-adapter and thrown-read paths.
assert.match(
  workspace,
  /if \(storage === null\) \{[\s\S]*?blockWorkspaceContextPersistence\(["']Couldn't restore saved workspace context\. Using your familiar scope\./,
  "mount restore treats a missing adapter as a failed restore",
);
assert.match(
  workspace,
  /catch \(err\) \{[\s\S]*?blockWorkspaceContextPersistence\([\s\S]*?readWorkspaceContext failed on mount:[\s\S]*?err[\s\S]*?\)/,
  "mount restore routes thrown reads through the shared failure helper",
);
// writeWorkspaceContext failure still blocks and announces via the shared helper.
assert.match(
  workspace,
  /catch \(err\) \{[\s\S]*?blockWorkspaceContextPersistence\([\s\S]*?writeWorkspaceContext failed during persist:[\s\S]*?err[\s\S]*?\)/,
  "writeWorkspaceContext failure sets workspaceContextPersistenceBlocked",
);



console.log("workspace-familiars-landing: all assertions passed");
