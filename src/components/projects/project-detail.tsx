"use client";

import { useId, useMemo, useState } from "react";

import { FamiliarAvatar } from "@/components/familiar-avatar";
import { ProjectAvatar } from "@/components/project-avatar";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { IconButton } from "@/components/ui/icon-button";
import { LifecycleBadge } from "@/components/ui/lifecycle-badge";
import { OriginChip } from "@/components/ui/origin-chip";
import { RelativeTime } from "@/components/ui/relative-time";
import { Sparkline } from "@/components/ui/sparkline";
import { Tabs } from "@/components/ui/tabs";
import { Icon } from "@/lib/icon";
import type { Card } from "@/lib/cave-board-types";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import type { ConsoleAccessGroup } from "@/lib/permissions-console";
import type { AccessState } from "@/lib/projects/access-page";
import type { AccessCell } from "@/lib/projects/project-access-matrix";
import {
  TASK_BUCKETS,
  chatActivitySummary,
  chatBucketLabels,
  daysAgo,
  isRunningChatStatus,
} from "@/lib/projects/project-stats";
import { PROJECT_TABS, PROJECT_TAB_LABELS, type ProjectTab } from "@/lib/projects/projects-page-state";
import { sessionLifecycle, sessionLifecycleLabel } from "@/lib/session-lifecycle";
import type { SessionRow } from "@/lib/types";
import type { ConfirmProjectRootResult } from "@/lib/use-projects";

