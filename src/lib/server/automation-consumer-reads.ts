import { isCovenClientError } from "@opencoven/coven-client";
import type { CovenAutomationRoutine, CovenAutomationRun } from "@opencoven/coven-client";
import { callDaemonBytes } from "../coven-daemon.ts";
import { CovenAutomationsUnavailableError, type CovenantAutomation, type RoutineRun } from "../coven-automations-types.ts";
import { redactSecretText } from "../secret-redaction.ts";
import { createAutomationReadClient } from "./coven-automations-sdk.ts";
import { readAutomationDefinitionSnapshot } from "./automation-definition-snapshot.ts";

export type AutomationReadTransport = typeof callDaemonBytes;

/** Keep the compatibility routes' degraded-error contract without exposing
 * transport diagnostics or converting a failed read into an empty result. */
async function compatibilityRead<T>(read: () => Promise<T>): Promise<T> {
  try { return await read(); } catch (error) {
    if (!isCovenClientError(error)) throw error;
    const degraded = ["unavailable", "timeout", "capability_unsupported", "unsupported_operation"].includes(error.code);
    throw new CovenAutomationsUnavailableError(`Coven automation read failed: ${error.code}`, degraded);
  }
}

function compatibleRoutine(routine: CovenAutomationRoutine): CovenantAutomation {
  return { ...routine, tags: [...routine.tags ?? []] };
}

function compatibleRun(run: CovenAutomationRun): RoutineRun {
  const { status } = run;
  if (status !== "running" && status !== "succeeded" && status !== "failed" && status !== "cancelled") {
    throw new CovenAutomationsUnavailableError("Coven returned a run state this compatibility view cannot represent", false);
  }
  return { ...run, status, occurrenceId: run.occurrenceId ?? undefined, sessionId: run.sessionId ?? undefined,
    familiarId: run.familiarId ?? undefined, runtime: run.runtime ?? undefined, exitCode: run.exitCode ?? undefined,
    logJson: run.logJson ?? undefined, outputCommit: run.outputCommit ?? undefined, finishedAt: run.finishedAt ?? undefined };
}

export async function listRoutines(transport: AutomationReadTransport = callDaemonBytes): Promise<CovenantAutomation[]> {
  return compatibilityRead(async () => (await createAutomationReadClient(transport).list()).routines.map(compatibleRoutine));
}

export async function readRoutineDefinition(id: string, transport: AutomationReadTransport = callDaemonBytes) {
  return compatibilityRead(async () => {
    const snapshot = await readAutomationDefinitionSnapshot(id, transport);
    if (snapshot.routine === null || snapshot.tombstonedAt !== null) return null;
    return { ...snapshot, routine: compatibleRoutine(snapshot.routine) };
  });
}

export async function getRoutine(id: string, transport: AutomationReadTransport = callDaemonBytes): Promise<CovenantAutomation | null> {
  return (await readRoutineDefinition(id, transport))?.routine ?? null;
}

export async function readRoutineRevision(id: string, transport: AutomationReadTransport = callDaemonBytes): Promise<number | null> {
  return (await readRoutineDefinition(id, transport))?.revision ?? null;
}

export async function listRoutineRuns(id: string, limit = 20, transport: AutomationReadTransport = callDaemonBytes): Promise<RoutineRun[]> {
  return compatibilityRead(async () => (await createAutomationReadClient(transport).runs(id, { limit })).runs.map(compatibleRun));
}

export async function readRoutineRun(id: string, runId: string, transport: AutomationReadTransport = callDaemonBytes): Promise<RoutineRun | null> {
  return compatibilityRead(async () => {
    const { run } = await createAutomationReadClient(transport).getRun(runId);
    return run?.id === runId && run.automationId === id ? compatibleRun(run) : null;
  });
}

// A scheduled Codex launch may record its answer only in the linked session.
// Never forward the transcript, which can include prompts, tool output and diagnostics.
async function readCompletedCodexReply(run: CovenAutomationRun, transport: AutomationReadTransport) {
  const { sessionId } = run;
  if (run.status !== "succeeded" || run.exitCode !== 0 || run.runtime !== "codex" ||
      !run.familiarId || !sessionId || !/^session-[a-zA-Z0-9_-]+$/.test(sessionId)) return null;

  const path = `/api/v1/sessions/${sessionId}`;
  async function read(suffix: string): Promise<unknown> {
    const response = await transport({ method: "GET", path: path + suffix, timeoutMs: 3000, maxResponseBytes: 16384 });
    if (!response.ok || !response.data) return null;
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(response.data));
  }
  try {
    const session = await read("") as Record<string, unknown> | null;
    if (session?.id !== sessionId || session.familiar_id !== run.familiarId ||
        session.harness !== run.runtime || session.external !== false ||
        session.status !== "completed" || session.exit_code !== 0) return null;

    const lines = await read("/log");
    return completedCodexReply(lines);
  } catch {
    // Missing, oversized or malformed private session data must stay unavailable.
    return null;
  }
}

function completedCodexReply(lines: unknown) {
  if (!Array.isArray(lines) || lines.length < 3) return null;
  // Accept only the final answer repeated in Codex's usage footer before a clean exit.
  const [answer, usage, exit] = lines.slice(-3);
  if (typeof answer?.message !== "string" || typeof usage?.message !== "string" ||
      typeof exit?.message !== "string" || !exit.message.startsWith("exit: ")) return null;
  const terminal: unknown = JSON.parse(exit.message.slice(6));
  if (!terminal || typeof terminal !== "object" ||
      !("status" in terminal) || terminal.status !== "completed" ||
      !("exitCode" in terminal) || terminal.exitCode !== 0) return null;
  const reply = /^codex\r?\n([\s\S]+)$/.exec(answer.message)?.[1].trim();
  const repeated = /^tokens used\r?\n[\d,]+\r?\n([\s\S]+)$/.exec(usage.message)?.[1].trim();
  if (!reply || reply !== repeated) return null;
  return { log: redactSecretText(reply), truncated: false };
}

export async function readRoutineLog(id: string, runId: string, transport: AutomationReadTransport = callDaemonBytes) {
  return compatibilityRead(async () => {
    const { run } = await createAutomationReadClient(transport).getRun(runId);
    if (!run || run.id !== runId || run.automationId !== id) return null;
    if (run.logJson == null) return readCompletedCodexReply(run, transport);
    if (!run.logJson) return null;
    // The SDK transport bounds the entire response to 16 KiB. Redact before
    // presentation; stored text and receipt references are not verified proof.
    return { log: redactSecretText(run.logJson), truncated: false };
  });
}
