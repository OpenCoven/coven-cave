import type { ChatAttachment } from "@/lib/chat-attachments";
import type { PsycheObservationReference } from "@/lib/psyche-observation";
import type {
  AgenticRecommendation,
  AgenticVerificationCheck,
  AgenticVerificationStatus,
} from "@/lib/agentic-recommendations";

export type CardStatus = "backlog" | "inbox" | "running" | "review" | "blocked" | "done";
export type CardPriority = "low" | "medium" | "high" | "urgent";
export type CardLifecycle =
  | "queued"
  | "dispatched"
  | "running"
  | "review"
  | "completed"
  | "failed"
  | "cancelled";

/**
 * Old cards predate the lifecycle machine. Map their column `status` to the
 * closest lifecycle state so visuals look sane the first time a user opens
 * the Board after upgrading.
 */
export function lifecycleForStatus(status: CardStatus): CardLifecycle {
  if (status === "running") return "running";
  if (status === "review") return "review";
  if (status === "done") return "completed";
  if (status === "blocked") return "failed";
  return "queued";
}

export type CardStep = {
  id: string;        // nanoid — stable across edits
  text: string;      // what needs to be done
  done: boolean;     // completed?
  addedAt: string;   // ISO timestamp when step was created
  doneAt?: string;   // ISO timestamp when step was checked off
  startDate?: string | null; // YYYY-MM-DD — schedules the step on the Gantt (group-by-task)
  endDate?: string | null;   // YYYY-MM-DD
};

/**
 * What a task can be waiting on. Only `task` forms a graph edge — every other
 * kind is a terminal blocker, so an unreachable service or an unanswered human
 * can never put a card in a dependency cycle.
 */
export type TaskDependencyKind =
  | "task"
  | "github"
  | "human"
  | "credential"
  | "service"
  | "execution"
  | "external";

export type TaskDependencyState = "unresolved" | "resolved" | "waived";

/** Who wrote a record. Automation may rewrite `enhance`/`system`, never `human`. */
export type TaskRecordOrigin = "human" | "enhance" | "system";

/**
 * One unresolved thing holding a task. Typed so a reader can tell a
 * waiting-on-a-merge from a waiting-on-a-teammate without opening the card.
 */
export type TaskDependency = {
  /** Stable id, generated once, never reused. Referenced by `primaryBlockerId`. */
  id: string;
  kind: TaskDependencyKind;
  /** Imperative sentence: "Merge PR #4201". This is what a human reads at 2am. */
  label: string;
  /** Set only when kind is "task". Must name a live card. */
  taskId?: string | null;
  /** Stable external identity: "OpenCoven/coven-cave#4201", "svc:tailscale". */
  ref?: string | null;
  url?: string | null;
  state: TaskDependencyState;
  origin: TaskRecordOrigin;
  createdAt: string;
  waitStartedAt?: string | null;
  followUpAt?: string | null;
  resolvedAt?: string | null;
  resolvedBy?: string | null;
  /** Required to leave `unresolved`: what proves it. */
  evidence?: string | null;
};

/**
 * The next concrete action, structured rather than prose so an orchestrator can
 * route it without a human interpreting it first.
 */
export type TaskNextStep = {
  /** One imperative action, no conjunctions: "Rerun the failed e2e job". */
  summary: string;
  actorFamiliarId?: string | null;
  /** Named capability, skill, or tool the actor uses. */
  capability?: string | null;
  /** Repo, path, URL, project, or session the action lands on. */
  target?: string | null;
  inputs?: string[];
  /** True routes the step through the human gate and blocks auto-dispatch. */
  requiresApproval: boolean;
  origin: TaskRecordOrigin;
  updatedAt: string;
};

export type TaskOrchestrationAuditEntry = {
  automated?: boolean;
  taskId: string;
  resolvedDependencyId: string;
  previousNextStep: TaskNextStep | null;
  nextStep: TaskNextStep | null;
  at: string;
  actor: string;
};

/** Derived on read from dependencies + primary blocker + next step. Never stored. */
export type TaskReadiness = "ready" | "waiting" | "incomplete" | "cyclic";

/** Machine-readable so the inspector can point at the offending field. */
export type OrchestrationErrorCode =
  | "blocked_requires_dependency"
  | "blocked_requires_primary"
  | "blocked_requires_next_step"
  | "dependency_cycle"
  | "dependency_dangling"
  | "dependency_needs_evidence"
  | "dependency_invalid"
  | "primary_blocker_invalid"
  | "next_step_invalid"
  | "next_step_requires_approval"
  | "dependency_authorship"
  | "next_step_authorship";

