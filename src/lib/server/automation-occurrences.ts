import {
  OCCURRENCE_ENTITY_ID_PATTERN,
  OCCURRENCE_PAGE_SIZE,
  projectOccurrence,
  projectOccurrenceDetail,
  validOccurrenceCursor,
  type AutomationOccurrenceResult,
  type AutomationOccurrencesResult,
  type AutomationOccurrenceView,
} from "../automations/occurrences.ts";
import type { CancelRunResult } from "../automations/cancel-run.ts";
import { isRetryDisposition, type RetryRunResult, type RetryTarget } from "../automations/retry-run.ts";
import { AUTOMATION_ID_PATTERN, LIFECYCLE_ADOPTION_KEY_PATTERN, isLifecycleCommandErrorCode } from "../automations/lifecycle.ts";
import { automationErrorCode, createAutomationCommandClient, createAutomationReadClient } from "./coven-automations-sdk.ts";

type ReadClient = Pick<ReturnType<typeof createAutomationReadClient>, "occurrenceHistory" | "getOccurrence" | "capabilities">;
type CancelClient = Pick<ReturnType<typeof createAutomationCommandClient>, "getOccurrence" | "cancelOccurrence">;
type RetryClient = Pick<ReturnType<typeof createAutomationCommandClient>, "getOccurrence" | "retryAttempt">;

/** A refused option (a cursor Coven does not recognise) is the request's fault, not the daemon's. */
function classify(error: unknown): "invalid" | "unsupported" | "unavailable" {
  const code = automationErrorCode(error);
  if (code === "capability_unsupported" || code === "unsupported_operation") return "unsupported";
  if (code === "invalid_options") return "invalid";
  return "unavailable";
}

/**
 * One page of an automation's occurrences, newest first, through the pinned
 * SDK's `occurrence.history.v1`. Only bounded facts leave the server: free-text
 * reasons, lease owners and digests stay in the daemon. An occurrence Cave
 * cannot project fails the whole page rather than vanishing from it.
 */
export async function readAutomationOccurrences(
  id: string,
  query: URLSearchParams,
  signal: AbortSignal,
  client: ReadClient = createAutomationReadClient(),
): Promise<AutomationOccurrencesResult> {
  const cursor = query.get("cursor");
  if (!AUTOMATION_ID_PATTERN.test(id) || [...query.keys()].some((key) => key !== "cursor") ||
    query.getAll("cursor").length > 1 || (cursor !== null && !validOccurrenceCursor(cursor))) {
    return { kind: "invalid" };
  }
  try {
    const page = await client.occurrenceHistory(id, { limit: OCCURRENCE_PAGE_SIZE, ...(cursor === null ? {} : { cursor }) }, { signal });
    const occurrences: AutomationOccurrenceView[] = [];
    for (const occurrence of page.data) {
      const projected = occurrence.automationId === id ? projectOccurrence(occurrence) : undefined;
      if (!projected) return { kind: "unavailable" };
      occurrences.push(projected);
    }
    const next = page.cursor.hasMore && page.cursor.next !== undefined && validOccurrenceCursor(page.cursor.next) ? page.cursor.next : null;
    if (page.cursor.hasMore && next === null) return { kind: "unavailable" };
    return { kind: "available", readAt: new Date().toISOString(), occurrences, nextCursor: next };
  } catch (error) {
    return { kind: classify(error) };
  }
}

/**
 * One occurrence with its runs and their attempts, read from one producer
 * snapshot (`occurrence.get.v1`). An occurrence that belongs to another
 * automation is reported as absent here, never shown under this one.
 */
export async function readAutomationOccurrence(
  id: string,
  occurrenceId: string,
  signal: AbortSignal,
  client: ReadClient = createAutomationReadClient(undefined, { shareCapabilities: true }),
): Promise<AutomationOccurrenceResult> {
  if (!AUTOMATION_ID_PATTERN.test(id) || !OCCURRENCE_ENTITY_ID_PATTERN.test(occurrenceId)) return { kind: "invalid" };
  try {
    const { occurrence } = await client.getOccurrence(occurrenceId, { signal });
    if (occurrence === null || occurrence.automationId !== id) {
      return { kind: "available", readAt: new Date().toISOString(), occurrence: null, canCancel: false, canRetry: false };
    }
    if (occurrence.runs.some((run) => run.automationId !== id || run.occurrenceId !== occurrence.id)) return { kind: "unavailable" };
    const projected = projectOccurrenceDetail(occurrence);
    if (!projected) return { kind: "unavailable" };
    return { kind: "available", readAt: new Date().toISOString(), occurrence: projected, ...await acceptedCommands(client, signal) };
  } catch (error) {
    return { kind: classify(error) };
  }
}

