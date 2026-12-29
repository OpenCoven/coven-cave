import type { ChatAttention } from "./chat-attention.ts";

export type Familiar = {
  /** Effective configured access on a project-scoped roster, never a send grant. */
  projectAccess?: "read" | "write";
  id: string;
  name?: string;
  display_name: string;
  role: string;
  description?: string;
  pronouns?: string;
  /** The identity beneath Cave's overrides. Sent only when one is set, so an
   *  editor can offer the way back and say what it is. */
  original?: { display_name?: string; role?: string; pronouns?: string; description?: string };
  color?: string;
  status?: string;
  last_seen?: string;
  active_sessions?: number;
  memory_freshness?: string;
  /** Legacy daemon glyph field. Treated as an icon hint of last resort. */
  emoji?: string;
  /**
   * Daemon-owned glyph. Must be a Phosphor icon name (`"ph:cat-fill"`).
   * Written by `PUT /api/v1/familiars/{id}/icon`.
   * Wins over `emoji` and is the primary daemon source of truth for the
   * familiar's glyph. The Cave-local override store still wins on render
   * while it has a value, but its writes flow back into this field.
   */
  icon?: string;
  /**
   * URL of the familiar's workspace avatar image
   * (`~/.coven/workspaces/familiars/<id>/avatars/<img>`), served by
   * `GET /api/familiars/{id}/avatar` and cache-busted by file mtime. Set by
   * `/api/familiars` only when an avatar exists on disk; absent otherwise.
   */
  avatarUrl?: string;
  // CovenCave-side enrichment from cave-config.json
  harness?: string;
  /**
   * Explicit familiar Type id(s) (FamiliarTypeId from familiar-types.ts): the
   * user-modifiable vocation(s) that unlock Role Surface rooms alongside the
   * free-text `role` label. May be a single id or a comma-separated list of
   * ids for multi-type selection. "general" or absent/empty = General.
   */
  /** The familiar's Order (`supreme`, `builder`, … `keeper`) from its
   *  `familiars.toml` entry, as the daemon passes it through. Drives the
   *  default avatar (lib/familiar-orders.ts). */
  order?: string;
  familiarType?: string;
  defaultHarness?: string;
  harnessOverride?: string | null;
  model?: string;
  note?: string;
  voiceProvider?: string;
  voiceModel?: string;
  voiceName?: string;
  /** Image generation (Brain tab): "" inherit | "openai" | "gemini" | "off". */
  imageProvider?: string;
  imageModel?: string;
  imageSize?: string;
  imageQuality?: string;
  autoSelfReport?: boolean;
  /** Per-agent Asana assignment (see FamiliarBinding). Undefined = on when the
   *  app is connected; false opts this familiar out. */
  asanaEnabled?: boolean;
  /** Optional Asana workspace gid this familiar is scoped to. */
  asanaWorkspaceGid?: string;
  /** Explicit per-familiar X research grant. Missing is false. */
  xResearchEnabled?: boolean;
  /** Explicit per-familiar X publishing grant. Missing is false. */
  xPublishEnabled?: boolean;
  /** Per-familiar Omnigent fleet defaults (agent / host / workspace on host). */
  omnigent?: {
    agentId?: string;
    hostId?: string;
    workspace?: string;
  };
};

export type DaemonStatus = {
  running: boolean;
  reason?: string;
  apiVersion?: string;
  covenVersion?: string;
  daemon?: { pid: number; startedAt: string; socket: string };
};

