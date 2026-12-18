"use client";

import { useId } from "react";
import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { Card } from "@opencoven/ui/components/ui/card";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import type { SelfHealRequest } from "@/lib/familiar-heal-requests";
import { Icon, type IconName } from "@/lib/icon";

export const HEAL_ACTION_LABEL: Record<SelfHealRequest["actionKind"], string> = {
  "fix-contract": "Fix contract",
  "write-memory": "Capture memory",
  "request-skill": "Request skill",
  manual: "Review",
};

export const HEAL_ACTION_ICON: Record<SelfHealRequest["actionKind"], IconName> = {
  "fix-contract": "ph:file-text",
  "write-memory": "ph:brain",
  "request-skill": "ph:sparkle",
  manual: "ph:wrench",
};

type Props = {
  request: SelfHealRequest;
  presentation: "strip" | "board";
  onInspect: (request: SelfHealRequest) => void;
  onTrace: (request: SelfHealRequest) => void;
};

export function FamiliarHealCard({ request, presentation, onInspect, onTrace }: Props) {
  const actionId = useId();
  const board = presentation === "board";
  const action = request.suggestedAction || HEAL_ACTION_LABEL[request.actionKind];
  const traceLabel = `Trace ${request.title}`;
  return (
    <Card role={board ? "article" : "listitem"} aria-label={request.title} className={`fa-heal-card fa-heal-card--${request.severity}`}>
      <span className="fa-heal-card__wash" aria-hidden />
      <label className="fa-heal-card__open" htmlFor={actionId} title="Open request details">
        <span className="fa-heal-card__crest" aria-hidden>
          <Icon name={HEAL_ACTION_ICON[request.actionKind]} width={12} />
        </span>
        <span className="fa-heal-card__ident">
          <b className="fa-heal-card__title">{request.title}</b>
          <span className="fa-heal-card__source">{request.source}</span>
        </span>
      </label>
      {board ? (
        <div className="fa-heal-card__evidence">
          <span>Evidence</span>
          <p className="fa-heal-card__detail">{request.detail}</p>
        </div>
      ) : <p className="fa-heal-card__detail">{request.detail}</p>}
      <div className="fa-heal-card__foot">
        <CovenButton
          id={actionId}
          variant="secondary"
          density="compact"
          aria-label={`${action} — ${request.title}`}
          className="fa-heal-card__btn focus-ring"
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            onInspect(request);
          }}
        >
          {board ? <span className="fa-heal-card__next-label">Next step</span> : null}
          <span>{action}</span>
        </CovenButton>
        {request.traceSessionId ? (
          board ? (
            <Button size="sm" variant="secondary" leadingIcon="ph:tree-structure" aria-label={traceLabel} onClick={() => onTrace(request)}>
              Trace source thread
            </Button>
          ) : (
            <IconButton icon="ph:tree-structure" variant="secondary" aria-label={traceLabel} title="Trace source thread" onClick={() => onTrace(request)} />
          )
        ) : board ? (
          <span className="fa-heal-card__trace-note"><Icon name="ph:info" width={12} aria-hidden />No source thread</span>
        ) : null}
      </div>
    </Card>
  );
}