/** Whether this Coven advertises `occurrence.cancel.v1` and `attempt.retry.v1`. Not knowing is a no. */
async function acceptedCommands(client: ReadClient, signal: AbortSignal): Promise<{ canCancel: boolean; canRetry: boolean }> {
  try {
    const reported = await client.capabilities({ signal });
    const actions: readonly string[] = reported.status === "available" && reported.actions.includes("coven.automations.command.v1") ? reported.actions : [];
    return { canCancel: actions.includes("coven.automations.occurrence.cancel.v1"), canRetry: actions.includes("coven.automations.attempt.retry.v1") };
  } catch {
    return { canCancel: false, canRetry: false };
  }
}

function cancelKey(value: unknown): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (Object.keys(body).some((key) => key !== "command" && key !== "adoptionKey") || body.command !== "cancel" ||
    typeof body.adoptionKey !== "string" || !LIFECYCLE_ADOPTION_KEY_PATTERN.test(body.adoptionKey)) return null;
  return body.adoptionKey;
}

/**
 * Ask Coven to cancel one occurrence of this automation. This sends once and
 * never retries on its own: the caller may resend under the same adoption key
 * when Coven says that can move the request forward.
 */
export async function cancelAutomationRun(
  id: string,
  occurrenceId: string,
  body: unknown,
  signal: AbortSignal,
  client: CancelClient = createAutomationCommandClient(),
): Promise<CancelRunResult> {
  const adoptionKey = cancelKey(body);
  if (!AUTOMATION_ID_PATTERN.test(id) || !OCCURRENCE_ENTITY_ID_PATTERN.test(occurrenceId) || adoptionKey === null) return { kind: "invalid" };
  try {
    const { occurrence } = await client.getOccurrence(occurrenceId, { signal });
    if (occurrence === null || occurrence.automationId !== id) return { kind: "absent" };
    // The recorded principal is provenance. Authority comes from the transport.
    const answer = await client.cancelOccurrence(occurrenceId, { adoptionKey, intent: "Cancel from Cave", principalId: "cave" }, { signal });
    if (answer.outcome !== "rejected") return { kind: answer.result.status === "cancelled" ? "cancelled" : "recovery" };
    const { code, retryable } = answer.error;
    if (code === "CANCEL_PENDING") return { kind: "pending", resend: retryable };
    if (code === "NOT_FOUND") return { kind: "absent" };
    return isLifecycleCommandErrorCode(code) ? { kind: "refused", code } : { kind: "unavailable" };
  } catch (error) {
    return automationErrorCode(error) === "outcome_unknown" ? { kind: "unknown" } : { kind: classify(error) };
  }
}

function retryRequest(value: unknown): { adoptionKey: string; target: RetryTarget } | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { command, adoptionKey, runId, attemptNumber, disposition, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length > 0 || command !== "retry" || typeof adoptionKey !== "string" || !LIFECYCLE_ADOPTION_KEY_PATTERN.test(adoptionKey) ||
    typeof runId !== "string" || !OCCURRENCE_ENTITY_ID_PATTERN.test(runId) || typeof attemptNumber !== "number" ||
    !Number.isSafeInteger(attemptNumber) || attemptNumber < 1 || !isRetryDisposition(disposition)) return null;
  return { adoptionKey, target: { runId, attemptNumber, disposition } };
}

/**
 * Ask Coven for one more attempt at a run it holds after a failure. The attempt
 * the person saw goes with it, so Coven refuses if the run has moved on. This
 * sends once; a lost answer may be resent under the same adoption key.
 */
export async function retryAutomationRun(
  id: string,
  occurrenceId: string,
  body: unknown,
  signal: AbortSignal,
  client: RetryClient = createAutomationCommandClient(),
): Promise<RetryRunResult> {
  const request = retryRequest(body);
  if (!AUTOMATION_ID_PATTERN.test(id) || !OCCURRENCE_ENTITY_ID_PATTERN.test(occurrenceId) || request === null) return { kind: "invalid" };
  const { adoptionKey, target } = request;
  try {
    const { occurrence } = await client.getOccurrence(occurrenceId, { signal });
    if (occurrence === null || occurrence.automationId !== id || !occurrence.runs.some((run) => run.id === target.runId)) return { kind: "absent" };
    const answer = await client.retryAttempt(
      { runId: target.runId, priorAttemptNumber: target.attemptNumber, priorDisposition: target.disposition },
      { adoptionKey, intent: "Retry from Cave", principalId: "cave" }, { signal },
    );
    if (answer.outcome !== "rejected") return { kind: "retried", attemptNumber: answer.result.attemptNumber };
    const { code } = answer.error;
    if (code === "NOT_FOUND") return { kind: "absent" };
    return isLifecycleCommandErrorCode(code) ? { kind: "refused", code } : { kind: "unavailable" };
  } catch (error) {
    return automationErrorCode(error) === "outcome_unknown" ? { kind: "unknown" } : { kind: classify(error) };
  }
}
