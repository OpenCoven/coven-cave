"use client";

// Test runs for the workflow builder (#6821). Test is a person's action: it
// sends the current draft as a snapshot of an already-saved workflow to
// /api/flows/run, then follows the run's record and transcript. Progress per
// step comes from the executor's @@step markers. An unreachable daemon is
// reported as unavailable; nothing is simulated.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flowExecutionOrder } from "@/lib/flow/flow-compile";
import type { FlowDoc } from "@/lib/flow/flow-doc";
import type { FlowRunRecord } from "@/lib/flows";
import { parseWorkflowStepProgress, type WorkflowStepProgress } from "@/lib/workflow-step-progress";

const POLL_MS = 2500;

export type TestRunState =
  | { phase: "idle" }
  | { phase: "starting" }
  | { phase: "refused"; message: string; unavailable: boolean }
  | {
      phase: "running" | "finished";
      runId: string;
      sessionId: string | null;
      status: FlowRunRecord["status"];
      steps: WorkflowStepProgress[];
      markersFound: boolean;
      startedAt: string;
      finishedAt: string | null;
      summary: string | null;
    };

export function useWorkflowTestRun(doc: FlowDoc) {
  const [state, setState] = useState<TestRunState>({ phase: "idle" });
  const [transcript, setTranscript] = useState("");
  const [run, setRun] = useState<FlowRunRecord | null>(null);
  const orderRef = useRef<string[]>([]);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const start = useCallback(async () => {
    setState({ phase: "starting" });
    setTranscript("");
    setRun(null);
    orderRef.current = flowExecutionOrder(doc);
    try {
      const response = await fetch("/api/flows/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: doc.id, flowSnapshot: doc }),
      });
      const json = (await response.json().catch(() => null)) as
        | { ok?: boolean; unavailable?: boolean; error?: string; run?: FlowRunRecord; sessionId?: string }
        | null;
      if (!alive.current) return;
      if (!json?.ok || !json.run) {
        const unavailable = json?.unavailable === true;
        setState({
          phase: "refused",
          unavailable,
          message: unavailable
            ? "Cave couldn’t reach Coven to run this test. Start Coven, then test again."
            : json?.error ?? `The test didn’t start (HTTP ${response.status}).`,
        });
        return;
      }
      setRun(json.run);
    } catch {
      if (!alive.current) return;
      setState({ phase: "refused", unavailable: true, message: "Cave couldn’t start the test. Check your connection, then test again." });
    }
  }, [doc]);

  const runId = run?.id ?? null;
  const sessionId = run?.sessionId ?? null;
  const live = run?.status === "running" || run?.status === "queued";

  // Follow the run record (status, summary) and its transcript (step markers).
  useEffect(() => {
    if (!runId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    const tick = async () => {
      try {
        const [runsResponse, transcriptResponse] = await Promise.all([
          fetch(`/api/flows/runs?flowId=${encodeURIComponent(doc.id)}`, { cache: "no-store" }),
          sessionId
            ? fetch(`/api/flows/session-transcript?sessionId=${encodeURIComponent(sessionId)}`, { cache: "no-store" })
            : Promise.resolve(null),
        ]);
        const runs = (await runsResponse.json().catch(() => null)) as { runs?: FlowRunRecord[] } | null;
        const current = runs?.runs?.find((candidate) => candidate.id === runId);
        const text = transcriptResponse
          ? ((await transcriptResponse.json().catch(() => null)) as { transcript?: string } | null)?.transcript
          : undefined;
        if (stopped || !alive.current) return;
        if (current) setRun(current);
        if (typeof text === "string") setTranscript(text);
        if (current && current.status !== "running" && current.status !== "queued") return;
      } catch {
        // Transient: keep what we have and try again.
      }
      if (!stopped) timer = setTimeout(() => void tick(), POLL_MS);
    };
    void tick();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
    // Re-follow only when a new run starts.
  }, [doc.id, runId, sessionId]);

  const progress = useMemo(
    () => parseWorkflowStepProgress(transcript, orderRef.current),
    [transcript],
  );

  useEffect(() => {
    if (!run) return;
    setState({
      phase: live ? "running" : "finished",
      runId: run.id,
      sessionId: run.sessionId ?? null,
      status: run.status,
      steps: progress.steps,
      markersFound: progress.markersFound,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt ?? null,
      summary: run.summary ?? null,
    });
  }, [live, progress, run]);

  const reset = useCallback(() => {
    setState({ phase: "idle" });
    setRun(null);
    setTranscript("");
  }, []);

  return { state, start, reset };
}