export type SessionRow = {
  id: string;
  project_root: string;
  harness: string;
  model?: string | null;
  runtime?: string | null;
  title: string;
  /** A longer line from the chat's opening message, present only when `title`
   *  is an automatic shortening of it (#7091). Display only; never saved. */
  longTitle?: string;
  /** The short automatic name `longTitle` stands in for (#7104). A row whose
   *  title no longer matches it was renamed since, and shows its new name. */
  longTitleFrom?: string;
  /** Cave title ownership revision observed alongside title. */
  titleRevision?: number;
  status: string;
  exit_code: number | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  /** Daemon: the conversation this session serves. A chat's follow-up turns
   *  can each run in their own daemon session tagged with the chat's id. */
  conversation_id?: string | null;
  /** Canonical conversational responsibility; independent of runtime status. */
  attention: ChatAttention;
  /** Latest selected-path human send causally preceding canonical attention. */
  attentionAfterOperationId?: string | null;
  /** Bounded server-authored operation ancestry ending at attentionAfterOperationId. */
  attentionOperationLineage?: string[];
  familiarId?: string | null;
  origin?: SessionOrigin;
  /** The user chose to run this conversation in the familiar workspace. */
  noProject?: true;
  flow?: import("./flow-session.ts").FlowSessionReference;
  /** Cave has a saved local conversation transcript; preserves recoverable interrupted chats without surfacing daemon-only dead runs. */
  hasLocalConversation?: boolean;
  /**
   * True for daemon sessions with no Cave conversation behind them — runs
   * spawned by generators (journal narratives, flows, automations, CLI runs)
   * rather than by someone chatting. Chat lists hide these; the sessions stay
   * reachable from their origination surfaces (Work Queue, Schedules, …).
   */
  generated?: boolean;
  initiator?: SessionInitiator;
  git?: SessionGitContext | null;
  /**
   * Branch recorded from the chat's own cwd when its last turn was saved —
   * per-session attribution for PR context. Distinct from `git.branch`, which
   * is whatever branch the project root happens to have checked out at poll
   * time (a shared checkout churns branches, so that must never be treated as
   * "this session's branch").
   */
  workBranch?: string | null;
  /** PR URL the chat itself reported in an assistant reply (transcript
   *  snapshot; see chat-pr-link.ts) — fallback PR attribution for chats whose
   *  work happens in agent worktrees rather than their own cwd. */
  chatPrUrl?: string | null;
  pullRequest?: SessionPullRequestContext | null;
  /** Working-tree change size vs HEAD, for the Recent Activity roll-up's `+N -N`. */
  diff?: { additions: number; deletions: number } | null;
  /** Keep mark from Cave state (never auto-archived when true). */
  keep?: boolean;
  /** Pinned by the user; chat lists sort pinned rows to the top. */
  pinned?: boolean;
  /** Cave-local auto-archive defer-until timestamp, if set. */
  archive_extended_until?: string | null;
  /** Trusted server classification; true only for configured familiar workspace roots. */
  familiarWorkspace?: boolean;
};

export type SessionGitContext = {
  branch?: string | null;
  worktreeRoot?: string | null;
  isWorktree?: boolean;
  /** Main checkout that owns this linked worktree, derived from
   *  `git rev-parse --git-common-dir`. Present only for linked worktrees. */
  repositoryRoot?: string | null;
  /** Canonical GitHub origin; absent for missing, malformed, credential-bearing,
   *  or non-GitHub remotes. */
  repositoryUrl?: string | null;
};

export type SessionPullRequestContext = {
  repo: string;
  number?: number;
  url?: string;
  state?: string;
  branch?: string;
  draft?: boolean;
  /** How the PR was attributed to the session. "branch" = resolved from the
   *  session's own work branch (authoritative — feeds the merged-PR
   *  auto-archive sweep and action controls). "transcript" = derived from a PR
   *  URL the chat reported in a reply — badge-only, never swept (long-lived
   *  familiar chats report many PRs over their lifetime). */
  attribution?: "branch" | "transcript";
};

export type SessionOrigin =
  | "chat"
  | "flow"
  | "mention"
  | "board"
  | "cron"
  | "heartbeat"
  | "call"
  | "canvas"
  | "journal"
  | "enhance";

export type SessionInitiator = {
  kind: "human" | "familiar" | "system" | "unknown";
  label: string;
  channel?: string;
  username?: string;
  agentId?: string;
};
