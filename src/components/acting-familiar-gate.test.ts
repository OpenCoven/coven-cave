// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const gateSource = readFileSync(new URL("./acting-familiar-gate.tsx", import.meta.url), "utf8");
const workspaceSource = readFileSync(new URL("./workspace.tsx", import.meta.url), "utf8");
const workspaceSidebarSource = readFileSync(new URL("./workspace-sidebar.tsx", import.meta.url), "utf8");
const chatListSource = readFileSync(new URL("./chat-list.tsx", import.meta.url), "utf8");
const chatRouterSource = readFileSync(new URL("./chat-router.tsx", import.meta.url), "utf8");
const chatSurfaceSource = readFileSync(new URL("./chat-surface.tsx", import.meta.url), "utf8");
const familiarResolveSource = readFileSync(new URL("../lib/familiar-resolve.ts", import.meta.url), "utf8");
const projectsViewSource = readFileSync(new URL("./projects-view.tsx", import.meta.url), "utf8");
const accessGroupsSource = readFileSync(new URL("./access-groups-section.tsx", import.meta.url), "utf8");
const familiarProjectsSource = readFileSync(new URL("./familiar-studio-projects-tab.tsx", import.meta.url), "utf8");
const projectSetupSource = readFileSync(new URL("./project-setup-modal.tsx", import.meta.url), "utf8");

assert.match(gateSource, /<Modal/, "actor selection is a focus-trapped modal");
assert.match(gateSource, /ariaLabel=\{TITLE\} ariaDescribedBy=\{contextId\}/);
assert.match(gateSource, /id=\{contextId\}[^>]*>\{actionLabel\}/);
assert.match(gateSource, /eligibleFamiliars\.map/, "only verified project crew is listed");
assert.match(gateSource, /onChoose\(familiar\.id\)/, "selection returns an explicit actor");
assert.match(gateSource, /No familiars have access to this project/);
assert.match(gateSource, /No familiars are available/);
assert.doesNotMatch(gateSource, /eligibleFamiliars\[0\]/, "the gate never selects the first actor");

