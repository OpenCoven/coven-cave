"use client";

// Run log drawer for builder test runs (#6821). Closed by default; opens when
// the person presses Test.

import { IconButton } from "@/components/ui/icon-button";
import { Icon, type IconName } from "@/lib/icon";
import type { FlowDoc } from "@/lib/flow/flow-doc";
import type { WorkflowStepProgressStatus } from "@/lib/workflow-step-progress";
import type { TestRunState } from "./use-workflow-test-run";

const STEP_ICON: Record<WorkflowStepProgressStatus, IconName> = {
  pending: "ph:minus-circle",
  active: "ph:play",
  succeeded: "ph:check-circle",
  failed: "ph:x-circle",
};

const STEP_TEXT: Record<WorkflowStepProgressStatus, string> = {
  pending: "Waiting",
  active: "Running",
  succeeded: "Done",
  failed: "Failed",
};

const RUN_TEXT: Record<string, string> = {
  queued: "Queued",
  running: "Running",
  succeeded: "Finished",
  failed: "Failed",
  preview: "Preview",
};

export function WorkflowBuilderRunLog({ doc, state, onClose }: { doc: FlowDoc; state: TestRunState; onClose: () => void }) {
  if (state.phase === "idle") return null;
  const nameOf = (id: string) => doc.nodes.find((node) => node.id === id)?.name ?? id;
  const status = state.phase === "running" || state.phase === "finished" ? state.status : null;
  return (
    <section className="wfb-runlog" aria-label="Test run" aria-live="polite">
      <header className="wfb-runlog__head">
        <span className="wfb-runlog__title">Test run</span>
        {state.phase === "starting" ? <span className="wfb-runlog__status">Starting…</span> : null}
        {status ? (
          <span className="wfb-runlog__status" data-status={status}>
            <span className="wfb-step__dot" aria-hidden="true" /> {RUN_TEXT[status] ?? status}
          </span>
        ) : null}
        <IconButton icon="ph:x" aria-label="Close test run" size="sm" variant="ghost" onClick={onClose} />
      </header>
      {state.phase === "refused" ? (
        <p className="wfb-runlog__message" role="alert" data-tone={state.unavailable ? "warning" : "danger"}>
          <Icon name="ph:warning" aria-hidden /> {state.message}
        </p>
      ) : null}
      {(state.phase === "running" || state.phase === "finished") ? (
        <>
          {state.steps.length && state.markersFound ? (
            <ol className="wfb-runlog__steps">
              {state.steps.map((step) => (
                <li key={step.id} className="wfb-runlog__step" data-status={step.status}>
                  <Icon name={STEP_ICON[step.status]} aria-hidden />
                  <span className="wfb-runlog__step-name">{nameOf(step.id)}</span>
                  <span className="wfb-runlog__step-status">{STEP_TEXT[step.status]}</span>
                  {step.note ? <span className="wfb-runlog__note">{step.note}</span> : null}
                </li>
              ))}
            </ol>
          ) : (
            <p className="wfb-runlog__message">
              {state.phase === "running" ? "Waiting for the first step to report…" : "This run didn’t report step-by-step progress."}
            </p>
          )}
          {state.summary ? <p className="wfb-runlog__message">{state.summary}</p> : null}
        </>
      ) : null}
    </section>
  );
}
