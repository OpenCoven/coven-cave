// @ts-nocheck
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workspace = await readFile(new URL("./workspace.tsx", import.meta.url), "utf8");
const workspaceSidebar = await readFile(new URL("./workspace-sidebar.tsx", import.meta.url), "utf8");
const chatSurface = await readFile(new URL("./chat-surface.tsx", import.meta.url), "utf8");
const chatRouter = await readFile(new URL("./chat-router.tsx", import.meta.url), "utf8");
const chatView = await readFile(new URL("./chat-view.tsx", import.meta.url), "utf8");
const chatList = await readFile(new URL("./chat-list.tsx", import.meta.url), "utf8");
const projectsView = await readFile(new URL("./projects-view.tsx", import.meta.url), "utf8");

assert.match(
  workspace,
  /const locallyDeletedSessionIdsRef = useRef<Set<string>>\(new Set\(\)\)/,
  "Workspace should keep local delete tombstones beside shared session state",
);

assert.match(
  workspace,
  /const projectedSessions = applyChatAttentionProjections\([\s\S]*?filterDeletedSessions\(\(json\.sessions \?\? \[\]\) as SessionRow\[\], locallyDeletedSessionIdsRef\.current\)[\s\S]*?reqId/,
  "Workspace should filter every sessions/list response before projection reaches shared state",
);

assert.match(
  workspace,
  /const visibleBaseSessions = filterDeletedSessions\(baseSessions, locallyDeletedSessionIdsRef\.current\)[\s\S]*?attachGitHubTaskContext\(visibleBaseSessions, tasks\)/,
  "GitHub task enrichment should not reintroduce locally deleted sessions",
);

// The thread rail moved into the chat surface (cave-fh9so), and its
// one-at-a-time delete bridge moved with it. The fail-closed rule is unchanged:
// throw before hiding a row or invalidating cache.
assert.match(
  chatSurface,
  /if \(!res\.ok \|\| !json\.ok\) throw new Error\(json\.error \?\? "delete failed"\)/,
  "the rail's delete bridge fails closed before hiding a row or invalidating cache",
);

assert.match(
  workspace,
  /const handleSessionsDeleted = useCallback\(\(sessionIds: readonly string\[\]\) => \{[\s\S]*?recordDeletedSessionIds\(locallyDeletedSessionIdsRef\.current, sessionIds\)[\s\S]*?setSessions\(\(currentSessions\) => \{[\s\S]*?filterDeletedSessions\(/,
  "Workspace should own the confirmed-delete transition and remove ids from shared sessions",
);

assert.match(
  workspace,
  /for \(const sessionId of confirmedIds\) \{\s*invalidateConversation\(sessionId\);\s*invalidateChatAccess\(\{ sessionId, reason: "missing" \}\);\s*\}\s*void loadSessions\(\)/,
  "Workspace should invalidate confirmed ids and then refresh once in the background",
);

assert.match(
  chatSurface,
  /onSessionsDeleted\(\[session\.id\]\)/,
  "the rail's delete bridge reports through the shared deletion boundary",
)
assert.match(workspace, /onSessionsDeleted=\{handleSessionsDeleted\}/, "nested chat surfaces receive the shared boundary");

for (const component of ["ChatProjectWorkspace", "ProjectsView", "ChatRouter"]) {
  const invocation = chatSurface.match(new RegExp(`<${component}\\s[\\s\\S]*?/>`))?.[0] ?? "";
  assert.ok(invocation.includes("onSessionsDeleted={onSessionsDeleted}"), component + " must reconcile deleted sessions");
}
assert.equal(
  chatRouter.match(/onSessionsDeleted=\{onSessionsDeleted\}/g)?.length,
  3,
  "ChatRouter threads the boundary to the list, primary chat, and split-pane chats",
);

for (const [name, source] of [
  ["ChatView", chatView],
  ["ChatList", chatList],
  ["ProjectsView", projectsView],
]) {
  assert.match(
    source,
    /onSessionsDeleted: \(sessionIds: readonly string\[\]\) => void/,
    `${name} requires the shared delete boundary so a new caller cannot silently omit it`,
  );
}

const chatViewDelete = chatView.match(/const deleteChat = async \(\) => \{[\s\S]*?\n  \};/)?.[0] ?? "";
assert.match(chatViewDelete, /if \(!res\.ok \|\| !json\.ok\) \{[\s\S]*?return;[\s\S]*?onSessionsDeleted\(\[sessionId\]\)/);
assert.doesNotMatch(chatViewDelete, /invalidateConversation|onSessionsChanged/, "header delete delegates reconciliation only after success");

const chatListDelete = chatList.match(/const deleteSession = async[\s\S]*?\n  \};/)?.[0] ?? "";
assert.match(chatListDelete, /if \(!res\.ok \|\| !json\.ok\) \{[\s\S]*?return;[\s\S]*?onSessionsDeleted\(\[sessionId\]\)/);
assert.doesNotMatch(chatListDelete, /invalidateConversation|onSessionsChanged/, "list delete delegates reconciliation only after success");

// The Projects access page no longer deletes sessions itself, but its props
// contract still requires the shared boundary so a future caller can't omit
// it; the delete FLOWS live in ChatView/ChatList/Workspace, asserted above.
assert.doesNotMatch(projectsView, /invalidateConversation/, "Projects delegates cache invalidation to Workspace");
assert.match(chatList, /successfulSessionIds\([\s\S]*?if \(deletedIds\.length > 0\) onSessionsDeleted\(deletedIds\)/);

assert.match(
  workspaceSidebar,
  /const \[deleteError, setDeleteError\] = useState<string \| null>\(null\)/,
  "WorkspaceSidebar should retain failed deletes as visible row errors",
);

assert.match(
  workspaceSidebar,
  /catch \(err\) \{[\s\S]*?setDeleteError\(err instanceof Error \? err\.message : "delete failed"\)/,
  "WorkspaceSidebar should surface delete failures instead of clearing the row",
);

console.log("workspace-session-delete.test.ts passed");