import { Eyebrow, MoreButton, ProjectStatusLabel, TitleButton } from "./project-bits";
import { ProjectAccessTab, ProjectSettingsTab, ProjectTasksTab, TaskAction, type TaskTransition } from "./project-tabs";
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

  const startChat = () => {
    if (chatFamiliarId && !chatBlocked) props.onStartChat(chatFamiliarId);
  };
  const newTask = () => {
    props.onTab("tasks");
    setComposerFocus((value) => value + 1);
  };

  const counts: Partial<Record<ProjectTab, number>> = {
    chats: stats.chats,
    tasks: props.tasksUnavailable ? undefined : stats.open,
    access: props.accessUnavailable ? undefined : reach.length,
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
              <span className="cave-projects__root" title={project.root}>{row.displayRoot}</span>
              {row.repoSlug && project.repoUrl ? (
                <a className="cave-projects__repo focus-ring" href={project.repoUrl} target="_blank" rel="noreferrer">
                  <Icon name="ph:github-logo" width={12} aria-hidden />
                  {row.repoSlug}
                </a>
              ) : null}
            </div>
          </div>
          <div className="cave-projects__actions">
            <IconButton
              icon={row.pinned ? "ph:push-pin-fill" : "ph:push-pin"}
              aria-label={row.pinned ? `Unpin ${project.name}` : `Pin ${project.name}`}
              title={row.pinned ? "Unpin" : "Pin to the top"}
              active={row.pinned}
              onClick={props.onTogglePin}
            />
            <Button
              variant="secondary"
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
            <Button variant="primary" size="sm" leadingIcon="ph:plus-bold" onClick={newTask}>
              New task
            </Button>
          </div>
        </div>
        <Tabs
          size="sm"
          bordered={false}
          ariaLabel={`${project.name} sections`}
          idPrefix={idPrefix}
          value={tab}
          onChange={props.onTab}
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
            familiarById={familiarById}
            reach={reach}
            openTasks={openTasks}
            chatBlocked={chatBlocked}
            onStartProjectChat={startChat}
          />
        ) : tab === "chats" ? (
          <ProjectChats
            chats={chats}
            now={now}
            familiarById={familiarById}
            chatBlocked={chatBlocked}
            onStartProjectChat={startChat}
            onOpenSession={props.onOpenSession}
          />
        ) : tab === "tasks" ? (
          <ProjectTasksTab
            tasks={tasks}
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

function ConfirmFolderBanner({ onConfirmRoot }: { onConfirmRoot: () => Promise<ConfirmProjectRootResult> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirm = async () => {
    setBusy(true);
    setError(null);
    const result = await onConfirmRoot();
    setBusy(false);
    if (!result.ok) {
      setError(
        result.error === "root does not exist"
          ? "Couldn’t confirm the folder: it no longer exists."
          : `Couldn’t confirm the folder: ${result.error}`,
      );
    }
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

function ProjectOverview({
  row,
  now,
  chats,
  tasksUnavailable,
  familiarById,
  reach,
  openTasks,
  chatBlocked,
  onTab,
  onOpenSession,
  onOpenTask,
  onTransitionTask,
  onConfirmRoot,
  onRetryTasks,
  onStartProjectChat,
}: ProjectDetailProps & {
  familiarById: FamiliarLookup;
  reach: readonly AccessCell[];
  openTasks: readonly Card[];
  chatBlocked: string | null;
  onStartProjectChat: () => void;
}) {
  const { project, stats } = row;
  const waiting = openTasks.filter((card) => card.lifecycle === "review" || card.lifecycle === "failed");
  const recent = chats.slice(0, 5);
  const labels = useMemo(() => chatBucketLabels(now), [now]);
  const points = stats.chatBuckets.map((value, index) => ({ label: labels[index] ?? "", value }));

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
                  <LifecycleBadge lifecycle={card.lifecycle} needsHuman={card.lifecycle === "review"} />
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
          <section aria-label="Tasks by state">
            <dl className="cave-projects__lifecycle">
              {TASK_BUCKETS.map((bucket) => (
                <div key={bucket} className="cave-projects__lifecycle-cell">
                  <dt><LifecycleBadge lifecycle={bucket} /></dt>
                  <dd className="cave-projects__lifecycle-count">{stats.tasks[bucket]}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        <section aria-labelledby="cave-projects-recent-chats">
          <div className="cave-projects__section-row">
            <Eyebrow><span id="cave-projects-recent-chats">Recent chats</span></Eyebrow>
            {chats.length > recent.length ? (
              <MoreButton onClick={() => onTab("chats")}>All {chats.length}</MoreButton>
            ) : null}
          </div>
          {recent.length === 0 ? (
            <EmptyState
              compact
              icon="ph:chats-circle"
              headline="No chats in this project"
              subtitle={chatBlocked ?? "Start one to put a familiar to work here."}
              actions={chatBlocked ? undefined : (
                <Button variant="secondary" size="sm" leadingIcon="ph:chats-circle" onClick={onStartProjectChat}>
                  New chat
                </Button>
              )}
            />
          ) : (
            <ul className="cave-projects__chat-list">
              {recent.map((chat) => (
                <ChatRow key={chat.id} chat={chat} now={now} familiarById={familiarById} onOpenSession={onOpenSession} compact />
              ))}
            </ul>
          )}
        </section>
      </div>

      <aside className="cave-projects__overview-aside">
        <section className="cave-projects__panel" aria-labelledby="cave-projects-familiars-here">
          <Eyebrow><span id="cave-projects-familiars-here">Familiars here</span></Eyebrow>
          {reach.length === 0 ? (
            <p className="cave-projects__muted">No familiar can see this project yet.</p>
          ) : (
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
          )}
          <MoreButton onClick={() => onTab("access")}>Manage access</MoreButton>
        </section>
        <section className="cave-projects__panel" aria-labelledby="cave-projects-activity">
          <Eyebrow><span id="cave-projects-activity">Activity</span></Eyebrow>
          <span className="cave-projects__spark" role="img" aria-label={chatActivitySummary(stats)}>
            <Sparkline points={points} color="var(--accent-presence)" height={48} />
          </span>
          <p className="cave-projects__secondary">
            {stats.recentChats} chat{stats.recentChats === 1 ? "" : "s"} · 14 days
          </p>
          <p className="cave-projects__muted">
            Last active <RelativeTime iso={stats.lastActiveAt} now={now} fallback="never" />
          </p>
        </section>
      </aside>
    </div>
  );
}

function ChatRow({
  chat,
  now,
  familiarById,
  onOpenSession,
  compact = false,
}: {
  chat: SessionRow;
  now: number;
  familiarById: FamiliarLookup;
  onOpenSession: (sessionId: string, familiarId?: string | null) => void;
  compact?: boolean;
}) {
  const lifecycle = sessionLifecycle({ status: chat.status, attention: chat.attention });
  const stateLabel = sessionLifecycleLabel(lifecycle);
  const familiar = chat.familiarId ? familiarById.get(chat.familiarId) : undefined;
  const branch = chat.workBranch ?? chat.git?.branch ?? null;
  return (
    <li className="cave-projects__chat-row">
      <span className="cave-projects__chat-dot" data-state={lifecycle} role="img" aria-label={stateLabel} title={stateLabel} />
      {compact || !chat.origin ? null : <OriginChip origin={chat.origin} iconOnly />}
      <TitleButton onClick={() => onOpenSession(chat.id, chat.familiarId)}>{chat.title || "Untitled chat"}</TitleButton>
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
      <span className="cave-projects__secondary cave-projects__chat-familiar">{familiar?.display_name ?? ""}</span>
      <span className="cave-projects__chat-when">
        {lifecycle === "running" ? "Now" : <RelativeTime iso={chat.updated_at} now={now} />}
      </span>
    </li>
  );
}

const CHAT_GROUPS = [
  { label: "Today", match: (age: number) => age <= 0 },
  { label: "Yesterday", match: (age: number) => age === 1 },
  { label: "Earlier", match: (age: number) => age > 1 },
] as const;

function ProjectChats({
  chats,
  now,
  familiarById,
  chatBlocked,
  onStartProjectChat,
  onOpenSession,
}: {
  chats: readonly SessionRow[];
  now: number;
  familiarById: FamiliarLookup;
  chatBlocked: string | null;
  onStartProjectChat: () => void;
  onOpenSession: (sessionId: string, familiarId?: string | null) => void;
}) {
  const groups = useMemo(() => {
    const aged = chats.map((chat) => {
      const updated = Date.parse(chat.updated_at);
      return { chat, age: Number.isFinite(updated) ? daysAgo(updated, now) : Number.POSITIVE_INFINITY };
    });
    return CHAT_GROUPS.map((group) => ({
      label: group.label,
      chats: aged.filter((entry) => group.match(entry.age)).map((entry) => entry.chat),
    })).filter((group) => group.chats.length > 0);
  }, [chats, now]);

  if (chats.length === 0) {
    return (
      <EmptyState
        icon="ph:chats-circle"
        headline="No chats in this project"
        subtitle={chatBlocked ?? "Start one to put a familiar to work here."}
        actions={chatBlocked ? undefined : (
          <Button variant="primary" size="sm" leadingIcon="ph:chats-circle" onClick={onStartProjectChat}>
            New chat
          </Button>
        )}
      />
    );
  }
  return (
    <div className="cave-projects__narrow">
      {groups.map((group) => (
        <section key={group.label} className="cave-projects__chat-group" aria-label={`${group.label}’s chats`}>
          <Eyebrow>{group.label}</Eyebrow>
          <ul className="cave-projects__chat-list">
            {group.chats.map((chat) => (
              <ChatRow key={chat.id} chat={chat} now={now} familiarById={familiarById} onOpenSession={onOpenSession} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
