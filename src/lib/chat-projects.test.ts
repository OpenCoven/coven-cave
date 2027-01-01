import assert from "node:assert/strict";
import {
  chatProjectName,
  createChatProjectIndex,
  deriveChatProjectGroups,
  filterVisibleChatSessions,
  isGeneratedChatSession,
  isThreadReflectionSession,
  threadReflectionSessions,
} from "./chat-projects.ts";
import type { SessionRow } from "./types.ts";
import { sessionRow } from "../../tests/fixtures/session-row.ts";

function session(
  id: string,
  project_root: string,
  updated_at: string,
  familiarId: string | null,
  status = "completed",
): SessionRow {
  return sessionRow({
    id,
    project_root,
    harness: "codex",
    title: id,
    status,
    exit_code: null,
    created_at: updated_at,
    updated_at,
    familiarId,
    origin: "chat",
  });
}

const sessions = [
  session("old-alpha", "/work/alpha", "2026-06-01T00:00:00.000Z", "sage"),
  session("new-alpha", "/work/alpha", "2026-06-03T00:00:00.000Z", "cody", "running"),
  session("beta", "/work/beta", "2026-06-02T00:00:00.000Z", "nova"),
  session("status-archived", "/work/alpha", "2026-06-04T00:00:00.000Z", "cody", "archived"),
  session("scratch", "", "2026-06-05T00:00:00.000Z", "charm"),
];

const projects = [
  {
    id: "alpha",
    name: "Alpha",
    root: "/work/alpha",
    repoUrl: "https://github.com/OpenCoven/alpha",
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
  },
  { id: "known-empty", name: "Known Empty", root: "/work/empty", createdAt: "2026-06-01T00:00:00.000Z", updatedAt: "2026-06-01T00:00:00.000Z" },
];

assert.deepEqual(
  filterVisibleChatSessions(sessions, null).map((s) => s.id),
  ["scratch", "new-alpha", "beta", "old-alpha"],
  "generic Familiars scope should keep chats from every familiar while hiding dead sessions",
);

assert.deepEqual(
  filterVisibleChatSessions(sessions, "cody").map((s) => s.id),
  ["new-alpha"],
  "specific familiar scope should still show only that familiar's chats",
);

// Cave-archived chats (archived_at stamped, status still e.g. "completed")
// are excluded by default so no rail/picker caller can surface them; the chat
// list's "Show archived" toggle opts back in explicitly.
{
  const archivedRow = { ...session("stashed", "/work/alpha", "2026-06-06T00:00:00.000Z", "cody"), archived_at: "2026-06-06T01:00:00.000Z" };
  const withArchived = [...sessions, archivedRow];
  assert.deepEqual(
    filterVisibleChatSessions(withArchived, null).map((s) => s.id),
    ["scratch", "new-alpha", "beta", "old-alpha"],
    "archived_at rows are hidden by default",
  );
  assert.deepEqual(
    filterVisibleChatSessions(withArchived, null, { includeArchived: true }).map((s) => s.id),
    ["stashed", "scratch", "new-alpha", "beta", "old-alpha"],
    "includeArchived keeps archived_at rows for the explicit toggle",
  );
  assert.deepEqual(
    filterVisibleChatSessions(withArchived, "cody", { includeArchived: true }).map((s) => s.id),
    ["stashed", "new-alpha"],
    "includeArchived still applies the familiar scope",
  );
}

// Dead-status caveats: `archived` stays hidden outright, while killed/orphaned/
// stopped chats that still have a Cave-local conversation remain visible as
// recoverable history. Daemon-only rows with those statuses stay hidden.
{
  const recoverable = [
    { ...session("recoverable-orphan", "", "2026-06-11T09:00:00.000Z", "nova", "orphaned"), hasLocalConversation: true },
    { ...session("recoverable-killed", "", "2026-06-11T10:00:00.000Z", "cody", "killed"), hasLocalConversation: true },
    { ...session("recoverable-stopped", "", "2026-06-11T11:00:00.000Z", "charm", "stopped"), hasLocalConversation: true },
    { ...session("daemon-orphan", "", "2026-06-11T12:00:00.000Z", "sage", "orphaned") },
    { ...session("status-archived", "", "2026-06-11T13:00:00.000Z", "sage", "archived"), hasLocalConversation: true },
  ];
  assert.deepEqual(
    filterVisibleChatSessions(recoverable, null).map((s) => s.id),
    ["recoverable-stopped", "recoverable-killed", "recoverable-orphan"],
    "only Cave-backed recoverable dead-status chats should stay visible, in recency order",
  );
}

