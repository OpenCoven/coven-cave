/**
 * What a runtime refused in one turn, and the ways on from there (#7104).
 *
 * A refusal used to reach Chat as "The runtime blocked a file or shell
 * action" and one button that rarely fit. The server now records, for each
 * refused action, what kind of action it was, why it was refused, and the
 * registered project it fell in. The words and the buttons both come from
 * that reason, and a button is offered only when it can clear the refusal or
 * move the work on without it.
 *
 * The record names only what Cave itself knows: the kind of action and the
 * registered project. It never carries the refused path, a command, or any
 * other tool input (#6356), so nothing a model chose is echoed back.
 */

export type RefusedOperation = "change" | "command" | "read" | "web" | "tool";

export type RefusalReason =
  /** The chat is in Explore, which only reads. */
  | "explore"
  /** A registered project the familiar can only read. */
  | "read-only"
  /** A registered project the familiar has no access to. */
  | "no-access"
  /** A folder outside every registered project. */
  | "outside-projects"
  /** Cave's own data. Access to it is never offered. */
  | "private-folder"
  /** This runtime never runs commands in Cave. */
  | "no-commands"
  /** The familiar already has the access; the runtime refused anyway. */
  | "runtime-guard"
  /** The runtime's own sandbox, which Cave's access setting doesn't reach (#6824). */
  | "runtime-sandbox";

export type RefusedAction = {
  operation: RefusedOperation;
  reason: RefusalReason;
  projectId?: string;
  projectName?: string;
};

export type TurnRefusal = {
  /** The runtime's display name. */
  runtime: string;
  actions: RefusedAction[];
  /** The refusal ended the turn with no reply. */
  ended: boolean;
};

export type RefusalFix =
  | { kind: "grant-retry"; projectId: string; projectName: string; access: "read" | "write" }
  | { kind: "retry-build" }
  | { kind: "sandbox-guide" }
  | { kind: "open-project-access" }
  | { kind: "continue-without" };

/** The setting behind a Codex sandbox refusal, in the docs (#6824). */
export const CODEX_SANDBOX_GUIDE_URL =
  "https://github.com/OpenCoven/coven-cave/blob/main/docs/local-models.md#full-access-and-codexs-sandbox";

/** Why Full access can't clear a Codex sandbox refusal (#6824). The card and
 * the familiar's runtime boundary both say it. */
export const CODEX_SANDBOX_SENTENCE =
  "Full access doesn’t widen Codex’s sandbox. Codex reads it from sandbox_mode in ~/.codex/config.toml, which is read only when unset.";

/** The Codex boundary line for a Full access turn, so the familiar stops after
 * one refusal and names the fix instead of retrying (#6824). */
export const CODEX_SANDBOX_BOUNDARY =
  `${CODEX_SANDBOX_SENTENCE} If Codex refuses a write, don’t retry it another way: stop and tell the user to change that setting (${CODEX_SANDBOX_GUIDE_URL}).`;

const OPERATIONS: readonly RefusedOperation[] = ["change", "command", "read", "web", "tool"];
const REASONS: readonly RefusalReason[] = [
  "explore", "read-only", "no-access", "outside-projects", "private-folder", "no-commands", "runtime-guard", "runtime-sandbox",
];
const MAX_ACTIONS = 8;

const PHRASE: Record<RefusedOperation, string> = {
  change: "change a file",
  command: "run a command",
  read: "read a file",
  web: "use the web",
  tool: "use a tool",
};

const GERUND: Record<RefusedOperation, string> = {
  change: "changing files",
  command: "running commands",
  read: "reading files",
  web: "using the web",
  tool: "using that tool",
};

const NOUN: Record<RefusedOperation, string> = {
  change: "change",
  command: "command",
  read: "read",
  web: "web request",
  tool: "tool call",
};

function where(action: RefusedAction, familiar: string): string {
  if (action.projectName) return ` in ${action.projectName}`;
  if (action.reason === "private-folder") return " in Cave’s private folder";
  if (action.reason === "outside-projects") return ` outside ${familiar}’s projects`;
  return "";
}

function grantLevel(action: RefusedAction): "read" | "write" {
  return action.operation === "read" ? "read" : "write";
}

function grantable(action: RefusedAction): action is RefusedAction & { projectId: string; projectName: string } {
  return (action.reason === "read-only" || action.reason === "no-access")
    && Boolean(action.projectId) && Boolean(action.projectName);
}

/** One labelled line in a card's Details. */
export type RecoveryFact = { label: string; text: string; code?: true };

/** The title and explanation for a refusal, led by its first action. Setting
 * names, paths and reasons wait in the facts, for Details (#7205). */
export function refusalCopy(refusal: TurnRefusal, familiar: string): { title: string; body: string; facts: RecoveryFact[] } {
  const [first] = refusal.actions;
  const more = refusal.actions.length - 1;
  const tail = more > 0 ? `, and ${more} more action${more === 1 ? "" : "s"}` : "";
  const title = first.reason === "runtime-sandbox"
    ? `Codex’s own sandbox refused a ${NOUN[first.operation]}${where(first, familiar)}${tail}`
    : `${refusal.runtime} couldn’t ${PHRASE[first.operation]}${where(first, familiar)}${tail}`;
  return { title, body: refusalBody(first, refusal.runtime, familiar), facts: refusalFacts(first) };
}

/** The refusal as one message, for clients that show no Details: the reason
 * sits between what stopped and what to do (#7205). */