export type OrchestrationError = {
  code: OrchestrationErrorCode;
  /** Card field the error belongs to, for inspector focus. */
  field: "dependencies" | "primaryBlockerId" | "primaryBlockerPinned" | "nextStep";
  message: string;
  /** The dependency at fault, when the error is about one. */
  dependencyId?: string;
};

/**
 * The auto-application gate that rejected a Board Enhance suggestion
 * (cave-bmcoe). Every gated suggestion must pass all three before it is
 * written; anything failing one lands in the review queue naming it.
 */
export type EnrichmentGateName = "grounding" | "structural" | "non-conflict";

export type CardGitHubKind = "repo" | "issue" | "pr" | "discussion" | "review_request" | "notification";

export type CardGitHubLink = {
  id: string;
  kind: CardGitHubKind;
  repo: string;
  number?: number;
  title: string;
  url: string;
  state?: string;
  /** GitHub's close reason for an issue ("completed", "not_planned", …). */
  stateReason?: string;
  labels: string[];
  source?: "assigned" | "manual" | "legacy-link";
  savedAt?: string;
  updatedAt?: string;
};

/**
 * The only Board fields an Enhance proposal may change. Lifecycle, status, and
 * dispatch intent remain outside the proposal contract.
 */
export type BoardAgenticPatch = {
  title?: string;
  notes?: string;
  links?: string[];
  github?: CardGitHubLink[];
  dependencies?: TaskDependency[];
  primaryBlockerId?: string | null;
  primaryBlockerPinned?: boolean;
  nextStep?: TaskNextStep | null;
};

export type BoardAgenticProposalState =
  | "proposed"
  | "blocked"
  | "auto-applied"
  | "applied"
  | "reverted"
  | "dismissed";

export type BoardAgenticProposalError = {
  code: string;
  field?: "dependencies" | "primaryBlockerId" | "primaryBlockerPinned" | "nextStep";
  dependencyId?: string;
  message: string;
  /** The auto-application gate that produced this error, when gated (cave-bmcoe). */
  gate?: EnrichmentGateName;
};

export type BoardAgenticEvidenceResolution = {
  id: string;
  kind: "task" | "dependency" | "github";
  label: string;
  resolvedId: string;
};

export type BoardAgenticProposalContext = {
  fingerprint: string;
  cardUpdatedAt: string;
  taskIds: string[];
  githubRefs: string[];
};

/** A reversible, reference-scoped normalization that cannot overwrite siblings. */
export type BoardAgenticScopedInverse = {
  kind: "canonicalize-reference";
  referenceId: string;
  previousUrl: string;
  appliedUrl: string;
};

export type BoardAgenticProposalRecord = {
  id: string;
  recommendation: AgenticRecommendation;
  patch: BoardAgenticPatch | null;
  /** Code-owned pre-application values, retained only for verified reversible normalizations. */
  inversePatch?: BoardAgenticPatch | null;
  /** Preferred inverse format for reference-level normalizations. */
  scopedInverse?: BoardAgenticScopedInverse | null;
  /** The exact task snapshot created by a reversible application. */
  appliedContextFingerprint?: string | null;
  state: BoardAgenticProposalState;
  context: BoardAgenticProposalContext;
  evidence: BoardAgenticEvidenceResolution[];
  validation: {
    status: AgenticVerificationStatus;
    checks: AgenticVerificationCheck[];
    errors: BoardAgenticProposalError[];
  };
  needsHuman: boolean;
  createdAt: string;
  updatedAt: string;
};

export type BoardAgenticProposalAuditEntry = {
  proposalId: string;
  action: "generated" | "blocked" | "auto-applied" | "applied" | "reverted" | "dismissed";
  actor: string;
  at: string;
  context: BoardAgenticProposalContext;
  evidence: BoardAgenticEvidenceResolution[];
  validation: BoardAgenticProposalRecord["validation"];
};

export type BoardAgenticEnhanceState = {
  proposals: BoardAgenticProposalRecord[];
  audit: BoardAgenticProposalAuditEntry[];
};

export type CardAsanaKind = "task" | "subtask" | "project";

/**
 * A structured connection between a board card and an Asana object, mirroring
 * {@link CardGitHubLink}. Populated when a user attaches an assigned Asana task
 * from the inspector, pastes an app.asana.com URL into a card's links (backfilled
 * server-side), or a familiar working through the Asana MCP files the task here.
 * `url` is the Asana permalink; `gid` is Asana's stable object id.
 */
export type CardAsanaLink = {
  id: string;
  kind: CardAsanaKind;
  gid: string;
  title: string;
  url: string;
  projectGid?: string;
  projectName?: string;
  /** Assignee display name/email, when known from the assigned-tasks fetch. */
  assignee?: string;
  completed?: boolean;
  /** Due date as YYYY-MM-DD, when the task carries one. */
  dueOn?: string | null;
  source?: "assigned" | "manual" | "legacy-link";
  savedAt?: string;
  updatedAt?: string;
};