// Externally-generated sessions stay out of the chat lists: daemon-only runs
// flagged `generated` (journal narratives, flows, automations, CLI) and
// generator origins (canvas refines, cron/heartbeat automations). They remain
// reachable from their origination surfaces; the chat rail is for chats.
{
  const noisy: SessionRow[] = [
    ...sessions,
    { ...session("journal-run", "", "2026-06-06T00:00:00.000Z", "nova"), generated: true },
    { ...session("canvas-refine", "", "2026-06-07T00:00:00.000Z", "nova"), origin: "canvas" },
    { ...session("cron-sweep", "", "2026-06-08T00:00:00.000Z", "nova"), origin: "cron" },
    { ...session("heartbeat-tick", "", "2026-06-09T00:00:00.000Z", "nova"), origin: "heartbeat" },
    { ...session("task-chat", "/work/alpha", "2026-06-10T00:00:00.000Z", "nova"), origin: "board" },
    { ...session("telegram-ping", "", "2026-06-11T00:00:00.000Z", "nova"), origin: "mention" },
  ];
  assert.deepEqual(
    filterVisibleChatSessions(noisy, null).map((s) => s.id),
    ["telegram-ping", "task-chat", "scratch", "new-alpha", "beta", "old-alpha"],
    "generated runs and canvas/cron/heartbeat origins are hidden; board tasks and mentions stay",
  );
}

const groups = deriveChatProjectGroups(filterVisibleChatSessions(sessions, null), projects);
const indexedGroups = deriveChatProjectGroups(
  filterVisibleChatSessions(sessions, null),
  projects,
  createChatProjectIndex(projects),
);

assert.deepEqual(
  indexedGroups,
  groups,
  "the indexed project lookup preserves the canonical grouping result",
);

{
  const duplicateRootProjects = [
    ...projects,
    {
      id: "alpha-duplicate",
      name: "Alpha duplicate",
      root: "/work/alpha/",
      createdAt: "2026-06-02T00:00:00.000Z",
      updatedAt: "2026-06-02T00:00:00.000Z",
    },
  ];
  assert.equal(
    createChatProjectIndex(duplicateRootProjects).byRoot.get("/work/alpha")?.id,
    "alpha",
    "indexed lookup preserves projectForRoot's first-match behavior for duplicate roots",
  );
}

assert.deepEqual(
  groups.filter((group) => group.sessions.length > 0).map((group) => ({
    root: group.projectRoot,
    defaultFamiliarId: group.defaultFamiliarId,
    sessionIds: group.sessions.map((s) => s.id),
  })),
  [
    { root: "/work/alpha", defaultFamiliarId: "cody", sessionIds: ["new-alpha", "old-alpha"] },
    { root: "/work/beta", defaultFamiliarId: "nova", sessionIds: ["beta"] },
    { root: null, defaultFamiliarId: "charm", sessionIds: ["scratch"] },
  ],
  "project groups should order by latest chat activity, with No project last, and expose the latest familiar for launch",
);

assert.deepEqual(
  groups.map((group) => group.organization.label),
  ["OpenCoven", "No organization", "No organization"],
  "registered projects derive organization metadata while unregistered/no-project groups stay explicit",
);

// The project holding the most recent chat floats to the top — recency beats
// the alphabet.
{
  const recencyGroups = deriveChatProjectGroups(
    [
      session("alpha-old", "/work/alpha", "2026-06-01T00:00:00.000Z", "cody"),
      session("zeta-new", "/work/zeta", "2026-06-09T00:00:00.000Z", "nova"),
      session("beta-mid", "/work/beta", "2026-06-05T00:00:00.000Z", "sage"),
    ],
    projects,
  );
  assert.deepEqual(
    recencyGroups.map((group) => group.projectRoot),
    ["/work/zeta", "/work/beta", "/work/alpha"],
    "the latest chat's project tops the rail even when it sorts last alphabetically",
  );
}

