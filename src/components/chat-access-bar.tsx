"use client";

import { useEffect, useRef, useState } from "react";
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
  /** The level being granted; write unless a read was refused (#7104). */
  access?: "read" | "write";
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

function GrantConfirm({ familiarName, projectName, access = "write", busy, onConfirm, onCancel }: GrantConfirmProps) {
  return (
    <div
      className="flex flex-wrap items-center gap-2"
      role="group"
      aria-label={`Confirm ${access} access`}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || busy) return;
        event.stopPropagation();
        onCancel();
      }}
    >
      <span className="min-w-0 flex-1 basis-60 text-[length:var(--text-xs)] text-[var(--text-secondary)]">
        {familiarName} will be able to {access === "read" ? "read" : "change"} files in {projectName} until you change it in Projects. You can undo this.
      </span>
      <Button size="sm" variant="primary" leadingIcon="ph:check-bold" loading={busy} disabled={busy} onClick={onConfirm} autoFocus>
        Confirm {access} access
      </Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

export function ChatAccessBar({
  mode,
  familiarName,
  projectName,
  projectAccess,
  projectPrivateState = false,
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
  onUpdateCoven,
}: {
  mode: "read" | "full";
  familiarName: string;
  projectName: string | null;
  projectAccess: "read" | "write" | null;
  /** The project's folder holds Cave's private state: no grant is offered (#6451, #7104). */
  projectPrivateState?: boolean;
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
  /** Open Settings → About when Build waits on a Coven update (#7104). */
  onUpdateCoven?: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const explore = mode === "read";
  const undoRef = useRef<HTMLButtonElement>(null);
  const grantTriggerRef = useRef<HTMLButtonElement>(null);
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
  } else if (projectReadOnly && projectPrivateState) {
    // Write can't be given here, so the bar says why and names the way on.
    body = `${projectName} holds Cave’s private state, so it stays read only for ${familiarName}. Pick another project to use Build.`;
  } else if (projectReadOnly) {
    body = `${projectName} is read only for ${familiarName}. Give ${familiarName} write access to ${planReady ? "build the plan" : "use Build here"}.`;
  } else if (planReady) {
    body = `${familiarName} has a plan ready. Build it to let ${familiarName} make the changes.`;
  } else {
    body = `${familiarName} can read files but can't change them.`;
  }

  return (
    <section
      aria-label="Chat access"
      data-access-bar={explore ? "explore" : "granted"}
      className="cave-chat-access-bar mb-1.5 rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 py-2"
    >
      <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2">
        {explore ? (
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-base)]/50 px-1.5 py-0.5 font-mono text-[length:var(--text-2xs)] text-[var(--text-secondary)]">
            <Icon name="ph:eye" width={11} aria-hidden />
            Explore · read only
          </span>
        ) : (
          <Icon name="ph:check-circle" width={13} aria-hidden className="shrink-0 text-[var(--accent-presence)]" />
        )}
        <span role="status" className="min-w-0 flex-1 basis-56 text-[length:var(--text-xs)] text-[var(--text-secondary)]">
          {body}
        </span>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {explore && buildBlocked && buildAccess?.available === false && buildAccess.fix === "update-coven" && onUpdateCoven ? (
            <Button size="sm" variant="secondary" leadingIcon="ph:download-simple" onClick={onUpdateCoven}>
              Update Coven
            </Button>
          ) : null}
          {explore && !buildBlocked && projectReadOnly && !projectPrivateState && onGrantWrite ? (
            <Button
              ref={grantTriggerRef}
              size="sm"
              variant="secondary"
              leadingIcon="ph:key"
              aria-expanded={confirming}
              disabled={busy}
              onClick={() => setConfirming(true)}
            >
              Give write access…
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
        {confirming && projectName && onGrantWrite ? (
          <div className="basis-full">
            <GrantConfirm
              familiarName={familiarName}
              projectName={projectName}
              busy={accessBusy}
              onConfirm={() => {
                setConfirming(false);
                onGrantWrite();
              }}
              onCancel={() => {
                setConfirming(false);
                grantTriggerRef.current?.focus();
              }}
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}

/** The error strip's fix row for an access refusal. */
export function AccessFixActions({
  actions,
  familiarName,
  projectName,
  busy,
  onGrantWriteAndRetry,
  onRetryExplore,
  onRetryBuild,
  onOpenProjectAccess,
  grantAccess = "write",
  onContinueWithout,
  onOpenSandboxGuide,
  onUpdateCoven,
}: {
  actions: AccessFixAction[];
  familiarName: string;
  projectName: string | null;
  /** The level the grant gives (#7104). */
  grantAccess?: "read" | "write";
  /** Send one follow-up that carries on without the refused action (#7104). */
  onContinueWithout?: () => void;
  /** Open the guide to Codex's own sandbox setting (#6824). */
  onOpenSandboxGuide?: () => void;
  /** Open Settings → About to update Coven (#7104). */
  onUpdateCoven?: () => void;
  busy: boolean;
  onGrantWriteAndRetry: () => void;
  onRetryExplore: () => void;
  onRetryBuild: () => void;
  onOpenProjectAccess: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const grantTriggerRef = useRef<HTMLButtonElement>(null);
  if (actions.length === 0) return null;
  // The shared Button owns the look (#6618): the first fix is the primary.
  const variant = (index: number) => (index === 0 ? "primary" : "secondary");
  return (
    <div className="flex flex-wrap items-center gap-1.5 px-5 pb-2 text-xs">
      {actions.map((action, index) => {
        switch (action) {
          case "grant-write-retry":
            return projectName ? (
              <Button
                key={action}
                ref={grantTriggerRef}
                size="sm"
                variant={variant(index)}
                leadingIcon="ph:key"
                aria-expanded={confirming}
                disabled={busy}
                onClick={() => setConfirming(true)}
              >
                {`Give ${familiarName} ${grantAccess} access to ${projectName} and retry`}
              </Button>
            ) : null;
          case "retry-explore":
            return (
              <Button key={action} size="sm" variant={variant(index)} leadingIcon="ph:eye" disabled={busy} onClick={onRetryExplore}>
                Use Explore and retry
              </Button>
            );
          case "retry-build":
            return (
              <Button key={action} size="sm" variant={variant(index)} leadingIcon="ph:hammer" disabled={busy} onClick={onRetryBuild}>
                Use Build and retry
              </Button>
            );
          case "open-project-access":
            return (
              <Button key={action} size="sm" variant={variant(index)} leadingIcon="ph:folders-bold" onClick={onOpenProjectAccess}>
                Review project access
              </Button>
            );
          case "continue-without":
            return onContinueWithout ? (
              <Button key={action} size="sm" variant={variant(index)} leadingIcon="ph:arrow-right" disabled={busy} onClick={onContinueWithout}>
                Continue without it
              </Button>
            ) : null;
          case "update-coven":
            return onUpdateCoven ? (
              <Button key={action} size="sm" variant={variant(index)} leadingIcon="ph:download-simple" onClick={onUpdateCoven}>
                Update Coven
              </Button>
            ) : null;
          case "sandbox-guide":
            return onOpenSandboxGuide ? (
              <Button key={action} size="sm" variant={variant(index)} leadingIcon="ph:book-open" onClick={onOpenSandboxGuide}>
                How to change Codex’s sandbox
              </Button>
            ) : null;
          default:
            return null;
        }
      })}
      {confirming && projectName ? (
        <div className="basis-full">
          <GrantConfirm
            familiarName={familiarName}
            projectName={projectName}
            access={grantAccess}
            busy={busy}
            onConfirm={() => {
              setConfirming(false);
              onGrantWriteAndRetry();
            }}
            onCancel={() => {
              setConfirming(false);
              grantTriggerRef.current?.focus();
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
