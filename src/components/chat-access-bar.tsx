"use client";

import "@/styles/chat-access-bar.css";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/lib/icon";
import type { AccessFixAction, ChatBuildAccess, ChatGrantUndo } from "@/lib/chat-access-escape";

/**
 * In-place access controls for one chat (#6445).
 *
 * `ChatAccessBar` sits above the composer while the chat is in Explore (or
 * just after a grant made here, to offer Undo). `AccessFixActions` is the
 * error strip's fix row for access refusals. Every action is a deliberate
 * press; granting asks for confirmation first and names exactly what changes.
 */

type GrantConfirmProps = {
  familiarName: string;
  projectName: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  retry?: boolean;
};

function GrantConfirm({ familiarName, projectName, busy, onConfirm, onCancel, retry = false }: GrantConfirmProps) {
  const descriptionId = useId();
  return (
    <div className="chat-grant-review" role="group" aria-label="Confirm write access" aria-describedby={descriptionId}
      onKeyDown={event => {
        if (event.key !== "Escape" || busy) return;
        event.stopPropagation();
        onCancel();
      }}
    >
      <span className="chat-access-symbol" aria-hidden><Icon name="ph:key" width={16} /></span>
      <div className="chat-access-copy">
        <strong>Allow file edits?</strong>
        <p id={descriptionId}><b>{familiarName}</b> will be able to edit files in <b>{projectName}</b>. {retry && "The previous message will be retried. "}You can undo this.</p>
      </div>
      <div className="chat-access-actions">
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel} autoFocus>Cancel</Button>
        <Button size="sm" variant="primary" loading={busy} disabled={busy} onClick={onConfirm}>
          {retry ? "Allow and retry" : "Allow file edits"}
        </Button>
      </div>
    </div>
  );
}

// Cancel returns to the invoking button after React remounts the summary.
function useGrantReview() {
  const [confirming, setConfirming] = useState(false);
  const grantTriggerRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  useEffect(() => {
    if (!confirming && returnFocus.current) {
      returnFocus.current = false;
      grantTriggerRef.current?.focus();
    }
  }, [confirming]);
  function cancel() {
    returnFocus.current = true;
    setConfirming(false);
  }
  return { confirming, setConfirming, grantTriggerRef, cancel };
}

export function ChatAccessBar({
  mode,
  familiarName,
  projectName,
  projectAccess,
  buildAccess,
  planReady,
  busy,
  accessBusy,
  grantUndo,
  onSwitchToBuild,
  onBuildPlan,
  onGrantWrite,
  onUndoGrant,
  onDismissUndo,
}: {
  mode: "read" | "full";
  familiarName: string;
  projectName: string | null;
  projectAccess: "read" | "write" | null;
  buildAccess: ChatBuildAccess | null;
  planReady: boolean;
  /** A turn or an access change is running: Build actions wait. */
  busy: boolean;
  /** An access change is running: Undo and Confirm wait (a running turn doesn't block Undo). */
  accessBusy: boolean;
  grantUndo: ChatGrantUndo | null;
  onSwitchToBuild: () => void;
  onBuildPlan: () => void;
  /** Present when a registered project can name the grant. */
  onGrantWrite?: () => void;
  onUndoGrant: () => void;
  onDismissUndo: () => void;
}) {
  const { confirming, setConfirming, grantTriggerRef, cancel } = useGrantReview();
  const explore = mode === "read";
  const undoRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!explore) setConfirming(false);
  }, [explore]);
  // A confirmed grant unmounts the button that had focus. Hand focus to Undo,
  // the next useful control, but only when focus was actually lost.
  useEffect(() => {
    if (!grantUndo || typeof document === "undefined") return;
    const active = document.activeElement;
    if (!active || active === document.body) undoRef.current?.focus();
  }, [grantUndo]);
  if (!explore && !grantUndo) return null;

  const buildBlocked = buildAccess?.available === false ? buildAccess.message : null;
  const projectReadOnly = projectAccess === "read" && projectName !== null;

  let body: string;
  // A plan made before the grant is still waiting: the grant sends nothing.
  const planAfterGrant = !explore && Boolean(grantUndo) && !buildBlocked && planReady;
  if (!explore && grantUndo) {
    body = `${grantUndo.familiarName} can now change files in ${grantUndo.projectName}.${planAfterGrant ? " The plan is ready to build." : ""}`;
  } else if (buildBlocked) {
    body = `Build isn't available here: ${buildBlocked}`;
  } else if (projectReadOnly) {
    body = `${familiarName} can view files in ${projectName}.${planReady ? " Allow edits to build the plan." : ""}`;
  } else if (planReady) {
    body = `${familiarName} has a plan ready. Build it to let ${familiarName} make the changes.`;
  } else {
    body = `${familiarName} can read files but can't change them.`;
  }

  return (
    <section
      aria-label="Chat access"
      data-access-bar={explore ? "explore" : "granted"}
      className="cave-chat-access-bar"
    >
      {confirming && explore && !buildBlocked && projectReadOnly && onGrantWrite ? (
        <GrantConfirm familiarName={familiarName} projectName={projectName} busy={busy}
          onConfirm={() => { setConfirming(false); onGrantWrite(); }} onCancel={cancel} />
      ) : <div className="chat-access-summary">
        <span className="chat-access-symbol" aria-hidden><Icon name={explore ? "ph:eye" : "ph:check-circle"} width={16} /></span>
        <div className="chat-access-copy">
          <strong>{explore ? "Explore · read only" : "Write access granted"}</strong>
          <p role="status">{body}</p>
        </div>
        <div className="chat-access-actions">
          {explore && !buildBlocked && projectReadOnly && onGrantWrite ? (
            <Button
              ref={grantTriggerRef}
              size="sm"
              variant="secondary"
              leadingIcon="ph:key"
              disabled={busy}
              onClick={() => setConfirming(true)}
            >
              Review access
            </Button>
          ) : null}
          {explore && !buildBlocked && !projectReadOnly && planReady ? (
            <Button size="sm" variant="primary" leadingIcon="ph:hammer" disabled={busy} onClick={onBuildPlan}>
              Build this plan
            </Button>
          ) : null}
          {explore && !buildBlocked && !projectReadOnly && !planReady ? (
            <Button size="sm" variant="secondary" leadingIcon="ph:hammer" disabled={busy} onClick={onSwitchToBuild}>
              Switch to Build
            </Button>
          ) : null}
          {!explore && grantUndo && !buildBlocked && planReady ? (
            <Button size="sm" variant="primary" leadingIcon="ph:hammer" disabled={busy} onClick={onBuildPlan}>
              Build this plan
            </Button>
          ) : null}
          {!explore && grantUndo ? (
            <>
              <Button ref={undoRef} size="sm" variant="secondary" leadingIcon="ph:arrow-counter-clockwise" loading={accessBusy} disabled={accessBusy} onClick={onUndoGrant}>
                Undo write access
              </Button>
              <Button size="sm" variant="ghost" aria-label="Dismiss access change" disabled={accessBusy} onClick={onDismissUndo}>
                <Icon name="ph:x-bold" width={11} aria-hidden />
              </Button>
            </>
          ) : null}
        </div>
      </div>}
    </section>
  );
}