assert.equal(chatProjectName("/work/alpha", projects), "Alpha");
assert.equal(chatProjectName("/Users/x/repos/coven-cave", projects), "coven-cave");
assert.equal(chatProjectName("C:\\repos\\coven-tools", projects), "coven-tools");
assert.equal(chatProjectName("/trailing/slash/", projects), "slash");
assert.equal(chatProjectName(null, projects), "No project");
assert.equal(chatProjectName("", projects), "No project");

const knownOnlyGroups = deriveChatProjectGroups([], projects);
assert.deepEqual(
  knownOnlyGroups,
  [],
  "empty projects should stay out of the chat rail until they have sessions",
);

const worktreeGroups = deriveChatProjectGroups(
  [
    session("feature-a", "/Users/val/worktrees/feature-a/coven-cave", "2026-06-06T00:00:00.000Z", "cody"),
    session("feature-b", "/Users/val/worktrees/feature-b/coven-cave", "2026-06-07T00:00:00.000Z", "cody"),
  ],
  [],
);
assert.deepEqual(
  worktreeGroups.map((group) => group.projectName),
  ["feature-b/coven-cave", "feature-a/coven-cave"],
  "duplicate worktree repo names should include the parent directory and order by recency",
);

// Linked worktrees can live anywhere, so path-shape heuristics are not enough.
// The server's git-common-dir enrichment names the owning checkout and the
// project rail nests the worktree chat beneath that registered project.
{
  const linked = {
    ...session("linked-worktree", "/tmp/feature-a", "2026-06-08T00:00:00.000Z", "cody"),
    git: {
      isWorktree: true,
      worktreeRoot: "/tmp/feature-a",
      repositoryRoot: "/work/alpha",
    },
  };
  const [linkedGroup] = deriveChatProjectGroups([linked], projects);
  assert.equal(linkedGroup.projectId, "alpha");
  assert.equal(linkedGroup.projectRoot, "/work/alpha");
  assert.equal(linkedGroup.runtimeHost, null);
  assert.deepEqual(linkedGroup.sessions.map((row) => row.id), ["linked-worktree"]);
}

// The same path on this machine and an SSH host is two project identities.
// Remote roots do not borrow a local registry id, and multiple sessions on the
// same remote host/root still coalesce normally.
{
  const local = session("local-alpha", "/work/alpha", "2026-06-08T00:00:00.000Z", "cody");
  const remote = {
    ...session("remote-alpha", "/work/alpha", "2026-06-09T00:00:00.000Z", "nova"),
    runtime: "ssh:build-box:/work/alpha",
  };
  const remoteOlder = {
    ...session("remote-alpha-old", "", "2026-06-07T00:00:00.000Z", "sage"),
    runtime: "ssh:build-box:/work/alpha",
  };
  const hostGroups = deriveChatProjectGroups([local, remote, remoteOlder], projects);
  assert.equal(hostGroups.length, 2);
  assert.deepEqual(
    hostGroups.map((entry) => ({
      projectId: entry.projectId,
      root: entry.projectRoot,
      host: entry.runtimeHost,
      name: entry.projectName,
      sessions: entry.sessions.map((row) => row.id),
    })),
    [
      {
        projectId: null,
        root: "/work/alpha",
        host: "build-box",
        name: "build-box/alpha",
        sessions: ["remote-alpha", "remote-alpha-old"],
      },
      {
        projectId: "alpha",
        root: "/work/alpha",
        host: null,
        name: "Alpha",
        sessions: ["local-alpha"],
      },
    ],
  );
}

// Analytics-spawned discussion threads remain normal chat threads.
{
  const analyticsThread = { ...session("analytics-1", "/work/alpha", "2026-06-09T00:00:00.000Z", "cody"), origin: "chat" as const };
  const visible = filterVisibleChatSessions([...sessions, analyticsThread], null);
  assert.ok(visible.some((s) => s.id === "analytics-1"), "analytics discussion sessions stay in the chat list");
  assert.ok(visible.some((s) => s.id === "beta"), "ordinary chat sessions still show");
}

// Groups carry the registered project's explicit color for avatar rendering.
{
  const colored = deriveChatProjectGroups(
    [session("tinted", "/work/alpha", "2026-06-06T00:00:00.000Z", "cody")],
    [{ id: "alpha", name: "Alpha", root: "/work/alpha", color: "oklch(0.74 0.12 250)", createdAt: "", updatedAt: "" }],
  );
  assert.equal(colored[0]?.projectColor, "oklch(0.74 0.12 250)", "group exposes the project color");
  const uncolored = deriveChatProjectGroups(
    [session("plain", "/somewhere/else", "2026-06-06T00:00:00.000Z", "cody")],
    [],
  );
  assert.equal(uncolored[0]?.projectColor, null, "unregistered roots have no explicit color");
}

