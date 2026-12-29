"use client";

import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { useId, useMemo, useRef, useState } from "react";

import { FamiliarAvatar } from "@/components/familiar-avatar";
import { ProjectAvatar } from "@/components/project-avatar";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { OriginChip } from "@/components/ui/origin-chip";
import { Popover } from "@/components/ui/popover";
import { RelativeTime } from "@/components/ui/relative-time";
import { Tabs } from "@/components/ui/tabs";
import { Icon } from "@/lib/icon";
import type { Card } from "@/lib/cave-board-types";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import type { ConsoleAccessGroup } from "@/lib/permissions-console";
import type { AccessState } from "@/lib/projects/access-page";
import type { AccessCell } from "@/lib/projects/project-access-matrix";
import { copyText } from "@/lib/clipboard";
import { revealLocalPath, revealLocalPathLabel } from "@/lib/local-path-link";
import {
  ACTIVITY_BARS_MIN_DAYS,
  activeDays,
  chatBucketLabels,
  chatDayGroups,
  isRunningChatStatus,
  type TaskBucket,
} from "@/lib/projects/project-stats";
import { PROJECT_TABS, PROJECT_TAB_LABELS, type ProjectTab } from "@/lib/projects/projects-page-state";
import { sessionLifecycle } from "@/lib/session-lifecycle";
import type { SessionRow } from "@/lib/types";
import type { ConfirmProjectRootResult } from "@/lib/use-projects";

import {
  ActivityBars,
  MoreButton,
  ProjectStatusLabel,
  SectionHeader,
  TaskStatusChip,
  TaskStrip,
  TitleButton,
} from "./project-bits";
import { ProjectSourcesTab } from "./project-sources-tab";
import { ProjectAccessTab, ProjectSettingsTab, ProjectTasksTab, TaskAction, type TaskTransition } from "./project-tabs";
import { ProjectFirstChat, type ChatBlock, type ChatStarter } from "./project-first-chat";
import type { IndexRow } from "./projects-index-views";

export type ProjectDetailProps = {
  row: IndexRow;
  tab: ProjectTab;
  now: number;
  familiars: readonly ResolvedFamiliar[];
  /** One cell per familiar for this project, in roster order. */
  cells: readonly AccessCell[];
  groups: readonly ConsoleAccessGroup[];
  pendingKeys: ReadonlySet<string>;
  accessBusy: boolean;
  accessUnavailable: boolean;
  /** True until the first read of project access has come back. */
  accessLoading: boolean;
  writeBlocked: boolean;
  /** This project's chats a person can open, newest first. */
  chats: readonly SessionRow[];
  /** This project's Board cards. */
  tasks: readonly Card[];
  tasksUnavailable: boolean;
  activeFamiliarId: string | null;
  flashTaskId: string | null;
  onTab: (tab: ProjectTab) => void;
  onBack: () => void;
  onTogglePin: () => void;
  onCycleAccess: (cell: AccessCell) => void;
  onSetAllAccess: (target: AccessState) => void;
  onStartChat: (familiarId: string) => void;
  onOpenSession: (sessionId: string, familiarId?: string | null) => void;
  /** Archives a chat; resolves false when the desktop refused. */
  onArchiveSession: (session: SessionRow) => Promise<boolean>;
  onOpenTask: (cardId: string) => void;
  onOpenTasksPage: () => void;
  onOpenFamiliarAccess: () => void;
  onRetryTasks: () => void;
  onRetryAccess: () => void;
  onCreateTask: (title: string, familiarId: string | null) => Promise<string | null>;
  onTransitionTask: (card: Card, transition: TaskTransition) => Promise<boolean>;
  onRename: (name: string) => Promise<boolean>;
  onSaveRepoUrl: (repoUrl: string | null) => Promise<boolean>;
  onConfirmRoot: () => Promise<ConfirmProjectRootResult>;
  onRemove: () => Promise<boolean>;
};

const OPEN_ORDER = ["review", "failed", "running", "dispatched", "queued"] as const;