/** The error strip's fix row for an access refusal. */
export function AccessFixActions({
  actions,
  familiarName,
  projectName,
  busy,
  buttonClassName,
  primaryClassName,
  onGrantWriteAndRetry,
  onRetryExplore,
  onRetryBuild,
  onOpenProjectAccess,
}: {
  actions: AccessFixAction[];
  familiarName: string;
  projectName: string | null;
  busy: boolean;
  buttonClassName: string;
  primaryClassName: string;
  onGrantWriteAndRetry: () => void;
  onRetryExplore: () => void;
  onRetryBuild: () => void;
  onOpenProjectAccess: () => void;
}) {
  const { confirming, setConfirming, grantTriggerRef, cancel } = useGrantReview();
  if (actions.length === 0) return null;
  if (confirming && projectName && actions.includes("grant-write-retry")) {
    return <div className="chat-access-retry-review"><GrantConfirm retry familiarName={familiarName} projectName={projectName}
      busy={busy} onConfirm={() => { setConfirming(false); onGrantWriteAndRetry(); }} onCancel={cancel} /></div>;
  }
  const className = (index: number) => (index === 0 ? primaryClassName : buttonClassName);
  return (
    <div className="flex flex-wrap items-center gap-1.5 px-5 pb-2 text-xs">
      {actions.map((action, index) => {
        switch (action) {
          case "grant-write-retry":
            return projectName ? (
              <button
                key={action}
                ref={grantTriggerRef}
                type="button"
                className={className(index)}
                disabled={busy}
                onClick={() => setConfirming(true)}
              >
                <Icon name="ph:key" width={11} aria-hidden />
                {`Give ${familiarName} write access to ${projectName} and retry`}
              </button>
            ) : null;
          case "retry-explore":
            return (
              <button key={action} type="button" className={className(index)} disabled={busy} onClick={onRetryExplore}>
                <Icon name="ph:eye" width={11} aria-hidden />
                Use Explore and retry
              </button>
            );
          case "retry-build":
            return (
              <button key={action} type="button" className={className(index)} disabled={busy} onClick={onRetryBuild}>
                <Icon name="ph:hammer" width={11} aria-hidden />
                Use Build and retry
              </button>
            );
          case "open-project-access":
            return (
              <button key={action} type="button" className={className(index)} onClick={onOpenProjectAccess}>
                <Icon name="ph:folders-bold" width={11} aria-hidden />
                Review project access
              </button>
            );
          default:
            return null;
        }
      })}
    </div>
  );
}