console.log("chat-projects.test.ts: ok");

// ── resolveChatProjectSelection ───────────────────────────────────────────────
// REGRESSION (2026-07-02): an existing session whose recorded cwd maps to no
// registered project (typically the familiar's own workspace) must resolve to
// "No project" — NOT default to the first registered project, whose root would
// re-root the next turn's cwd and fork the harness session.
{
  const { NO_PROJECT_ID, resolveChatProjectSelection } = await import("./chat-projects.ts");
  const roster = [
    { id: "p1", name: "Alpha", root: "/work/alpha", createdAt: "", updatedAt: "" },
    { id: "p2", name: "Beta", root: "/work/beta", createdAt: "", updatedAt: "" },
  ];
  const base = { draftId: null, fallbackProjectRoot: null, projects: roster };

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: true,
      sessionProjectRoot: "/Users/me/.coven/workspaces/familiars/cody",
    }),
    { projectId: NO_PROJECT_ID, project: null },
    "a session in an unregistered cwd (familiar workspace) is No project — never the first project",
  );

  assert.deepEqual(
    resolveChatProjectSelection({ ...base, hasSession: true, sessionProjectRoot: "" }),
    { projectId: NO_PROJECT_ID, project: null },
    "a session with no recorded cwd is also No project",
  );

  assert.deepEqual(
    resolveChatProjectSelection({ ...base, hasSession: true, sessionProjectRoot: "/work/beta" }),
    { projectId: "p2", project: roster[1] },
    "a session recorded in a registered project keeps resolving to that project",
  );

  assert.deepEqual(
    resolveChatProjectSelection({ ...base, hasSession: false, sessionProjectRoot: undefined }),
    { projectId: NO_PROJECT_ID, project: null },
    "a brand-new chat has no project",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: false,
      sessionProjectRoot: undefined,
      fallbackProjectRoot: "/work/beta",
    }),
    { projectId: "p2", project: roster[1] },
    "a new chat opened with a registered root scopes to that project",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      draftId: "p2",
      hasSession: true,
      sessionProjectRoot: "/Users/me/.coven/workspaces/familiars/cody",
    }),
    { projectId: "p2", project: roster[1] },
    "an explicit user pick overrides the No-project default",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      draftId: NO_PROJECT_ID,
      hasSession: true,
      sessionProjectRoot: "/work/beta",
    }),
    { projectId: NO_PROJECT_ID, project: null },
    "an explicit No-project pick sticks even when the session cwd is registered",
  );

  assert.deepEqual(
    resolveChatProjectSelection({ ...base, draftId: "gone", hasSession: true, sessionProjectRoot: "/work/beta" }),
    { projectId: "gone", project: null },
    "a stale explicit project never silently substitutes the first project",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      draftId: null,
      hasSession: true,
      sessionProjectRoot: "/Users/me/.coven/workspaces/familiars/cody",
      fallbackProjectRoot: null,
      projects: [],
    }),
    { projectId: NO_PROJECT_ID, project: null },
    "an empty roster resolves existing sessions to No project, not undefined state",
  );

  // ── Linked task project (2026-07-03) ────────────────────────────────────────
  // A chat tied to a board card belongs in that card's project — even when the
  // session was recorded elsewhere (a task chat mis-rooted in the app's own
  // cwd displayed the wrong project in the picker).
  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: true,
      sessionProjectRoot: "/work/alpha",
      taskProjectId: "p2",
    }),
    { projectId: "p2", project: roster[1] },
    "the linked task's projectId outranks the session's recorded cwd",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: true,
      sessionProjectRoot: "/work/alpha",
      taskProjectId: null,
      taskCwd: "/work/beta",
    }),
    { projectId: "p2", project: roster[1] },
    "a task without a stable projectId still maps through its cwd",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: true,
      sessionProjectRoot: "/work/alpha",
      taskProjectId: "deleted-project",
      taskCwd: "/somewhere/unregistered",
    }),
    { projectId: "p1", project: roster[0] },
    "a task whose project no longer resolves falls through to the session mapping",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      draftId: "p1",
      hasSession: true,
      sessionProjectRoot: "/work/alpha",
      taskProjectId: "p2",
    }),
    { projectId: "p1", project: roster[0] },
    "an explicit user pick still beats the linked task's project",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      draftId: NO_PROJECT_ID,
      hasSession: true,
      sessionProjectRoot: "/work/alpha",
      taskProjectId: "p2",
    }),
    { projectId: NO_PROJECT_ID, project: null },
    "an explicit No-project pick also beats the linked task's project",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: false,
      sessionProjectRoot: undefined,
      taskProjectId: "p2",
    }),
    { projectId: "p2", project: roster[1] },
    "a brand-new task chat opens scoped to the task's project, not the first project",
  );

  // ── Most recent chat's project (recentProjectRoot) ─────────────────────────
  // A brand-new chat with no other context starts in the project the most
  // recent chat ran in, so back-to-back chats stay in the working project
  // instead of snapping to the alphabetically-first one.
  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: false,
      sessionProjectRoot: undefined,
      recentProjectRoot: "/work/beta",
    }),
    { projectId: NO_PROJECT_ID, project: null },
    "recent work never assigns the new draft a project",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: false,
      sessionProjectRoot: undefined,
      fallbackProjectRoot: "/work/alpha",
      recentProjectRoot: "/work/beta",
    }),
    { projectId: "p1", project: roster[0] },
    "an opener root (e.g. a project group's + button) outranks the recency default",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: false,
      sessionProjectRoot: undefined,
      taskProjectId: "p1",
      recentProjectRoot: "/work/beta",
    }),
    { projectId: "p1", project: roster[0] },
    "a linked task's project outranks the recency default",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      draftId: NO_PROJECT_ID,
      hasSession: false,
      sessionProjectRoot: undefined,
      recentProjectRoot: "/work/beta",
    }),
    { projectId: NO_PROJECT_ID, project: null },
    "an explicit No-project pick beats the recency default",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: false,
      sessionProjectRoot: undefined,
      recentProjectRoot: "/somewhere/unregistered",
    }),
    { projectId: NO_PROJECT_ID, project: null },
    "an unregistered recent root leaves the draft untagged",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: true,
      sessionProjectRoot: "/Users/me/.coven/workspaces/familiars/cody",
      recentProjectRoot: "/work/beta",
    }),
    { projectId: NO_PROJECT_ID, project: null },
    "recency never re-roots an EXISTING session in an unregistered cwd",
  );

  // ── Unregistered opener roots (worktree hand-off) ──────────────────────────
  // REGRESSION (2026-07-23): "New worktree…" dispatches a new chat at the
  // freshly provisioned `.worktrees/<branch>` checkout. That root maps to no
  // registered project, so the resolver used to drop it and fall through to
  // the recent/first project — the chat silently ran in the shared checkout
  // the worktree was created to avoid. An explicit opener root now resolves
  // to its registered parent project, with the checkout root carried
  // separately for runtime execution.
  const worktreeRoot = "/work/alpha/.worktrees/feat-x";

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: false,
      sessionProjectRoot: undefined,
      fallbackProjectRoot: worktreeRoot,
      recentProjectRoot: "/work/beta",
    }),
    { projectId: "p1", project: roster[0], unregisteredRoot: worktreeRoot },
    "a new worktree chat keeps its runtime root and authorizes through the registered parent project",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: false,
      sessionProjectRoot: undefined,
      fallbackProjectRoot: `${worktreeRoot}/`,
    }),
    { projectId: "p1", project: roster[0], unregisteredRoot: worktreeRoot },
    "the opener root is normalized (trailing slash trimmed)",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: true,
      sessionProjectRoot: worktreeRoot,
      fallbackProjectRoot: worktreeRoot,
    }),
    { projectId: "p1", project: roster[0], unregisteredRoot: worktreeRoot },
    "the worktree root and parent authorization survive the first send",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: true,
      sessionProjectRoot: "/Users/me/.coven/workspaces/familiars/cody",
      fallbackProjectRoot: worktreeRoot,
    }),
    { projectId: NO_PROJECT_ID, project: null },
    "a DIFFERENT session opened into a worktree-rooted view keeps its own home",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      draftId: "p2",
      hasSession: false,
      sessionProjectRoot: undefined,
      fallbackProjectRoot: worktreeRoot,
    }),
    { projectId: "p2", project: roster[1] },
    "an explicit user pick still beats the opener's worktree root",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: false,
      sessionProjectRoot: undefined,
      taskProjectId: "p1",
      fallbackProjectRoot: worktreeRoot,
    }),
    { projectId: "p1", project: roster[0] },
    "a linked task's project still beats the opener's worktree root",
  );

  // ── Reopened worktree chats (cave-k0ra) ─────────────────────────────────────
  // REGRESSION (2026-07-23): a chat created in a `.worktrees/<branch>` checkout
  // kept its root only while the opener's fallbackProjectRoot still matched.
  // Reopened later from the chat list, the view root differs (or is absent),
  // the resolver returned bare No-project, and the chat lost its home: git
  // chip hidden, enhance in "chat" mode. A recorded cwd under a registered
  // project's `.worktrees/` dir now carries through as unregisteredRoot while
  // the parent project remains the visible, access-bearing selection.
  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: true,
      sessionProjectRoot: worktreeRoot,
      fallbackProjectRoot: null,
    }),
    { projectId: "p1", project: roster[0], unregisteredRoot: worktreeRoot },
    "a reopened worktree chat keeps its runtime home and registered parent project",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: true,
      sessionProjectRoot: worktreeRoot,
      fallbackProjectRoot: "/work/beta",
      recentProjectRoot: "/work/beta",
    }),
    { projectId: "p1", project: roster[0], unregisteredRoot: worktreeRoot },
    "a mismatched view root never strips a worktree session of its recorded home",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: true,
      sessionProjectRoot: `${worktreeRoot}/`,
      fallbackProjectRoot: null,
    }),
    { projectId: "p1", project: roster[0], unregisteredRoot: worktreeRoot },
    "the recorded worktree root is normalized (trailing slash trimmed)",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: true,
      sessionProjectRoot: "/elsewhere/.worktrees/feat-x",
      fallbackProjectRoot: null,
    }),
    { projectId: NO_PROJECT_ID, project: null },
    "a worktree under an UNREGISTERED parent stays bare No-project — its cwd is never surfaced",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: true,
      sessionProjectRoot: "/work/alphax/.worktrees/feat-x",
      fallbackProjectRoot: null,
    }),
    { projectId: NO_PROJECT_ID, project: null },
    "containment is separator-exact: /work/alphax never matches project root /work/alpha",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: true,
      sessionProjectRoot: "/work/alpha/.worktrees-evasion/feat-x",
      fallbackProjectRoot: null,
    }),
    { projectId: NO_PROJECT_ID, project: null },
    "only the literal .worktrees/ directory qualifies — sibling dirs sharing the prefix do not",
  );

  assert.deepEqual(
    resolveChatProjectSelection({
      ...base,
      hasSession: true,
      sessionProjectRoot: "/work/alpha/.worktrees/feat-x/../../escape",
      fallbackProjectRoot: null,
    }),
    { projectId: NO_PROJECT_ID, project: null },
    "dot-segment traversal cannot claim a registered worktree parent",
  );
}

