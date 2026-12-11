import { NextResponse } from "next/server";
import { bindingFor, loadConfig, recordSessionFamiliar, setSessionTitle } from "@/lib/cave-config";
import { loadBoard, readyToDispatch, recordLaunchBlocker, resolveLaunchBlockers, transitionCard, updateCard, type Card } from "@/lib/cave-board";
import { projectFolderBlockerLabel, projectFolderBlockerRef, projectFolderConfirmedEvidence } from "@/lib/task-launch-blockers";
import { loadProjects, projectById } from "@/lib/cave-projects";
import { chatProjectAccessId } from "@/lib/chat-project-access";
import { callDaemon, extractDaemonError } from "@/lib/coven-daemon";
import { canonicalHarnessId, isTrustedChatHarness } from "@/lib/harness-adapters";
import { cleanModelId } from "@/lib/chat-model-state";
import { isModelAllowedByRuntime } from "@/lib/runtime-models";
import { buildInitialTaskChatPrompt } from "@/lib/task-chat-context";
import { readJsonBody, rejectNonLocalRequest } from "@/lib/server/api-security";
import {
  authorizeChatProjectLaunch,
  ChatProjectLaunchError,
  chatProjectLaunchRefusalBody,
  projectRootPinIn,
} from "@/lib/server/chat-project-launch";
import { assertCurrentPinnedLaunchRoot } from "@/lib/server/project-root-pin";
import { validateCaveProjectRoot } from "@/lib/server/project-paths";
import { isAllowedHarness, MAX_SESSION_JSON_BYTES, normalizeProjectRoot } from "@/lib/server/session-security";
import { issueContentionKey, shouldIsolateInWorktree, type IssueWorktreeKind } from "@/lib/issue-worktree";
import { provisionIssueWorktree, resolveRepoRoot } from "@/lib/server/issue-worktree-provision";
import { assertProjectAccess, ProjectAccessDeniedError } from "@/lib/project-permissions";
import { ensureAdapterManifestScaffold } from "@/lib/server/adapter-manifest-scaffold";
import { isLocalCodexHarness } from "@/lib/local-codex";
import { isSshRuntime } from "@/lib/familiar-runtime";
import { claimFirstPromptHandoff, reservedFirstPromptPending, validReuseModelOverride } from "@/lib/server/task-chat-reuse";
import { withTaskStartLock } from "@/lib/server/task-start-lock";

// Match the daemon's "harness X is not a supported harness" rejection
// from `/api/v1/sessions`. The daemon emits this when the requested
// harness isn't registered for daemon-managed sessions. Trusted Chat runtimes
// can fall back to Cave's native Chat launch; anything else gets a friendly
// 409 instead of a misleading "daemon http 400".
const UNSUPPORTED_HARNESS_RE = /not a supported harness/i;

export const dynamic = "force-dynamic";

// #6562: one start per task at a time, in this server process here and
// across processes through withTaskStartLock below. Two quick
// presses (or two surfaces) used to both see no session, both reserve or
// create one, and the second write orphaned the first. Each start now runs
// after the previous one for the same task settles, so the later one sees
// the session the earlier one recorded and reuses it.
const taskStarts = new Map<string, Promise<unknown>>();

function serializeTaskStart<T>(cardId: string, start: () => Promise<T>): Promise<T> {
  const previous = taskStarts.get(cardId) ?? Promise.resolve();
  const run = previous.then(start, start);
  const settled = run.then(() => undefined, () => undefined);
  taskStarts.set(cardId, settled);
  void settled.then(() => {
    if (taskStarts.get(cardId) === settled) taskStarts.delete(cardId);
  });
  return run;
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const forbidden = rejectNonLocalRequest(req);
  if (forbidden) return forbidden;

  const { id } = await params;
  const parsed = await readJsonBody<{ familiarId?: string | null; projectRoot?: string | null }>(
    req,
    MAX_SESSION_JSON_BYTES,
  );
  if (!parsed.ok) return parsed.response;
  return serializeTaskStart(id, async () => {
    // And across processes: another Cave server sharing this board may be
    // starting the same task (#6562).
    const locked = await withTaskStartLock(id, () => startTaskChat(id, parsed.body));
    if (locked.ok) return locked.value;
    console.warn(`[board-chat] task ${id} start refused: ${locked.error}`);
    return NextResponse.json(
      {
        ok: false,
        code: "task_start_busy",
        error: "This task is already starting in another Cave window. Try again in a moment.",
      },
      { status: 409 },
    );
  });
}