/** Open tasks in the order they want attention: review, failed, running, queued. */
export function openTasksInOrder(tasks: readonly Card[]): Card[] {
  const rank = (card: Card) => OPEN_ORDER.indexOf(card.lifecycle as (typeof OPEN_ORDER)[number]);
  return tasks
    .filter((card) => rank(card) !== -1)
    .sort((a, b) => rank(a) - rank(b) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

function levelWord(cell: AccessCell): string {
  const word = cell.state === "write" ? "Full" : "Read";
  return cell.inherited ? `${word} · group` : word;
}

export function ProjectDetail(props: ProjectDetailProps) {
  const { row, tab, cells, familiars, chats, tasks, now } = props;
  const { project, stats, status } = row;
  const idPrefix = useId().replace(/:/g, "");
  const [composerFocus, setComposerFocus] = useState(0);
  // A state picked on the Overview's strip narrows the Tasks tab until the
  // person clears it or leaves Tasks.
  const [taskFilter, setTaskFilter] = useState<TaskBucket | null>(null);
  // Archived here but not yet gone from the workspace poll.
  const [archivedIds, setArchivedIds] = useState<ReadonlySet<string>>(() => new Set());
  const shownChats = useMemo(() => chats.filter((chat) => !archivedIds.has(chat.id)), [chats, archivedIds]);

  const familiarById = useMemo(() => new Map(familiars.map((familiar) => [familiar.id, familiar])), [familiars]);
  const reach = useMemo(() => cells.filter((cell) => cell.state !== "none"), [cells]);
  const openTasks = useMemo(() => openTasksInOrder(tasks), [tasks]);

  // The familiar a new chat starts with: the active one when it can reach this
  // project, otherwise the first that can.
  const chatFamiliarId =
    reach.find((cell) => cell.familiarId === props.activeFamiliarId)?.familiarId ?? reach[0]?.familiarId ?? null;
  const chatBlocked = !project.rootRealpath
    ? "Confirm this project’s folder first."
    : props.accessUnavailable
      ? "Project access could not be loaded."
      : !chatFamiliarId
        ? "Grant a familiar access first."
        : null;
  const chatBlockedId = `${idPrefix}-chat-blocked`;
  // A confirmed project nobody can work in leads with that one step (issue 7164).
  const needsAccess = Boolean(project.rootRealpath) && !props.accessUnavailable && !props.accessLoading && !chatFamiliarId;
  const starters = useMemo<ChatStarter[]>(() => reach
    .map((cell) => ({ familiar: familiarById.get(cell.familiarId), canEdit: cell.state === "write" }))
    .filter((starter): starter is ChatStarter => Boolean(starter.familiar))
    .sort((a, b) => Number(b.familiar.id === chatFamiliarId) - Number(a.familiar.id === chatFamiliarId)),
  [reach, familiarById, chatFamiliarId]);

  const startChat = () => {
    if (chatFamiliarId && !chatBlocked) props.onStartChat(chatFamiliarId);
  };
  const goTab = (next: ProjectTab) => {
    if (next !== "tasks") setTaskFilter(null);
    props.onTab(next);
  };
  // The header's access step hides on the Access tab, so focus moves to that
  // tab rather than falling back to the page (issue 7164).
  const chooseAccess = () => {
    goTab("access");
    document.getElementById(`${idPrefix}-tab-access`)?.focus();
  };
  // The same three blocks as New chat's, each with its fix.
  const chatBlock: ChatBlock | null = !chatBlocked ? null : {
    reason: chatBlocked,
    ...(!project.rootRealpath
      ? { label: "Confirm folder", run: async () => confirmRootError(await props.onConfirmRoot()) }
      : props.accessUnavailable
        ? { label: "Retry", run: props.onRetryAccess }
        : { label: "Choose who can work here", run: () => goTab("access") }),
  };
  const newTask = () => {
    setTaskFilter(null);
    props.onTab("tasks");
    setComposerFocus((value) => value + 1);
  };
  const openTaskState = (bucket: TaskBucket) => {
    setTaskFilter(bucket);
    props.onTab("tasks");
  };
  const archiveChat = async (session: SessionRow) => {
    setArchivedIds((ids) => new Set(ids).add(session.id));
    const ok = await props.onArchiveSession(session);
    if (!ok) {
      setArchivedIds((ids) => {
        const next = new Set(ids);
        next.delete(session.id);
        return next;
      });
    }
  };

  // A zero count is noise; only counts that carry something show.
  const nonZero = (value: number | undefined) => (value ? value : undefined);
  const counts: Partial<Record<ProjectTab, number>> = {
    chats: nonZero(stats.chats),
    tasks: props.tasksUnavailable ? undefined : nonZero(stats.open),
    access: props.accessUnavailable ? undefined : nonZero(reach.length),
  };

  return (
    <div className="cave-projects__detail">
      <header className="cave-projects__detail-head">
        <nav className="cave-projects__crumbs" aria-label="Breadcrumb">
          <button type="button" className="cave-projects__crumb-back focus-ring" onClick={props.onBack}>
            <Icon name="ph:arrow-left" width={12} aria-hidden />
            Projects
          </button>
          <Icon name="ph:caret-right" width={10} aria-hidden className="cave-projects__crumb-sep" />
          <span className="cave-projects__crumb-current" aria-current="page">{project.name}</span>
        </nav>
        <div className="cave-projects__identity">
          <ProjectAvatar name={project.name} root={project.root} color={project.color} size="xl" />
          <div className="cave-projects__identity-text">
            <div className="cave-projects__identity-title">
              <h2 className="cave-projects__title">{project.name}</h2>
              {status.live ? <ProjectStatusLabel status={status} pill /> : null}
            </div>
            <div className="cave-projects__identity-meta">
              <ProjectDetailsButton row={row} onOpenSettings={() => goTab("settings")} />
            </div>
          </div>
          <div className="cave-projects__actions">
            <IconButton
              icon={row.pinned ? "ph:push-pin-fill" : "ph:push-pin"}
              aria-label={row.pinned ? `Unpin ${project.name}` : `Pin ${project.name}`}
              aria-pressed={row.pinned}
              title={row.pinned ? "Pinned. Unpin" : "Pin to the top"}
              className="cave-projects__head-pin"
              data-pinned={row.pinned || undefined}
              size="sm"
              onClick={props.onTogglePin}
            />
            {needsAccess ? null : (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  leadingIcon="ph:chats-circle"
                  disabled={Boolean(chatBlocked)}
                  title={chatBlocked ?? undefined}
                  aria-describedby={chatBlocked ? chatBlockedId : undefined}
                  onClick={startChat}
                >
                  New chat
                </Button>
                {chatBlocked ? <span id={chatBlockedId} className="sr-only">{chatBlocked}</span> : null}
              </>
            )}
            {/* The header's one primary action: the access step while nobody can
                work here, otherwise New task (issue 7164). */}
            {needsAccess && tab === "access" ? null : (
              <Button
                variant="primary"
                size="sm"
                leadingIcon={needsAccess ? "ph:users-three" : "ph:plus-bold"}
                onClick={needsAccess ? chooseAccess : newTask}
              >
                {needsAccess ? "Choose who can work here" : "New task"}
              </Button>
            )}
          </div>
        </div>
        <Tabs
          size="sm"
          bordered={false}
          ariaLabel={`${project.name} sections`}
          idPrefix={idPrefix}
          value={tab}
          onChange={goTab}
          indicator="slide"
          items={PROJECT_TABS.map((id) => ({ id, label: PROJECT_TAB_LABELS[id], count: counts[id] }))}
        />
      </header>
      <div
        className="cave-projects__detail-body"
        role="tabpanel"
        id={`${idPrefix}-panel-${tab}`}
        aria-labelledby={`${idPrefix}-tab-${tab}`}
        tabIndex={-1}
        key={tab}
      >
        {tab === "overview" ? (
          <ProjectOverview
            {...props}
            chats={shownChats}
            onTab={goTab}
            onOpenTaskState={openTaskState}
            onNewTask={newTask}
            onArchiveChat={archiveChat}
            familiarById={familiarById}
            reach={reach}
            openTasks={openTasks}
            starters={starters}
            // The Overview's own banner above already confirms the folder, and
            // the header already offers the access step (issue 7164).
            chatBlock={
              !project.rootRealpath
                ? { reason: "Confirm the folder above to start chatting." }
                : needsAccess
                  ? { reason: "Choose who can work here to start chatting." }
                  : chatBlock
            }
          />
        ) : tab === "chats" ? (
          <ProjectChats
            chats={shownChats}
            onArchiveChat={archiveChat}
            now={now}
            familiarById={familiarById}
            starters={starters}
            chatBlock={chatBlock}
            onStartChat={props.onStartChat}
            onOpenSession={props.onOpenSession}
          />
        ) : tab === "tasks" ? (
          <ProjectTasksTab
            tasks={tasks}
            stateFilter={taskFilter}
            onClearFilter={() => setTaskFilter(null)}
            openTasks={openTasks}
            completed={stats.tasks.completed}
            unavailable={props.tasksUnavailable}
            assignable={reach.map((cell) => familiarById.get(cell.familiarId)).filter((f): f is ResolvedFamiliar => Boolean(f))}
            familiarById={familiarById}
            flashTaskId={props.flashTaskId}
            focusNonce={composerFocus}
            onCreate={props.onCreateTask}
            onTransition={props.onTransitionTask}
            onOpenTask={props.onOpenTask}
            onOpenTasksPage={props.onOpenTasksPage}
            onRetry={props.onRetryTasks}
          />
        ) : tab === "sources" ? (
          <ProjectSourcesTab
            key={project.id}
            projectId={project.id}
            projectName={project.name}
            familiars={familiars}
            cells={cells}
            accessUnavailable={props.accessUnavailable}
            writeBlocked={props.writeBlocked}
            now={now}
            onOpenAccess={() => goTab("access")}
          />
        ) : tab === "access" ? (
          <ProjectAccessTab
            projectName={project.name}
            familiars={familiars}
            cells={cells}
            groups={props.groups}
            projectId={project.id}
            pendingKeys={props.pendingKeys}
            busy={props.accessBusy}
            unavailable={props.accessUnavailable}
            writeBlocked={props.writeBlocked}
            onCycle={props.onCycleAccess}
            onSetAll={props.onSetAllAccess}
            onOpenFamiliarAccess={props.onOpenFamiliarAccess}
            onRetry={props.onRetryAccess}
          />
        ) : (
          <ProjectSettingsTab
            key={project.id}
            project={project}
            onRename={props.onRename}
            onSaveRepoUrl={props.onSaveRepoUrl}
            onConfirmRoot={props.onConfirmRoot}
            onRemove={props.onRemove}
          />
        )}
      </div>
    </div>
  );
}

type FamiliarLookup = ReadonlyMap<string, ResolvedFamiliar>;

/** What to say when confirming the folder didn't work, or null when it did. */
function confirmRootError(result: ConfirmProjectRootResult): string | null {
  if (result.ok) return null;
  return result.error === "root does not exist"
    ? "Couldn’t confirm the folder: it no longer exists."
    : `Couldn’t confirm the folder: ${result.error}`;
}

function ConfirmFolderBanner({ onConfirmRoot }: { onConfirmRoot: () => Promise<ConfirmProjectRootResult> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirm = async () => {
    setBusy(true);
    setError(null);
    setError(confirmRootError(await onConfirmRoot()));
    setBusy(false);
  };
  return (
    <section className="cave-projects__banner" aria-label="Folder not confirmed">
      <Icon name="ph:warning-circle" width={16} aria-hidden className="cave-projects__banner-icon" />
      <div className="cave-projects__banner-text">
        <strong>Folder not confirmed</strong>
        <span>Chats can’t start in this project until you confirm its folder with Touch ID.</span>
        {error ? <span role="alert">{error}</span> : null}
      </div>
      <Button variant="secondary" size="sm" leadingIcon="ph:seal-check" loading={busy} onClick={() => void confirm()}>
        Confirm folder
      </Button>
    </section>
  );
}

/**
 * The folder and repository, out of the header until asked for: one quiet
 * trigger at rest, and a popover that copies the path, shows the folder and
 * opens the repository.
 */
function ProjectDetailsButton({ row, onOpenSettings }: { row: IndexRow; onOpenSettings: () => void }) {
  const { project } = row;
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const revealLabel = revealLocalPathLabel();
  const copy = async () => {
    setNote((await copyText(project.root)) ? "Path copied." : "Couldn’t copy the path.");
  };
  const reveal = async () => {
    const outcome = await revealLocalPath(project.root);
    setNote(outcome === "revealed" ? null : outcome === "copied" ? "This window can’t open folders, so the path was copied." : "Couldn’t open the folder.");
  };
  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        className="cave-projects__details-trigger focus-ring"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          setNote(null);
          setOpen((value) => !value);
        }}
      >
        <Icon name="ph:folder" width={12} aria-hidden />
        <span className="cave-projects__details-summary">{row.repoSlug ?? row.displayRoot}</span>
        <Icon name="ph:caret-down" width={10} aria-hidden />
        <span className="sr-only">, folder and repository details</span>
      </button>
      <Popover
        open={open}
        onOpenChange={setOpen}
        anchorRef={anchorRef}
        placement="bottom-start"
        minWidth={320}
        ariaLabel={`${project.name} details`}
        className="cave-projects__details"
      >
        <div className="cave-projects__details-body">
          <section className="cave-projects__details-group" aria-label="Folder">
            <SectionHeader as="h4" label="Folder" />
            <p className="cave-projects__details-path" title={project.root}>{project.root}</p>
            <div className="cave-projects__details-actions">
              <Button variant="secondary" size="xs" leadingIcon="ph:copy" onClick={() => void copy()}>
                Copy path
              </Button>
              <Button variant="ghost" size="xs" leadingIcon="ph:folder-open" onClick={() => void reveal()}>
                {revealLabel}
              </Button>
            </div>
          </section>
          <section className="cave-projects__details-group" aria-label="Repository">
            <SectionHeader as="h4" label="Repository" />
            {row.repoSlug && project.repoUrl ? (
              <a className="cave-projects__details-repo focus-ring" href={project.repoUrl} target="_blank" rel="noreferrer">
                <Icon name="ph:github-logo" width={14} aria-hidden />
                {row.repoSlug}
                <span className="cave-projects__muted">Open on GitHub</span>
              </a>
            ) : (
              <p className="cave-projects__muted">
                No repository linked.{" "}
                <CovenButton variant="link" density="compact"
                  type="button"
                  className="cave-projects__inline-action focus-ring"
                  onClick={() => {
                    setOpen(false);
                    onOpenSettings();
                  }}
                >
                  Add one in Settings
                </CovenButton>
              </p>
            )}
          </section>
          <p className="cave-projects__details-note" role="status">{note ?? ""}</p>
        </div>
      </Popover>
    </>
  );
}