export function refusalMessage(refusal: TurnRefusal, familiar: string): string {
  const copy = refusalCopy(refusal, familiar);
  const why = copy.facts.find((fact) => fact.label === "Why")?.text;
  if (!why) return `${copy.title}. ${copy.body}`;
  const split = copy.body.indexOf(". ") + 1;
  // The sandbox's reason already says it is read only.
  const what = refusal.actions[0].reason === "runtime-sandbox" ? "" : `${copy.body.slice(0, split)} `;
  return `${copy.title}. ${what}${why} ${copy.body.slice(split + 1)}`;
}

function refusalFacts(action: RefusedAction): RecoveryFact[] {
  switch (action.reason) {
    case "runtime-sandbox":
      return [
        { label: "Setting", text: "sandbox_mode in ~/.codex/config.toml" },
        { label: "Why", text: CODEX_SANDBOX_SENTENCE },
      ];
    case "private-folder":
      return [{
        label: "Why",
        text: action.projectName
          ? `${action.projectName} reaches Cave’s private folder, which holds Cave’s own settings, grants and chats.`
          : "The folder holds Cave’s own settings, grants and chats.",
      }];
    default:
      return [];
  }
}

function refusalBody(action: RefusedAction, runtime: string, familiar: string): string {
  const project = action.projectName;
  switch (action.reason) {
    case "read-only":
      return `${project ?? "This project"} is read only for ${familiar}. Give ${familiar} write access and retry, or continue without it.`;
    case "no-access":
      return `${familiar} has no access to ${project ?? "this project"}. Give ${familiar} ${grantLevel(action)} access and retry, or continue without it.`;
    case "private-folder":
      return `Cave never gives familiars ${project ? `write access to ${project}` : "access to its private folder"}. Continue without it, or ask for something else.`;
    case "explore":
      return `${familiar} is in Explore, which only reads. Use Build and retry, or continue without it.`;
    case "runtime-guard": {
      const access = action.operation === "read" ? "access" : "write access";
      const target = project ? `${access} to ${project}` : "the access it needs";
      return `${familiar} already has ${target}, but ${runtime} refused anyway, so changing access won’t help. Continue without it, or ask for something else.`;
    }
    case "no-commands":
      return `${runtime} doesn’t run commands in Cave. Continue without it, or ask for something else.`;
    case "outside-projects":
      return `That folder isn’t one of ${familiar}’s projects. Add it in Projects to give access, or continue without it.`;
    case "runtime-sandbox":
      return `Codex is set to read only. Change its sandbox setting and retry, or continue without this ${NOUN[action.operation]}.`;
  }
}

/**
 * The ways on from a refusal, primary first. A grant is offered only for a
 * registered project a grant can clear, and only where the retried turn can
 * run; Cave's private folder is never offered.
 */
export function refusalFixes(refusal: TurnRefusal, input: { buildRunnable: boolean }): RefusalFix[] {
  const fixes: RefusalFix[] = [];
  const grant = refusal.actions.find((action) => grantable(action)
    && (grantLevel(action) === "read" || input.buildRunnable));
  if (grant && grantable(grant)) {
    fixes.push({ kind: "grant-retry", projectId: grant.projectId, projectName: grant.projectName, access: grantLevel(grant) });
  }
  const reasons = new Set(refusal.actions.map((action) => action.reason));
  if (reasons.has("explore") && input.buildRunnable) fixes.push({ kind: "retry-build" });
  if (reasons.has("runtime-sandbox")) fixes.push({ kind: "sandbox-guide" });
  const projectsHelp = reasons.has("read-only") || reasons.has("no-access");
  if (reasons.has("outside-projects") && !grant) fixes.push({ kind: "open-project-access" });
  fixes.push({ kind: "continue-without" });
  if (projectsHelp && !fixes.some((fix) => fix.kind === "open-project-access")) fixes.push({ kind: "open-project-access" });
  return fixes;
}

/** The message "Continue without it" sends: carry on, and say what couldn't be done. */
export function continueWithoutPrompt(refusal: TurnRefusal): string {
  const [first] = refusal.actions;
  const place = first.projectName ? ` in ${first.projectName}` : first.reason === "private-folder" ? " in Cave’s private folder" : "";
  return `Continue without ${GERUND[first.operation]}${place}. Don’t try that again; tell me what you couldn’t do.`;
}

/** Read a refusal from a stream event or a saved turn. Anything malformed is dropped. */
export function normalizeTurnRefusal(value: unknown): TurnRefusal | null {
  if (!value || typeof value !== "object") return null;
  const record = value as { runtime?: unknown; actions?: unknown; ended?: unknown };
  if (typeof record.runtime !== "string" || !record.runtime.trim() || !Array.isArray(record.actions)) return null;
  const actions: RefusedAction[] = [];
  for (const entry of record.actions.slice(0, MAX_ACTIONS)) {
    if (!entry || typeof entry !== "object") continue;
    const action = entry as Record<string, unknown>;
    if (!OPERATIONS.includes(action.operation as RefusedOperation) || !REASONS.includes(action.reason as RefusalReason)) continue;
    const kept: RefusedAction = { operation: action.operation as RefusedOperation, reason: action.reason as RefusalReason };
    if (typeof action.projectId === "string" && action.projectId) kept.projectId = action.projectId;
    if (typeof action.projectName === "string" && action.projectName) kept.projectName = action.projectName;
    actions.push(kept);
  }
  if (!actions.length) return null;
  return { runtime: record.runtime.trim(), actions, ended: record.ended === true };
}
