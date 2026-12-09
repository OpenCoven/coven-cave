"use client";

/**
 * chart-room-decisions — what is owed by the operator.
 *
 * A decision here is a real card flagged `needsHuman`. The board records that
 * a card is waiting on a person; it does not record a framed question with
 * options, tradeoffs and a recommendation — so the ledger shows the real thing:
 * the card, what it says, how long it has waited, and the work stacked behind
 * it. Where a card carries no framing, the ledger says so rather than inventing
 * one.
 *
 * Review opens the Board inspector for the selected task.
 */

import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import type { CSSProperties } from "react";
import { Icon } from "@/lib/icon";
import { relativeTime } from "@/lib/relative-time";
import { ChartDot, DecisionEvidence } from "./chart-room-parts";
import { SurfaceEmpty } from "./surface-room";
import { stageName, type ChartDecision } from "./chart-room-model";

export function ChartRoomDecisions({
  decisions,
  openId,
  projectColor,
  projectName,
  ownerName,
  onToggle,
  onReview,
  onReveal,
  onOpenStep,
  scopeLabel,
}: {
  decisions: readonly ChartDecision[];
  openId: string | null;
  projectColor: (id: string | null) => string | null;
  ownerName: (id: string | null) => string;
  projectName: (id: string | null) => string;
  onToggle: (id: string) => void;
  onReview: (id: string) => void;
  onReveal: (id: string) => void;
  onOpenStep: (id: string) => void;
  scopeLabel: string;
}) {
  if (decisions.length === 0) {
    return (
      <SurfaceEmpty
        iconName="ph:check-circle"
        title={
          scopeLabel === "All projects"
            ? "Nothing owed. The flow is yours to run."
            : `No decisions owed in ${scopeLabel}.`
        }
        hint="A card flagged as needing a human lands here."
      />
    );
  }

  return (
    <div className="cr-ledger">
      <p className="cr-ledger__summary">
        <Icon name="ph:scales" width={13} height={13} aria-hidden />
        <span>
          {decisions.length} owed — {decisions[0]?.question}
        </span>
      </p>
      <ul className="cr-ledger__rail">
        {decisions.map((decision) => {
          const isOpen = openId === decision.stepId;
          return (
            <li key={decision.stepId} className="cr-decision" data-open={isOpen}>
              <button data-disclosure-trigger="verb"
                type="button"
                className="cr-decision__toggle focus-ring-inset"
                aria-expanded={isOpen}
                onClick={() => onToggle(decision.stepId)}
              >
                <span className="cr-node__top">
                  <Icon name="ph:scales" width={12} height={12} aria-hidden />
                  <ChartDot color={projectColor(decision.project)} />
                  <span className="cr-mono">{projectName(decision.project)}</span>
                  <span className="cr-lens__spacer" />
                  <span className="cr-decision__age">
                    <Icon name="ph:clock" width={9} height={9} aria-hidden />
                    updated {relativeTime(decision.updatedAt)}
                  </span>

                </span>
                <span className="cr-decision__question">{decision.question}</span>
              </button>

              {isOpen ? (
                <div data-disclosure-content="" className="cr-decision__body">
                  {decision.framing ? (
                    <p className="cr-decision__framing">
                      <Icon name="ph:note" width={11} height={11} aria-hidden />
                      <span>{decision.framing}</span>
                    </p>
                  ) : (
                    <p className="cr-decision__framing">
                      <Icon name="ph:note" width={11} height={11} aria-hidden />
                      <span>
                        No decision notes recorded.
                      </span>
                    </p>
                  )}

                  <DecisionEvidence decision={decision} ownerName={ownerName} />
                  <div className="cr-decision__blocking">
                    <span className="cr-eyebrow">
                      {decision.blocking.length === 0
                        ? "No open tasks waiting directly on this step"
                        : `${decision.blocking.length} open task${decision.blocking.length > 1 ? "s" : ""} waiting directly on this step`}
                    </span>
                    {decision.blocking.map((step) => (
                      <button
                        key={step.id}
                        type="button"
                        className="cr-decision__blocking-row focus-ring"
                        style={
                          projectColor(step.project)
                            ? ({ "--cr-dot": projectColor(step.project) as string } as CSSProperties)
                            : undefined
                        }
                        onClick={() => onOpenStep(step.id)}
                      >
                        <ChartDot color={projectColor(step.project)} />
                        <span className="cr-chain__title">{step.title}</span>
                        <span className="cr-eyebrow">{stageName(step.stage)}</span>
                      </button>
                    ))}
                  </div>

                  <div className="cr-decision__foot">
                    <CovenButton
                      variant="primary"
                      density="compact"
                      type="button"
                      className="cr-btn--primary focus-ring"
                      onClick={() => onReview(decision.stepId)}
                    >
                      <Icon name="ph:check" width={10} height={10} aria-hidden />
                      Review in Board
                    </CovenButton>
                    <CovenButton variant="outline" density="compact" type="button" className="focus-ring" onClick={() => onOpenStep(decision.stepId)}>
                      Open the card
                    </CovenButton>
                    <span className="cr-lens__spacer" />
                    <CovenButton
                      variant="ghost"
                      density="compact"
                      type="button"
                      className="focus-ring"
                      onClick={() => onReveal(decision.stepId)}
                    >
                      Show in graph <Icon name="ph:arrow-up-right" width={9} height={9} aria-hidden />
                    </CovenButton>
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