export type PreparedTaskHandoff = {
  id: string;
  marker?: string;
  state: "prepared";
  sender: string;
  recipient: string;
  instruction: string;
  preparedAt: string;
};

export type TaskClaim = {
  id: string;
  subject: string;
  operatorVerifiedWithoutSource?: true;
  state: "claimed" | "acknowledged" | "verified";
  source: string;
  observer: string;
  observedAt: string;
  revision: string;
};

/**
 * What a Board card needs to draw a Mission: work done by many subagent tasks,
 * led by one to three familiars ("Crowns"). See
 * docs/superpowers/specs/2026-12-24-board-mission-card-design.md §8.
 */
export type MissionSummary = {
  /** Familiar ids in seat order, one to three. */
  crowns: string[];
  phase: "scoping" | "swarming" | "converging" | "closing";
  /** Set once the Mission ends; replaces the phase. Never inferred from counts. */
  outcome?: "done" | "failed";
  counts: { settled: number; working: number; waiting: number; queued: number; failed: number };
  /** Seat index in `crowns` for each working task. */
  workingBy: number[];
  milestones: { done: number; total: number };
};

export type Card = {
  /** Present only on a Mission. Without it the card is an ordinary card. */
  mission?: MissionSummary;
  claims?: TaskClaim[];
  handoff?: PreparedTaskHandoff;
  /** Opaque association only. Psyche remains the canonical owner of this record. */
  psycheObservation?: PsycheObservationReference;
  id: string;
  title: string;
  notes: string;
  status: CardStatus;
  priority: CardPriority;
  familiarId: string | null;
  /** A model selected for this task's next work session. Null inherits the familiar binding. */
  modelOverride?: string | null;
  /** Canonical harness that supplied modelOverride. An override only applies to this runtime. */
  modelOverrideHarness?: string | null;
  sessionId: string | null;
  /**
   * The session the board chat route reserved as native Chat (#6562). Set
   * only by that route, never by a card edit. While it equals `sessionId`,
   * the session is known to be Cave's own, so a reopen may hand back a first
   * prompt that never landed; a daemon session never carries it.
   */
  nativeSessionId?: string;
  cwd: string | null;
  /** Stable project ID from cave-projects.json. Preferred over cwd. */
  projectId?: string | null;
  links: string[];
  github: CardGitHubLink[];
  asana: CardAsanaLink[];
  labels: string[];
  startDate?: string | null;
  endDate?: string | null;
  template?: string | null;
  createdAt: string;
  updatedAt: string;
  lifecycle: CardLifecycle;
  lifecycleAt: string;
  lifecycleReason?: string;
  needsHuman?: boolean;
  timeoutMs?: number;
  runningSince?: string;
  retryCount: number;
  maxRetries: number;
  steps: CardStep[];
  /**
   * Everything unresolved holding this task. Array order is priority order and
   * is operator-editable — promotion walks it when the primary blocker clears.
   * Canonical: this is what Chart Room and every orchestrator read.
   */
  dependencies?: TaskDependency[];
  /** The one unresolved dependency answering "what is actually holding this?". */
  primaryBlockerId?: string | null;
  /** Freezes the operator's choice so promotion never moves it. */
  primaryBlockerPinned?: boolean;
  nextStep?: TaskNextStep | null;
  /** Append-only explanation of automatic primary-blocker promotions. */
  orchestrationAudit?: TaskOrchestrationAuditEntry[];
  /**
   * True when the card came from a version 1 board with no `dependencies`
   * field: it predates dependency tracking rather than never having had a
   * blocker. Set only by `loadBoard`; cleared by the first write that names
   * the card's dependencies (#6258).
   */
  predatesDependencies?: true;
  /** Bounded, reviewable Enhance proposals and their governance audit trail. */
  agenticEnhance?: BoardAgenticEnhanceState;
  /** Files carried in from the composer when the card was created. Stored lean:
   * metadata + inlined text, but image `dataUrl`/`mimeType` are stripped so the
   * board JSON doesn't bloat with base64 payloads. Absent when none were staged. */
  attachments?: ChatAttachment[];
};

export const STATUSES: CardStatus[] = ["backlog", "inbox", "running", "review", "blocked", "done"];
export const PRIORITIES: CardPriority[] = ["urgent", "high", "medium", "low"];
export const LIFECYCLES: CardLifecycle[] = [
  "queued",
  "dispatched",
  "running",
  "review",
  "completed",
  "failed",
  "cancelled",
];

export const DEFAULT_TIMEOUT_MS = 2 * 60 * 60 * 1000; // 2h
export const DEFAULT_MAX_RETRIES = 2;