// ── recentChatProjectRoot ────────────────────────────────────────────────────
// The root fed into the recency default above: the registered project of the
// newest visible chat. Unregistered/no-project chats are skipped (they can't
// seed a registered-project picker); archived and generated rows never count.
{
  const { recentChatProjectRoot } = await import("./chat-projects.ts");
  const roster = [
    { id: "alpha", name: "Alpha", root: "/work/alpha", createdAt: "", updatedAt: "" },
    { id: "beta", name: "Beta", root: "/work/beta", createdAt: "", updatedAt: "" },
  ];

  assert.equal(
    recentChatProjectRoot(
      [
        session("older-beta", "/work/beta", "2026-06-01T00:00:00.000Z", "nova"),
        session("newest-alpha", "/work/alpha", "2026-06-03T00:00:00.000Z", "cody"),
      ],
      roster,
    ),
    "/work/alpha",
    "the newest chat's registered project wins",
  );

  assert.equal(
    recentChatProjectRoot(
      [
        session("newest-scratch", "", "2026-06-05T00:00:00.000Z", "charm"),
        session("unregistered", "/somewhere/else", "2026-06-04T00:00:00.000Z", "sage"),
        session("registered", "/work/beta", "2026-06-02T00:00:00.000Z", "nova"),
      ],
      roster,
    ),
    "/work/beta",
    "no-project and unregistered chats are skipped, not treated as a default",
  );

  assert.equal(
    recentChatProjectRoot(
      [
        { ...session("stashed", "/work/alpha", "2026-06-09T00:00:00.000Z", "cody"), archived_at: "2026-06-09T01:00:00.000Z" },
        session("status-archived", "/work/alpha", "2026-06-08T00:00:00.000Z", "cody", "archived"),
        session("live", "/work/beta", "2026-06-07T00:00:00.000Z", "nova"),
      ],
      roster,
    ),
    "/work/beta",
    "archived chats don't drive the default",
  );

  assert.equal(
    recentChatProjectRoot(
      [session("normalized", "/work/beta/", "2026-06-02T00:00:00.000Z", "nova")],
      roster,
    ),
    "/work/beta",
    "roots are normalized to the registered project's canonical root",
  );

  assert.equal(recentChatProjectRoot([], roster), null, "no sessions → no recency default");
  assert.equal(
    recentChatProjectRoot([session("any", "/work/alpha", "2026-06-01T00:00:00.000Z", "nova")], []),
    null,
    "no registered projects → no recency default",
  );
}