assert.match(
  workspaceSource,
  /pending\.resolve\(\{ familiarId: null, outcome: "superseded" \}\)/,
  "a second request cancels the first pending request",
);
const actorRequest = workspaceSource.slice(workspaceSource.indexOf("const requestActingFamiliarResult ="), workspaceSource.indexOf("const requestActingFamiliarResultRef ="));
assert.match(actorRequest, /if \(familiarRosterLoading \|\| !familiarRosterLoadedSuccessfully\)[\s\S]*outcome: "unavailable"[\s\S]*eligibleFamiliarIds\.includes\(preferredFamiliarId\)/);
assert.match(workspaceSource, /const eligibleWorkspaceFamiliars = familiarRosterLoadedSuccessfully && !familiarRosterLoading \? resolvedFamiliars : \[\]/);
assert.match(workspaceSource, /eligibleFamiliarIds = eligibleWorkspaceFamiliars\.map\(familiar => familiar\.id\)/);
assert.match(
  workspaceSource,
  /const \[familiarRosterLoading, setFamiliarRosterLoading\] = useState\(true\)/,
  "roster authority tracks unresolved refreshes",
);
assert.match(
  workspaceSource,
  /const loadFamiliars = useCallback\([\s\S]{0,750}setFamiliarRosterLoading\(true\)[\s\S]{0,100}setFamiliarRosterLoadedSuccessfully\(false\)/,
  "a new roster generation masks retained launch authority synchronously in state",
);
assert.match(
  workspaceSource,
  /familiarRosterLoading[\s\S]{0,120}\? resolvedFamiliars/,
  "global actor eligibility is empty while the latest roster request is unresolved",
);
assert.match(
  familiarResolveSource,
  /const includeArchived = options\?\.includeArchived \?\? false[\s\S]*if \(isArchived && !includeArchived\) continue/,
  "resolved familiar lists exclude archived identities by default",
);
assert.doesNotMatch(
  workspaceSource,
  /eligibleWorkspaceFamiliars[\s\S]{0,800}projectCrewRecords\.map/,
  "actor eligibility never bypasses archive-filtered resolved familiars",
);
assert.match(
  workspaceSource,
  /contextKey: actingFamiliarContextKey/,
  "pending actor requests capture their exact project and crew context",
);
assert.match(
  workspaceSource,
  /actingFamiliarContextKey = JSON\.stringify\(\[workspaceContextHydrated, workspaceFamiliarScope,[\s\S]*?registeredProjects\.map\(project => \[project\.id, project\.root\]\), eligibleFamiliarIds\]\)/,
  "actor requests are invalidated when the familiar scope, registered projects, or eligible actors change",
);
assert.match(
  workspaceSource,
  /pending\.contextKey !== actingFamiliarContextKey/,
  "a pending request cannot resolve after its project or crew context changes",
);
assert.match(
  workspaceSource,
  /eligibleFamiliarIds\.includes\(familiarId\)/,
  "the chosen actor is revalidated against current eligibility",
);
assert.match(
  workspaceSource,
  /const startWorkspaceChat = useCallback/,
  "shared rail launches pass through one actor gate",
);
assert.match(
  workspaceSource,
  /const startWorkspaceChat = useCallback\(\(request: AgentsNewChatRequest = \{\}\) =>/,
  "the actor gate preserves cross-surface launch payloads",
);
assert.match(
  workspaceSource,
  /const d = \(e as CustomEvent<AgentsNewChatRequest>\)\.detail;[\s\S]{0,100}startWorkspaceChat\(d \?\? \{\}\)/,
  "workspace validates every new-chat event through the shared gate, including preferred actors",
);
assert.match(
  workspaceSource,
  /setPendingAgentsNewChat\(readPendingAgentsNewChat\(\)\)/,
  "persisted handoffs are read without being consumed during cold boot",
);
assert.match(workspaceSource, /if \(!authority\.workspaceContextHydrated\) \{\s*await waitForActingFamiliarContextChange\(authority\.contextKey\);\s*continue;/);
assert.match(workspaceSource, /if \(!result\.familiarId\) \{[\s\S]{0,800}reportProblem\(PENDING_CHAT_NEEDS_FAMILIAR\); return;\s*\}/, "a pending brief survives cancelling actor selection");
assert.match(
  workspaceSource,
  /if \(!result\.familiarId\) \{[\s\S]{0,300}if \(result\.outcome === "cancelled" && !pendingChatCarriesWork\(request\)\) \{/,
  "only a bare New Chat, with no brief, draft or waiting caller, closes quietly when the chooser is cancelled (#7078)",
);
assert.match(workspaceSource, /const projectRoot = request\.projectRoot;\s*const launched = startFamiliarChat\(\s*result\.familiarId,\s*projectRoot,/, "replay preserves explicit roots and lets an omitted root follow the familiar default");
assert.match(
  workspaceSource,
  /while \(workspaceChatLaunchOwnerRef\.current\?\.generation === generation\) \{[\s\S]*?requestActingFamiliarResultRef\.current\([\s\S]{0,100}"New chat",[\s\S]{0,100}request\.familiarId,[\s\S]{0,180}result\.outcome === "context-changed"[\s\S]{0,80}continue/,
  "live launch payloads retry against the new authority when their actor context changes",
);
assert.match(
  workspaceSource,
  /const pendingActorRequest = actingFamiliarRequestRef\.current[\s\S]{0,260}pendingActorRequest\.resolve\(\{ familiarId: null, outcome: "superseded" \}\)/,
  "a newer live launch cancels an older chooser before its own authority checks",
);
const liveActorResultIndex = workspaceSource.indexOf(
  "const result = await requestActingFamiliarResultRef.current(",
);
const liveGenerationRecheckIndex = workspaceSource.indexOf(
  "if (generation !== workspaceChatRequestGenerationRef.current) return;",
  liveActorResultIndex,
);
const liveLaunchIndex = workspaceSource.indexOf(
  "startFamiliarChat(",
  liveActorResultIndex,
);
assert.ok(
  liveActorResultIndex >= 0
    && liveActorResultIndex < liveGenerationRecheckIndex
    && liveGenerationRecheckIndex < liveLaunchIndex,
  "an actor chosen for a superseded live request cannot launch",
);
assert.match(
  workspaceSource,
  /const resolveActorProjectAccess = useCallback[\s\S]{0,900}fetchProjectsFromCache\(familiarId, \{ force: true \}\)/,
  "all-project launches verify project access for the chosen actor",
);
assert.match(workspaceSource, /if \(actorHasProjectAccess === false\) \{[\s\S]{0,140}return false;/, "denied actor grants refuse the launch");
const liveAccessValidationIndex = workspaceSource.indexOf(
  "const actorHasProjectAccess = await resolveActorProjectAccess(",
  liveActorResultIndex,
);
const liveAccessArgumentIndex = workspaceSource.indexOf(
  "actorHasProjectAccess,",
  liveLaunchIndex,
);
assert.ok(
  liveActorResultIndex < liveAccessValidationIndex
    && liveAccessValidationIndex < liveLaunchIndex
    && liveLaunchIndex < liveAccessArgumentIndex,
  "live gated launches apply the chosen actor's project access result",
);
assert.match(
  workspaceSource,
  /actingFamiliarAuthorityRef\.current\.contextKey !== authority\.contextKey[\s\S]{0,500}currentAccessGeneration !== accessGeneration/,
  "live launches revalidate context and access generations after asynchronous checks",
);
const replay = workspaceSource.slice(workspaceSource.indexOf("const pending = pendingAgentsNewChat;"));
assert.match(replay, /workspaceChatLaunchOwnerRef\.current !== null\s*\) return;[\s\S]{0,240}startWorkspaceChat\(pending\)/, "replay leaves an active launch owner alone");
const liveProjectAlignmentIndex = workspaceSource.indexOf(
  "requestedProjectId = requestedWorkspaceProjectId(",
);
const liveActorValidationIndex = workspaceSource.indexOf(
  "const result = await requestActingFamiliarResultRef.current(",
  liveProjectAlignmentIndex,
);
assert.ok(
  liveProjectAlignmentIndex >= 0 && liveProjectAlignmentIndex < liveActorValidationIndex,
  "explicit project roots align shell authority before actor validation",
);
assert.match(replay, /if \(!firstUse\.loaded\) return;[\s\S]{0,200}startWorkspaceChat\(pending\)/, "persisted requests use the same validated launch path once first-use state loads");
assert.match(
  workspaceSource,
  /workspaceChatLaunchOwnerRef\.current = \{ generation \}[\s\S]*(?:finally \{|\.finally\(\(\) => \{)[\s\S]{0,220}workspaceChatLaunchOwnerRef\.current = null;[\s\S]{0,120}setPendingAgentsNewChatRetryEpoch/,
  "a superseded persisted handoff retries after the newer actor request settles",
);
// One sidebar now (cave-fh9so): the actor-gated launch is wired on
// SidebarMinimal, which is the only rail workspace mounts.
assert.match(
  workspaceSource,
  /<SidebarMinimal[\s\S]*onNewChat=\{startWorkspaceChat\}/,
  "the rail uses the actor-gated launch",
)
assert.match(
  workspaceSource,
  /e\.key\.toLowerCase\(\) === "n"[\s\S]{0,120}startWorkspaceChat\(\)/,
  "the advertised Chat keyboard shortcut uses the same actor gate",
);
assert.match(
  workspaceSource,
  /quickChatLaunchRef\.current = startWorkspaceChat/,
  "the global quick-chat shortcut uses shell context",
);
assert.match(
  workspaceSource,
  /case "\/new":[\s\S]{0,80}startWorkspaceChat\(\)/,
  "the slash-command blank chat uses shell context",
);
// One, not two, since cave-l9slw removed the desktop menu bar's New chat
// trigger; the mobile top bar is the only chrome control left. The invariant is
// unchanged and is what the count enforces: EVERY onOpenQuickChat handed to
// chrome is startWorkspaceChat, so no control can route around the actor gate.
{
  const wired = (workspaceSource.match(/onOpenQuickChat=\{startWorkspaceChat\}/g) ?? []).length;
  const total = (workspaceSource.match(/onOpenQuickChat=\{/g) ?? []).length;
  assert.ok(
    wired === 1 && total === wired,
    `the surviving quick-chat control uses shell context and no other handler is wired (${wired} via startWorkspaceChat of ${total} total)`,
  );
}
assert.doesNotMatch(
  workspaceSource,
  /startFamiliarChat\(activeId\)/,
  "generic blank-chat launches never bypass explicit actor resolution",
);
assert.doesNotMatch(
  workspaceSidebarSource,
  /onNewChat\(group\.projectRoot\)|New chat in \$\{label\}/,
  "session-derived project groups do not launch outside canonical shell context",
);
assert.doesNotMatch(
  chatListSource,
  /onNewChat\(projectRoot \?\? undefined|New session in \$\{projectRoot/,
  "the full-width Chat list has no session-derived project-group launcher",
);
const chatSurfaceLaunchBlock = workspaceSource.match(/<ChatSurface\b[\s\S]*?\n      \/>/)?.[0] ?? "";
assert.match(
  chatSurfaceLaunchBlock,
  /onRequestNewChat=\{startWorkspaceChat\}/,
  "the Chat list receives the shell-owned launch gate within its own component call",
);
assert.match(
  chatSurfaceSource,
  /<ChatRouter[\s\S]{0,800}onRequestNewChat=\{onRequestNewChat\}/,
  "ChatSurface forwards shell-owned launch requests",
);
assert.match(
  chatRouterSource,
  /onNewChat=\{\(projectRoot, familiarId, runtimeHost\) => \{[\s\S]{0,180}if \(onRequestNewChat\) \{[\s\S]{0,100}onRequestNewChat\(\);[\s\S]{0,100}return;/,
  "ChatRouter gates list launches before mutating its local view",
);
// The project-grouped rail is retired (cave-fh9so), but the gate it carried
// moved intact onto ChatList's own new-chat path: ask the shell rather than
// deriving an actor from historical sessions.
assert.match(
  chatRouterSource,
  /onNewChat=\{\(projectRoot, familiarId, runtimeHost\) => \{[\s\S]{0,120}if \(onRequestNewChat\) \{[\s\S]{0,80}onRequestNewChat\(\);[\s\S]{0,80}return;/,
  "the list's new-chat path cannot derive a new actor from historical sessions",
);
assert.match(
  chatRouterSource,
  /<NewChatLaunch[\s\S]{0,300}onRequestActor=\{onRequestNewChat\}/,
  "the unbound compose surface delegates actor choice to the shared gate",
);
assert.match(
  workspaceSource,
  /onStartChat=\{familiarId => startWorkspaceChat\(\{ familiarId \}\)\}/,
  "Familiar page starts a chat through the shared actor gate",
);
assert.match(
  chatSurfaceSource,
  /if \(!onRequestNewChat\) window\.addEventListener\("cave:agents-new-chat", onNewChat\)/,
  "a Chat surface delegates window launch ownership to the shell when it supplies the actor gate",
);
assert.doesNotMatch(
  workspaceSource,
  /if \(pending\.familiarId\) \{[\s\S]{0,500}startFamiliarChat/,
  "persisted preferred actors never bypass current eligibility",
);
assert.match(
  chatSurfaceSource,
  /\}, \[onRequestNewChat, onSetActiveFamiliar, withRouter\]\);/,
  "mounted Chat event listeners always use the current shell launch authority",
);
assert.match(
  projectsViewSource,
  /succeededProjectIds[\s\S]{0,800}publishProjectAccessChanged\(projectId\)/,
  "bulk direct-grant mutations invalidate every successfully changed project",
);
assert.match(
  accessGroupsSource,
  /affectedProjectIds[\s\S]{0,700}publishProjectAccessChanged\(projectId\)/,
  "access-group mutations invalidate every project whose effective crew may have changed",
);
assert.match(
  familiarProjectsSource,
  /if \(!res\.ok\) throw[\s\S]{0,120}publishProjectAccessChanged\(projectId\)/,
  "the per-familiar grant editor invalidates actor eligibility immediately after mutation success",
);
assert.match(
  familiarProjectsSource,
  /nextProposals[\s\S]{0,500}proposal\.status === "accepted"[\s\S]{0,260}publishProjectAccessChanged\(proposal\.projectId\)/,
  "loads invalidate actor eligibility for grants materialized while the proposal surface was closed",
);
assert.match(workspaceSource, /requestedProjectId = requestedWorkspaceProjectId\([\s\S]{0,130}authority\.registeredProjects,[\s\S]*?resolveActorProjectAccess\(\s*result\.familiarId,\s*requestedProjectId,\s*request\.projectRoot/, "explicit-root grants belong to the chosen actor");
assert.doesNotMatch(workspaceSource, /selectWorkspaceProject\(requestedProjectId\)/, "opening a requested project leaves browsing scope intact");
assert.ok(
  projectSetupSource.includes("publishProjectAccessChanged(project.id)") && projectSetupSource.includes("publishProjectAccessChanged(resolvedProject.id)"),
  "project setup invalidates successful direct and group grant mutations",
);
assert.match(
  workspaceSource,
  /<ActingFamiliarGate[\s\S]*eligibleFamiliars=\{eligibleWorkspaceFamiliars\}/,
  "the modal remains fail-closed for every selected-project state",
);

console.log("acting familiar gate contract passed");