function ProjectOverview({
  row,
  now,
  chats,
  tasksUnavailable,
  familiarById,
  reach,
  openTasks,
  starters,
  chatBlock,
  onTab,
  onOpenSession,
  onOpenTask,
  onTransitionTask,
  onConfirmRoot,
  onRetryTasks,
  onStartChat,
  onOpenTaskState,
  onNewTask,
  onArchiveChat,
}: ProjectDetailProps & {
  familiarById: FamiliarLookup;
  reach: readonly AccessCell[];
  openTasks: readonly Card[];
  starters: readonly ChatStarter[];
  chatBlock: ChatBlock | null;
  onOpenTaskState: (bucket: TaskBucket) => void;
  onNewTask: () => void;
  onArchiveChat: (session: SessionRow) => Promise<void>;
}) {
  const { project, stats } = row;
  const waiting = openTasks.filter((card) => card.lifecycle === "review" || card.lifecycle === "failed");
  const recent = chats.slice(0, 5);
  const labels = useMemo(() => chatBucketLabels(now), [now]);
  const showBars = activeDays(stats.chatBuckets) >= ACTIVITY_BARS_MIN_DAYS;

  return (
    <div className="cave-projects__overview">
      <div className="cave-projects__overview-main">
        {!project.rootRealpath ? <ConfirmFolderBanner onConfirmRoot={onConfirmRoot} /> : null}
        {waiting.length > 0 ? (
          <section className="cave-projects__banner cave-projects__banner--stack" aria-label="Tasks waiting on you">
            <h3 className="cave-projects__banner-title">
              <Icon name="ph:hand" width={16} aria-hidden className="cave-projects__banner-icon" />
              {waiting.length === 1 ? "1 task is waiting on you" : `${waiting.length} tasks are waiting on you`}
            </h3>
            <ul className="cave-projects__waiting">
              {waiting.map((card) => (
                <li key={card.id} className="cave-projects__waiting-row">
                  <TitleButton onClick={() => onOpenTask(card.id)}>{card.title}</TitleButton>
                  <span className="cave-projects__secondary">
                    {(card.familiarId && familiarById.get(card.familiarId)?.display_name) || "Unassigned"}
                  </span>
                  <TaskStatusChip lifecycle={card.lifecycle} />
                  <TaskAction card={card} onTransition={onTransitionTask} />
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {tasksUnavailable ? (
          <section className="cave-projects__notice" role="alert">
            <span>Couldn’t load this project’s tasks.</span>
            <Button variant="secondary" size="xs" onClick={onRetryTasks}>Retry</Button>
          </section>
        ) : (
          <TaskStrip tasks={stats.tasks} onOpenState={onOpenTaskState} onStart={onNewTask} />
        )}

        <section aria-labelledby="cave-projects-recent-chats">
          <SectionHeader
            id="cave-projects-recent-chats"
            label="Recent chats"
            count={chats.length > 0 ? chats.length : undefined}
            action={chats.length > recent.length ? <MoreButton onClick={() => onTab("chats")}>All chats</MoreButton> : null}
          />
          {recent.length === 0 ? (
            <ProjectFirstChat compact starters={starters} blocked={chatBlock} onStart={onStartChat} />
          ) : (
            <ul className="cave-projects__chat-list">
              {recent.map((chat) => (
                <ChatRow
                  key={chat.id}
                  chat={chat}
                  now={now}
                  familiarById={familiarById}
                  onOpenSession={onOpenSession}
                  onArchive={onArchiveChat}
                  compact
                />
              ))}
            </ul>
          )}
        </section>
      </div>

      <aside className="cave-projects__overview-aside">
        {/* Shown once someone can work here; until then the header offers that step (issue 7164). */}
        {reach.length > 0 ? (
          <section className="cave-projects__panel" aria-labelledby="cave-projects-familiars-here">
            <SectionHeader
              id="cave-projects-familiars-here"
              label="Familiars here"
              count={reach.length}
              action={<MoreButton onClick={() => onTab("access")}>Manage</MoreButton>}
            />
            <ul className="cave-projects__here">
              {reach.map((cell) => {
                const familiar = familiarById.get(cell.familiarId);
                if (!familiar) return null;
                const live = chats.find((chat) => chat.familiarId === familiar.id && isRunningChatStatus(chat.status));
                return (
                  <li key={familiar.id} className="cave-projects__here-row">
                    <span className="cave-projects__here-avatar">
                      <FamiliarAvatar familiar={familiar} size="lg" />
                      {live ? <span className="cave-projects__presence" role="img" aria-label="Working now" /> : null}
                    </span>
                    <span className="cave-projects__here-text">
                      <span className="cave-projects__here-name">{familiar.display_name}</span>
                      <span className="cave-projects__here-doing">{live ? live.title || "Untitled chat" : familiar.role}</span>
                    </span>
                    <span className="cave-projects__secondary">{levelWord(cell)}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
        <section className="cave-projects__panel" aria-labelledby="cave-projects-activity">
          <SectionHeader id="cave-projects-activity" label="Activity" />
          {showBars ? <ActivityBars buckets={stats.chatBuckets} labels={labels} /> : null}
          <p className="cave-projects__activity-line">
            {stats.recentChats === 0
              ? "No chats in 14 days"
              : `${stats.recentChats} chat${stats.recentChats === 1 ? "" : "s"} in 14 days`}
            {stats.lastActiveAt ? (
              <>
                , last active <RelativeTime iso={stats.lastActiveAt} now={now} />
              </>
            ) : null}
          </p>
        </section>
      </aside>
    </div>
  );
}

/** What a chat row says about its state: live work, a question waiting on
 *  you, or a failure. A settled or idle chat says nothing. */
function chatState(chat: SessionRow): { label: string; tone: "accent" | "warning" | "danger" } | null {
  const lifecycle = sessionLifecycle({ status: chat.status, attention: chat.attention });
  if (lifecycle === "running") return { label: "Running", tone: "accent" };
  if (lifecycle === "awaiting" || lifecycle === "blocked") return { label: "Needs you", tone: "warning" };
  if (lifecycle === "failed") return { label: "Failed", tone: "danger" };
  return null;
}

function ChatRow({
  chat,
  now,
  familiarById,
  onOpenSession,
  onArchive,
  compact = false,
}: {
  chat: SessionRow;
  now: number;
  familiarById: FamiliarLookup;
  onOpenSession: (sessionId: string, familiarId?: string | null) => void;
  onArchive: (session: SessionRow) => Promise<void>;
  compact?: boolean;
}) {
  const state = chatState(chat);
  const familiar = chat.familiarId ? familiarById.get(chat.familiarId) : undefined;
  const branch = chat.workBranch ?? chat.git?.branch ?? null;
  const title = chat.title || "Untitled chat";
  const open = () => onOpenSession(chat.id, chat.familiarId);
  return (
    <li className="cave-projects__chat-row reveal-scope">
      {familiar ? (
        <span className="cave-projects__chat-face" role="img" aria-label={familiar.display_name} title={familiar.display_name}>
          <FamiliarAvatar familiar={familiar} size="sm" />
        </span>
      ) : (
        <span className="cave-projects__chat-face cave-projects__chat-face--none" aria-hidden />
      )}
      {compact || !chat.origin ? null : <OriginChip origin={chat.origin} iconOnly />}
      {/* Title and meta share a column, so a narrow row puts the meta under
          the title instead of squeezing the title to a word. */}
      <span className="cave-projects__chat-main">
        <TitleButton onClick={open}>{title}</TitleButton>
        <span className="cave-projects__chat-meta">
          {compact || !branch ? null : (
            <span className="cave-projects__chat-git">
              {branch}
              {chat.diff ? (
                <span className="cave-projects__chat-diff">
                  {" "}
                  <span data-sign="add">+{chat.diff.additions}</span> <span data-sign="del">−{chat.diff.deletions}</span>
                </span>
              ) : null}
            </span>
          )}
          {state ? (
            <span className="cave-projects__status cave-projects__status--chip" data-tone={state.tone}>
              {state.tone === "accent" ? <span className="cave-projects__status-dot" aria-hidden /> : null}
              {state.label}
            </span>
          ) : null}
          <span className="cave-projects__chat-when">
            {state?.tone === "accent" ? "Now" : <RelativeTime iso={chat.updated_at} now={now} />}
          </span>
        </span>
      </span>
      <span className="cave-projects__chat-actions reveal-on-hover">
        <IconButton icon="ph:arrow-up-right" size="sm" aria-label={`Open “${title}”`} title="Open" onClick={open} />
        <IconButton
          icon="ph:archive"
          size="sm"
          aria-label={`Archive “${title}”`}
          title="Archive"
          onClick={() => void onArchive(chat)}
        />
      </span>
    </li>
  );
}

function ProjectChats({
  chats,
  now,
  familiarById,
  starters,
  chatBlock,
  onStartChat,
  onOpenSession,
  onArchiveChat,
}: {
  chats: readonly SessionRow[];
  now: number;
  familiarById: FamiliarLookup;
  starters: readonly ChatStarter[];
  chatBlock: ChatBlock | null;
  onStartChat: (familiarId: string) => void;
  onOpenSession: (sessionId: string, familiarId?: string | null) => void;
  onArchiveChat: (session: SessionRow) => Promise<void>;
}) {
  const groups = useMemo(() => chatDayGroups(chats, now), [chats, now]);

  if (chats.length === 0) {
    return (
      <ProjectFirstChat starters={starters} blocked={chatBlock} onStart={onStartChat} />
    );
  }
  const rows = (list: readonly SessionRow[]) => (
    <ul className="cave-projects__chat-list">
      {list.map((chat) => (
        <ChatRow key={chat.id} chat={chat} now={now} familiarById={familiarById} onOpenSession={onOpenSession} onArchive={onArchiveChat} />
      ))}
    </ul>
  );
  return (
    <div className="cave-projects__narrow">
      {groups.map((group) =>
        group.label ? (
          <section key={group.label} className="cave-projects__chat-group" aria-label={`${group.label}’s chats`}>
            <SectionHeader label={group.label} count={group.chats.length} />
            {rows(group.chats)}
          </section>
        ) : (
          <section key="all" className="cave-projects__chat-group" aria-label="Chats">
            {rows(group.chats)}
          </section>
        ),
      )}
    </div>
  );
}