async function startTaskChat(
  id: string,
  body: { familiarId?: string | null; projectRoot?: string | null },
): Promise<Response> {
  const board = await loadBoard();
  const card = board.cards.find((candidate) => candidate.id === id);
  if (!card) {
    return NextResponse.json({ ok: false, error: "not found" }, { status: 404 });
  }

  const familiarId = card.familiarId ?? body.familiarId ?? null;
  if (!familiarId) {
    return NextResponse.json(
      { ok: false, error: "assign a familiar before starting a task chat" },
      { status: 409 },
    );
  }

  const config = await loadConfig();
  const binding = bindingFor(config, familiarId);
  // Familiar bindings can retain a package or binary alias from older setup
  // flows (for example `hermes-agent` or `opencode-ai`). Normalize before
  // both model-override validation and bridge routing so the task inspector,
  // Chat, and Board all select the same runtime behavior.
  binding.harness = canonicalHarnessId(binding.harness);
  if (binding.hasInvalidHermesProfileBinding) {
    return NextResponse.json(
      {
        ok: false,
        error: "This familiar's Hermes profile binding is invalid. Choose a saved Hermes profile again before starting a task chat.",
      },
      { status: 409 },
    );
  }

  // Resolve the project the task chat will run in. Security-critical: when the
  // card is assigned to a project we resolve the root SERVER-SIDE from
  // card.projectId (never trust a client-supplied body.projectRoot to point
  // elsewhere), reject a mismatched requested root, and authorize the familiar
  // for that project. Only when the card has no assigned project do we fall
  // back to the supplied/persisted root.
  //
  // NEVER silently fall back to the app's own working directory for an assigned
  // task: that roots the chat in the coven-cave checkout, records the wrong
  // project_root on the session, and the chat picker then shows the wrong
  // project for the task.
  let projectRoot: string | null = null;
  const projects = await loadProjects();

  // #6562: a refusal only a person can clear is recorded on the task once,
  // so the board says what it waits on: a folder never confirmed (#6215), or
  // one that now resolves somewhere else. Both are cleared by confirming the
  // folder, and a later successful launch check resolves the blocker too.
  // Best-effort: never masks the refusal. Returns the updated card so the
  // refusal can carry it to the Board without waiting for a reload.
  const recordFolderBlocker = async (
    error: ChatProjectLaunchError,
    knownProjectId: string | null = null,
  ): Promise<Card | null> => {
    if (error.code !== "project_root_unconfirmed" && error.code !== "project_root_moved") return null;
    // The refusal names its project; a card filed only by folder has none.
    const refusedProjectId = error.projectId ?? knownProjectId ?? card.projectId;
    if (!refusedProjectId) return null;
    const name = projects.find((project) => project.id === refusedProjectId)?.name ?? "";
    try {
      return await recordLaunchBlocker(card.id, {
        ref: projectFolderBlockerRef(refusedProjectId),
        kind: "human",
        label: projectFolderBlockerLabel(name, error.code === "project_root_moved"),
      });
    } catch (recordError) {
      console.warn(`[board-chat] could not record the folder blocker on ${card.id}:`, recordError instanceof Error ? recordError.message : recordError);
      return null;
    }
  };
  const refusal = (error: ChatProjectLaunchError, recorded: Card | null) =>
    NextResponse.json(
      { ...chatProjectLaunchRefusalBody(error), ...(recorded ? { card: recorded } : {}) },
      { status: error.status },
    );

  // #6562: a started daemon session dispatches a ready, queued, triaged task,
  // so the board shows it under Running. The check runs inside the board
  // lock. A native Chat reservation has not sent the prompt yet; the Board
  // dispatches it once the first send lands (lifecycle `onlyIfReady`).
  const markTaskStarted = async (started: Card, sessionId: string): Promise<Card> => {
    try {
      return (await transitionCard(started.id, {
        to: "dispatched",
        reason: `Task chat started (session ${sessionId})`,
        onlyIf: readyToDispatch,
      })) ?? started;
    } catch (error) {
      // The chat started; a lifecycle refusal must not undo that.
      console.warn(`[board-chat] could not dispatch ${started.id}:`, error instanceof Error ? error.message : error);
      return started;
    }
  };

  if (card.projectId) {
    const assignedProject = projectById(card.projectId, projects);
    if (!assignedProject) {
      return NextResponse.json({ ok: false, error: "assigned project not found" }, { status: 409 });
    }

    const assignedProjectRoot = normalizeProjectRoot(assignedProject.root);
    if (!assignedProjectRoot) {
      return NextResponse.json({ ok: false, error: "assigned project root is invalid" }, { status: 409 });
    }

    if (body.projectRoot !== undefined && body.projectRoot !== null) {
      const requestedProjectRoot = normalizeProjectRoot(body.projectRoot);
      if (!requestedProjectRoot || requestedProjectRoot !== assignedProjectRoot) {
        return NextResponse.json(
          { ok: false, error: "project root does not match assigned task project" },
          { status: 403 },
        );
      }
    }

    // Reopening an isolated task must prove that its persisted worktree still
    // exists. A new task starts from the registered project root instead.
    const persistedSessionRoot =
      card.sessionId && card.cwd ? normalizeProjectRoot(card.cwd) : null;
    if (card.sessionId && card.cwd && !persistedSessionRoot) {
      return NextResponse.json({ ok: false, error: "task chat root is invalid" }, { status: 409 });
    }
    projectRoot = persistedSessionRoot ?? assignedProjectRoot;
  } else {
    const rawProjectRoot = body.projectRoot ?? card.cwd;
    if (!rawProjectRoot) {
      return NextResponse.json(
        { ok: false, error: "assign a project to this task before starting chat" },
        { status: 409 },
      );
    }
    projectRoot = normalizeProjectRoot(rawProjectRoot);
  }

  if (!projectRoot) {
    return NextResponse.json({ ok: false, error: "invalid project root" }, { status: 400 });
  }

  let authorizedProjectId: string | null = card.projectId ?? null;
  try {
    const authorized = await authorizeChatProjectLaunch(
      {
        validateProjectRoot: validateCaveProjectRoot,
        resolveProjectId: (requestedRoot, resolvedRoot) => {
          const resolvedProjectId = chatProjectAccessId({
            projects,
            requestedProjectRoot: requestedRoot,
            resolvedCwd: resolvedRoot,
          });
          return card.projectId && resolvedProjectId !== card.projectId
            ? null
            : resolvedProjectId;
        },
        isProjectRegistered: (projectId) =>
          projects.some((project) => project.id === projectId),
        hasProjectAccess: async (requestedFamiliarId, projectId, surface) => {
          try {
            await assertProjectAccess({ familiarId: requestedFamiliarId }, projectId, surface);
            return true;
          } catch (error) {
            if (error instanceof ProjectAccessDeniedError) return false;
            throw error;
          }
        },
        projectRootPin: projectRootPinIn(projects),
      },
      {
        familiarId,
        projectRoot,
        surface: "session-launch",
      },
    );
    projectRoot = authorized.root;
    authorizedProjectId = authorized.projectId;
  } catch (error) {
    if (error instanceof ChatProjectLaunchError) {
      return refusal(error, await recordFolderBlocker(error));
    }
    throw error;
  }

  // #6562: the folder passed the pin check, so any task waiting on it to be
  // confirmed waits no longer, however it was confirmed (the confirm button,
  // a Touch ID root change, or settings). Idempotent and best-effort.
  if (authorizedProjectId) {
    const folderRef = projectFolderBlockerRef(authorizedProjectId);
    if (card.dependencies?.some((dependency) => dependency?.ref === folderRef && dependency.state === "unresolved")) {
      const name = projects.find((project) => project.id === authorizedProjectId)?.name ?? "";
      try {
        await resolveLaunchBlockers(folderRef, projectFolderConfirmedEvidence(name, new Date().toISOString()));
      } catch (error) {
        console.warn(`[board-chat] could not resolve ${folderRef}:`, error instanceof Error ? error.message : error);
      }
    }
  }

  const recheckProjectRoot = async (expectedRoot = projectRoot): Promise<Response | null> => {
    if (!authorizedProjectId) return null;
    try {
      const projectName = projects.find((project) => project.id === authorizedProjectId)?.name ?? card.title;
      await assertCurrentPinnedLaunchRoot(authorizedProjectId, expectedRoot, projectName);
      return null;
    } catch (error) {
      if (error instanceof ChatProjectLaunchError) {
        return refusal(error, await recordFolderBlocker(error, authorizedProjectId));
      }
      throw error;
    }
  };

  // A persisted card/session link can outlive deletion, permission changes, or
  // reassignment. Reuse it only after the same launch gate as a new session.
  // #6562: a native Chat reservation whose first prompt never landed (the
  // work view closed before the send, or the send failed) would reopen
  // empty. Hand the prompt back so the work view sends it, exactly as a
  // fresh reservation does. Never for a session that has a message, a run
  // in flight, or a daemon record.
  const pendingFirstPromptFields = async (reserved: Card) => {
    if (!(await reservedFirstPromptPending(reserved))) return {};
    const reuseModelOverride = validReuseModelOverride(card, binding.harness);
    return {
      projectRoot,
      initialPrompt: buildInitialTaskChatPrompt(card),
      ...(reuseModelOverride ? { initialModelOverride: reuseModelOverride } : {}),
      bridge: "native-chat",
    };
  };

  if (card.sessionId) {
    const rootChanged = await recheckProjectRoot();
    if (rootChanged) return rootChanged;
    await recordSessionFamiliar(card.sessionId, familiarId);
    return NextResponse.json({
      ok: true,
      reused: true,
      card,
      sessionId: card.sessionId,
      familiarId,
      ...(await pendingFirstPromptFields(card)),
    });
  }

  if (!isAllowedHarness(binding.harness)) {
    return NextResponse.json({ ok: false, error: "unsupported harness" }, { status: 400 });
  }

  // Repair the known Windows-only Hermes manifest before asking the daemon to
  // create its PTY. Without this the daemon attempts the POSIX-only
  // `hermes-coven` shim and the task can never start.
  await ensureAdapterManifestScaffold(binding.harness);

  // A familiar can be reconfigured from one runtime to another without the
  // card being reassigned. Model ids are runtime-specific, so only forward an
  // override that was chosen for this exact canonical harness. Legacy or stale
  // overrides are cleared before launch and the familiar's current default is
  // used instead.
  const cardModelHarness = card.modelOverrideHarness
    ? canonicalHarnessId(card.modelOverrideHarness)
    : null;
  const taskModelOverride =
    card.modelOverride && cardModelHarness === binding.harness
      ? cleanModelId(card.modelOverride)
      : null;
  if (card.modelOverride && cardModelHarness === binding.harness && !taskModelOverride) {
    return NextResponse.json(
      {
        ok: false,
        code: "invalid_model_override",
        error: "The task model id is not safe for launch.",
      },
      { status: 400 },
    );
  }
  if (taskModelOverride && !isModelAllowedByRuntime(binding.harness, taskModelOverride)) {
    return NextResponse.json(
      {
        ok: false,
        code: "unsupported_model_override",
        error: "The task model id is not allowed by this runtime.",
      },
      { status: 400 },
    );
  }
  const configuredModel = binding.model ? cleanModelId(binding.model) : null;
  if (binding.model && !configuredModel) {
    return NextResponse.json(
      {
        ok: false,
        code: "invalid_configured_model",
        error: "The familiar's configured model id is not safe for launch.",
      },
      { status: 400 },
    );
  }
  if (configuredModel && !isModelAllowedByRuntime(binding.harness, configuredModel)) {
    return NextResponse.json(
      {
        ok: false,
        code: "unsupported_configured_model",
        error: "The familiar's configured model is not allowed by this runtime.",
      },
      { status: 400 },
    );
  }
  if (card.modelOverride && !taskModelOverride) {
    await updateCard(card.id, { modelOverride: null, modelOverrideHarness: null });
  }

  // ── Intelligent worktree isolation ────────────────────────────────────────
  // If another card already has a live session for a *different* issue in the
  // same GitHub repo, this issue gets its own dedicated git worktree so the
  // concurrent agents can't trample each other in the shared checkout. The
  // first/only issue in flight stays in the main checkout. This is strictly
  // best-effort: any resolution or git failure falls back to the shared root,
  // so isolation never blocks starting a session.
  let sessionRoot = projectRoot;
  let worktree: { path: string; branch: string } | null = null;
  const ghLink = card.github.find(
    (g) => g.number && (g.kind === "issue" || g.kind === "pr" || g.kind === "review_request"),
  );
  if (ghLink) {
    const activeKeys = board.cards
      .filter((c) => c.id !== card.id && c.sessionId)
      .flatMap((c) => c.github)
      .filter((g) => g.repo === ghLink.repo && g.number)
      .map((g) => issueContentionKey(g.repo, g.number));
    if (shouldIsolateInWorktree(activeKeys, issueContentionKey(ghLink.repo, ghLink.number))) {
      const rootChanged = await recheckProjectRoot();
      if (rootChanged) return rootChanged;
      try {
        const root = await resolveRepoRoot(projectRoot);
        if (root.ok) {
          const beforeProvision = await recheckProjectRoot();
          if (beforeProvision) return beforeProvision;
          const prov = await provisionIssueWorktree(root.repoRoot, {
            kind: ghLink.kind as IssueWorktreeKind,
            number: ghLink.number,
            title: ghLink.title ?? card.title,
          });
          if (prov.ok) {
            sessionRoot = prov.worktree;
            worktree = { path: prov.worktree, branch: prov.branch };
          }
        }
      } catch {
        /* fall back to the shared checkout */
      }
    }
  }

  // A native Chat launch works for bridge-backed and direct runtimes without
  // assuming how their executable was installed (npm shim, native binary,
  // package manager, or a registry adapter). The Board still owns worktree
  // isolation and the task link; Chat owns each runtime's launch contract.
  const reserveNativeChatTask = async () => {
    const rootChanged = await recheckProjectRoot(sessionRoot);
    if (rootChanged) return rootChanged;
    const sessionId = crypto.randomUUID();
    const updated = await updateCard(card.id, {
      sessionId,
      nativeSessionId: sessionId,
      familiarId,
      ...(worktree
        ? { cwd: sessionRoot }
        : (card.projectId || body.projectRoot ? { cwd: projectRoot } : {})),
    });
    if (!updated) {
      return NextResponse.json({ ok: false, error: "card disappeared" }, { status: 404 });
    }
    await Promise.all([
      recordSessionFamiliar(sessionId, familiarId),
      setSessionTitle(sessionId, `Task: ${card.title.trim()}`),
    ]);
    // This start hands out the first prompt; a reopen right after it must not.
    claimFirstPromptHandoff(sessionId);
    return NextResponse.json({
      ok: true,
      reused: false,
      card: updated,
      sessionId,
      familiarId,
      projectRoot: sessionRoot,
      worktree,
      initialPrompt: buildInitialTaskChatPrompt(card),
      // Native Chat owns the first launch for local OpenClaw and Copilot.
      // Carry only the card's validated explicit choice; ChatView sends it as
      // a session override, which persists the conversation intent on send.
      ...(taskModelOverride ? { initialModelOverride: taskModelOverride } : {}),
      bridge: "native-chat",
    });
  };

  // OpenClaw has no daemon adapter, so it must never be sent to the daemon.
  // Its native bridge is local-only, though: reserving a card first for an
  // SSH-bound familiar would leave the card linked to a conversation that
  // chat/send must reject. Leave the card unmodified and surface the same
  // actionable limitation as the Chat surface instead.
  if (binding.harness === "openclaw") {
    if (isSshRuntime(binding.runtime)) {
      return NextResponse.json(
        {
          ok: false,
          error: "OpenClaw SSH runtime is not supported yet. Use a local OpenClaw familiar or connect the remote agent through a future OpenClaw node bridge.",
        },
        { status: 409 },
      );
    }
    return reserveNativeChatTask();
  }

  // The Antigravity CLI runs only through Chat's direct path (#6852): Coven
  // has no `agy` runtime until the registry entry lands (#6860), so a daemon
  // session would only fail. AGY is host-only, so an SSH familiar is refused
  // before the card is touched (#6856).
  if (binding.harness === "agy") {
    if (isSshRuntime(binding.runtime)) {
      return NextResponse.json(
        { ok: false, error: "The Antigravity CLI runs on this Cave host. Select a local runtime for this familiar." },
        { status: 409 },
      );
    }
    return reserveNativeChatTask();
  }

  // The daemon session API has no Hermes `-p` field. Reserve the native chat
  // path instead so the first task turn reaches /api/chat/send, which applies
  // the stored per-command profile target; never fall back to the daemon's
  // sticky/default Hermes profile.
  if (binding.hermesProfile) {
    if (isSshRuntime(binding.runtime)) {
      return NextResponse.json(
        { ok: false, error: "Hermes profiles currently run on this Cave host. Select a local runtime for this familiar." },
        { status: 409 },
      );
    }
    return reserveNativeChatTask();
  }

  // Copilot's daemon session is the worst offender behind cave-aikv: the daemon
  // spawns `copilot --interactive=<prompt>` as an immortal PTY child whose
  // redraw output pumps millions of events into coven.sqlite3, and nothing in
  // Cave ever attaches to it (task chat drives a native coven run instead). Its
  // nonInteractive launch also mangles multi-word prompts. So — exactly as flows
  // do (flow-executor.ts, cave-yesg) — a local copilot task takes the native
  // Chat bridge, spawning the CLI directly with no orphaned daemon TUI. SSH/hub
  // copilot must stay on the daemon path (remote host / hub authority boundary).
  const sshBound = isSshRuntime(binding.runtime);
  const hubAuthority = config.multiHost?.mode === "hub";
  if (binding.harness === "copilot" && !sshBound && !hubAuthority) {
    return reserveNativeChatTask();
  }
  // Codex local mode (#6049) runs only through Chat, which checks the local
  // server and model and pins this computer's server address. The daemon
  // can do neither, so a local task always takes the native bridge.
  if (isLocalCodexHarness(binding.harness)) {
    return reserveNativeChatTask();
  }

  const rootChanged = await recheckProjectRoot(sessionRoot);
  if (rootChanged) return rootChanged;
  const res = await callDaemon<{ id: string; status: string }>({
    method: "POST",
    path: "/api/v1/sessions",
    body: {
      projectRoot: sessionRoot,
      harness: binding.harness,
      ...((taskModelOverride ?? configuredModel)
        ? { model: taskModelOverride ?? configuredModel }
        : {}),
      prompt: buildInitialTaskChatPrompt(card),
      // Non-interactive launch: the daemon streams the initial prompt's
      // assistant output instead of spawning a fullscreen, never-reaped harness
      // TUI (cave-aikv). Copilot only reaches here when SSH/hub-bound — where it
      // must stay on the daemon — and there its nonInteractive prompt-mangling
      // is the pre-existing limitation, so keep its historical interactive
      // launch rather than regress it.
      ...(binding.harness === "copilot" ? {} : { launchMode: "nonInteractive" }),
    },
    timeoutMs: 8000,
  });

  if (!res.ok || !res.data?.id) {
    const daemonMsg = extractDaemonError(res);
    // Unsupported-harness errors aren't outages. A trusted runtime can use
    // native Chat; an untrusted one remains a configuration error with a
    // helpful 409 instead of a generic daemon failure.
    if (daemonMsg && UNSUPPORTED_HARNESS_RE.test(daemonMsg)) {
      // The daemon's adapter set can lag Cave's chat-supported runtimes.
      // Fall back only after the daemon has explicitly declined a trusted
      // runtime, preserving daemon sessions where they are supported while
      // allowing direct/registry runtimes such as Hermes to start task work.
      if (isTrustedChatHarness(binding.harness)) return reserveNativeChatTask();
      return NextResponse.json(
        {
          ok: false,
          error: `This familiar uses the '${binding.harness}' harness, which the daemon doesn't start as a task session. Reassign the card to a familiar with a daemon-supported harness, or use the regular Chat surface (daemon detail: ${daemonMsg}).`,
        },
        { status: 409 },
      );
    }
    // #6562: the local daemon's socket refused or is missing, so the POST
    // provably never landed. A trusted runtime can start through native Chat
    // on this computer instead. Never for an SSH familiar or a server hub
    // (that would run the task on the wrong host), and never after a timeout,
    // which may have created the session.
    if (
      res.status === 0 &&
      res.error === "daemon offline" &&
      !sshBound &&
      !hubAuthority &&
      isTrustedChatHarness(binding.harness)
    ) {
      return reserveNativeChatTask();
    }
    return NextResponse.json(
      { ok: false, error: daemonMsg ?? res.error ?? `daemon http ${res.status}` },
      { status: 502 },
    );
  }

  const sessionId = res.data.id;
  // Persist a start-time CWD onto the card so the next chat (and the
  // board inspector) see it.
  const updated = await updateCard(card.id, {
    sessionId,
    familiarId,
    // When we isolated into a worktree, pin the card's CWD to it so reopening
    // the chat lands back in the same worktree. Otherwise keep the prior
    // behavior of recording the explicit project root when the caller supplied
    // one.
    ...(worktree
      ? { cwd: sessionRoot }
      : (card.projectId || body.projectRoot ? { cwd: projectRoot } : {})),
  });
  if (!updated) {
    return NextResponse.json({ ok: false, error: "card disappeared" }, { status: 404 });
  }
  await Promise.all([
    recordSessionFamiliar(sessionId, familiarId),
    setSessionTitle(sessionId, `Task: ${card.title.trim()}`),
  ]);
  const started = await markTaskStarted(updated, sessionId);

  return NextResponse.json({
    ok: true,
    reused: false,
    card: started,
    sessionId,
    familiarId,
    worktree,
  });
}