// ── Journal-narrative noise stays out of the chat lists (cave-buih) ─────────
{
  const base = sessionRow({ id: "j", project_root: "", status: "completed", updated_at: "2026-07-08T00:00:00Z", familiarId: "nova" });
  assert.equal(
    isGeneratedChatSession({ ...base, title: "anything", origin: "journal" }),
    true,
    "origin:journal rows are generated runs",
  );
  assert.equal(
    isGeneratedChatSession({ ...base, title: "Write a short narrative of my day (Jul 8) in the cave, as my familiar reporting back to me." }),
    true,
    "legacy untagged narratives hide by their exact machine-prompt title prefix",
  );
  assert.equal(
    isGeneratedChatSession({ ...base, title: "Write a short, first-person reflective journal entry about my…" }),
    true,
    "legacy reflection runs hide — including the ~60-char truncated titles the store actually keeps",
  );
  assert.equal(
    isGeneratedChatSession({ ...base, title: "Write a short story for my blog" }),
    false,
    "human chats that merely start with Write… stay visible",
  );
}

// Reflection runs get their own rail section: hidden from the live chat list,
// collected per familiar, archived runs dropped, newest first.
{
  const reflection = (id: string, familiarId: string, updated_at: string, extra: Partial<SessionRow> = {}): SessionRow => ({
    ...session(id, "/Users/me/.coven/workspaces/familiars/" + familiarId, updated_at, familiarId),
    title: "Thread you just completed (session…",
    origin: "enhance",
    ...extra,
  });
  const older = reflection("r1", "nova", "2026-09-27T10:00:00.000Z");
  const newer = reflection("r2", "nova", "2026-09-28T10:00:00.000Z");
  const archived = reflection("r3", "nova", "2026-09-28T11:00:00.000Z", { archived_at: "2026-09-28T12:00:00.000Z" });
  const otherFamiliar = reflection("r4", "cody", "2026-09-28T10:00:00.000Z");
  const promptEnhance = { ...reflection("e1", "nova", "2026-09-28T10:00:00.000Z"), title: "Rewrite this prompt" };
  const chat = session("c1", "/repo", "2026-09-28T10:00:00.000Z", "nova");
  const rows = [older, newer, archived, otherFamiliar, promptEnhance, chat];

  assert.equal(isThreadReflectionSession(newer), true);
  assert.equal(isThreadReflectionSession(promptEnhance), false, "other enhance runs stay plain generated runs");
  assert.equal(isThreadReflectionSession({ ...newer, origin: undefined }), false, "a human chat titled like the prompt is not a reflection");
  assert.deepEqual(threadReflectionSessions(rows, "nova").map((s) => s.id), ["r2", "r1"]);
  assert.deepEqual(threadReflectionSessions(rows, null).map((s) => s.id).sort(), ["r1", "r2", "r4"]);
  assert.deepEqual(filterVisibleChatSessions(rows, "nova").map((s) => s.id), ["c1"], "reflections never sit among live chats");
}
