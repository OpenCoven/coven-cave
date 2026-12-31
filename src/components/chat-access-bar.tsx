"use client";

import "@/styles/chat-access-bar.css";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Icon, type IconName } from "@/lib/icon";
import type { AccessFixAction, ChatBuildAccess, ChatGrantUndo } from "@/lib/chat-access-escape";

/**
 * In-place access controls for one chat (#6445).
 *
 * `ChatAccessBar` sits above the composer while the chat is in Explore (or
 * just after a grant made here, to offer Undo). `AccessFixButtons` and
 * `AccessFixQuestion` are the failure card's fixes for access refusals. Every
 * action is a deliberate press; granting asks first and names what changes.
 */

/** What confirming Build does besides the switch, said before it happens (#7104). */
const BUILD_CONFIRM_THEN = {
  switch: "Nothing is sent yet.",
  retry: "Confirming also sends your message again.",
  plan: "Confirming also asks {name} to build the plan.",
} as const;

/** Escape cancels, and a held key can't confirm what it just opened. */
function confirmKeys(busy: boolean, onCancel: () => void) {
  return (event: KeyboardEvent) => {
    if (event.repeat && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      return;
    }
    if (event.key !== "Escape" || busy) return;
    event.stopPropagation();
    onCancel();
  };
}

/** Icon, title, text and actions: the bar and both questions share it (#6715). */
function AccessRow({ icon, title, children, actions }: { icon: IconName; title: string; children: ReactNode; actions: ReactNode }) {
  return (
    <>
      <span className="chat-access-symbol" aria-hidden>
        <Icon name={icon} width="var(--icon-md)" />
      </span>
      <div className="chat-access-copy">
        <div className="chat-access-title">{title}</div>
        {children}
      </div>
      <div className="chat-access-actions">{actions}</div>
    </>
  );
}

const BUILD_CONFIRM_TITLE = {
  switch: "Switch this chat to Build?",
  retry: "Switch this chat to Build and send again?",
  plan: "Let {name} build the plan?",
} as const;

/** Before a chat switches to Build: the lasting permission, and whether it sends. */
function BuildConfirm({ familiarName, projectName, reachNote, then, busy, onConfirm, onCancel }: {
  familiarName: string;
  projectName: string | null;
  reachNote: string | null;
  then: keyof typeof BUILD_CONFIRM_THEN;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="chat-access-row" role="group" aria-label="Confirm Build" onKeyDown={confirmKeys(busy, onCancel)}>
      <AccessRow
        icon="ph:hammer"
        title={BUILD_CONFIRM_TITLE[then].replace("{name}", familiarName)}
        actions={
          <>
            <Button size="sm" variant="primary" leadingIcon="ph:check-bold" disabled={busy} onClick={onConfirm} autoFocus>
              {then === "switch" ? "Confirm Build" : "Confirm Build and send"}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
              Cancel
            </Button>
          </>
        }
      >
        <p className="chat-access-text">
          <b>{familiarName}</b> will be able to change files in <b>{projectName ?? "this chat’s project"}</b>, and in any other project where {familiarName} has write access.
          {reachNote ? ` ${reachNote}` : null} This chat stays in Build until you change it. {BUILD_CONFIRM_THEN[then].replace("{name}", familiarName)}
        </p>
      </AccessRow>
    </div>
  );
}

type GrantConfirmProps = {
  familiarName: string;
  projectName: string;
  /** The level being granted; write unless a read was refused (#7104). */
  access?: "read" | "write";
  /** The chat is in Explore, so a write grant also switches it to Build (#7104). */
  switchesToBuild: boolean;
  /** Confirming sends the refused message again (#7104). */
  retries: boolean;
  reachNote: string | null;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

function GrantConfirm({ familiarName, projectName, access = "write", switchesToBuild, retries, reachNote, busy, onConfirm, onCancel }: GrantConfirmProps) {
  return (
    <div className="chat-access-row" role="group" aria-label={`Confirm ${access} access`} onKeyDown={confirmKeys(busy, onCancel)}>
      <AccessRow
        icon="ph:key"
        title={`Give ${familiarName} ${access} access?`}
        actions={
          <>
            <Button size="sm" variant="primary" leadingIcon="ph:check-bold" loading={busy} disabled={busy} onClick={onConfirm} autoFocus>
              Confirm {access} access
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
              Cancel
            </Button>
          </>
        }
      >
        <p className="chat-access-text">
          <b>{familiarName}</b> will be able to {access === "read" ? "read" : "change"} files in <b>{projectName}</b> until you change it in Projects. You can undo this.
          {access === "write" && reachNote ? ` ${reachNote}` : null}
          {switchesToBuild ? " This chat also switches to Build." : null}
          {retries ? " Confirming also sends your message again." : null}
        </p>
      </AccessRow>
    </div>
  );
}

export function ChatAccessBar({
  mode,
  familiarName,
  projectName,
  projectAccess,
  projectPrivateState = false,
  buildReachNote = null,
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
  /** Said before Build when Cave can't hold the runtime to its projects (#7104). */
  buildReachNote?: string | null;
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
  const [confirming, setConfirming] = useState<"grant" | "switch" | "plan" | null>(null);
  const explore = mode === "read";
  const buildTriggerRef = useRef<HTMLButtonElement>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  const grantTriggerRef = useRef<HTMLButtonElement>(null);
  // The question takes the bar's place, so Cancel returns focus once the button
  // that opened it is back.
  const cancelledRef = useRef(false);
  const cancel = () => {
    cancelledRef.current = true;
    setConfirming(null);
  };
  useLayoutEffect(() => {
    if (confirming || !cancelledRef.current) return;
    cancelledRef.current = false;
    (grantTriggerRef.current ?? buildTriggerRef.current)?.focus();
  }, [confirming]);
  useEffect(() => {
    // What it described has changed: the mode, the project or the plan (#7104).
    setConfirming(null);
  }, [explore, projectName, projectAccess, planReady]);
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
      className="cave-chat-access-bar"
    >
      {explore && !buildBlocked && (confirming === "switch" || confirming === "plan") ? (
        <BuildConfirm
          familiarName={familiarName}
          projectName={projectName}
          reachNote={buildReachNote}
          then={confirming}
          busy={busy}
          onConfirm={() => {
            setConfirming(null);
            if (confirming === "plan") onBuildPlan();
            else onSwitchToBuild();
          }}
          onCancel={cancel}
        />
      ) : confirming === "grant" && projectName && onGrantWrite ? (
        <GrantConfirm
          familiarName={familiarName}
          projectName={projectName}
          switchesToBuild={explore}
          retries={false}
          reachNote={buildReachNote}
          busy={accessBusy}
          onConfirm={() => {
            setConfirming(null);
            onGrantWrite();
          }}
          onCancel={cancel}
        />
      ) : (
        <div className="chat-access-row">
          <AccessRow
            icon={explore ? "ph:eye" : "ph:check-circle"}
            title={explore ? "Explore · read only" : "Write access given"}
            actions={
              <>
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
                    disabled={busy}
                    onClick={() => setConfirming("grant")}
                  >
                    Give write access…
                  </Button>
                ) : null}
                {explore && !buildBlocked && !projectReadOnly && planReady ? (
                  <Button ref={buildTriggerRef} size="sm" variant="primary" leadingIcon="ph:hammer" disabled={busy} onClick={() => setConfirming("plan")}>
                    Build this plan
                  </Button>
                ) : null}
                {explore && !buildBlocked && !projectReadOnly && !planReady ? (
                  <Button ref={buildTriggerRef} size="sm" variant="secondary" leadingIcon="ph:hammer" disabled={busy} onClick={() => setConfirming("switch")}>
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
              </>
            }
          >
            <p role="status" className="chat-access-text">{body}</p>
          </AccessRow>
        </div>
      )}
    </section>
  );
}

/** What the failure card needs to offer the fixes for an access refusal. */
export type AccessFixProps = {
  actions: AccessFixAction[];
  familiarName: string;
  projectName: string | null;
  /** The level the grant gives (#7104). */
  grantAccess?: "read" | "write";
  /** The chat is in Explore, so a write grant also switches it to Build (#7104). */
  exploring?: boolean;
  /** The chat's own project, which Build would change. */
  buildProjectName?: string | null;
  /** Said before Build when Cave can't hold the runtime to its projects (#7104). */
  buildReachNote?: string | null;
  /** Open the chat's runtime menu, by the pressed button when its chip is folded away (#7104). */
  onChooseRuntime?: (from: HTMLElement) => void;
  onOpenSetup?: () => void;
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
};

/** Which fix is waiting for its answer. A new failure (`seq`) asks again. */
export function useAccessFixQuestion(seq: number) {
  const [asked, setAsked] = useState<{ seq: number; fix: "grant" | "build" } | null>(null);
  const grantTriggerRef = useRef<HTMLButtonElement>(null);
  const buildTriggerRef = useRef<HTMLButtonElement>(null);
  return {
    confirming: asked?.seq === seq ? asked.fix : null,
    setConfirming: (fix: "grant" | "build" | null) => setAsked(fix && { seq, fix }),
    grantTriggerRef,
    buildTriggerRef,
  };
}
type AccessFixQuestionState = ReturnType<typeof useAccessFixQuestion>;

/** The ways on from an access refusal, as buttons for the card's own row. */
export function AccessFixButtons({
  actions,
  familiarName,
  projectName,
  busy,
  onRetryExplore,
  onOpenProjectAccess,
  grantAccess = "write",
  exploring = false,
  onChooseRuntime,
  onOpenSetup,
  onContinueWithout,
  onOpenSandboxGuide,
  onUpdateCoven,
  question: { confirming, setConfirming, grantTriggerRef, buildTriggerRef },
}: AccessFixProps & { question: AccessFixQuestionState }) {
  // The shared Button owns the look (#6618): the first fix is the primary.
  const variant = (index: number) => (index === 0 ? "primary" : "secondary");
  return (
    <>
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
                aria-expanded={confirming === "grant"}
                disabled={busy}
                // A long project name wraps instead of leaving the card.
                className="h-auto max-w-full whitespace-normal text-left"
                onClick={() => setConfirming("grant")}
              >
                {`Give ${familiarName} ${grantAccess} access to ${projectName} and retry${exploring && grantAccess === "write" ? " in Build" : ""}`}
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
              <Button key={action} ref={buildTriggerRef} size="sm" variant={variant(index)} leadingIcon="ph:hammer" aria-expanded={confirming === "build"} disabled={busy} onClick={() => setConfirming("build")}>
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
          case "choose-runtime":
            return onChooseRuntime ? (
              <Button key={action} size="sm" variant={variant(index)} leadingIcon="ph:arrows-left-right" disabled={busy} onClick={(event) => onChooseRuntime(event.currentTarget)}>
                Choose a runtime
              </Button>
            ) : null;
          case "open-setup":
            return onOpenSetup ? (
              <Button key={action} size="sm" variant={variant(index)} leadingIcon="ph:wrench" onClick={onOpenSetup}>
                Open Setup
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
    </>
  );
}

/** The question a grant or Build asks first, below the row that opened it. */
export function AccessFixQuestion({
  actions,
  familiarName,
  projectName,
  busy,
  onGrantWriteAndRetry,
  onRetryBuild,
  grantAccess = "write",
  exploring = false,
  buildProjectName = null,
  buildReachNote = null,
  question: { confirming, setConfirming, grantTriggerRef, buildTriggerRef },
}: AccessFixProps & { question: AccessFixQuestionState }) {
  return (
    <>
      {confirming === "build" && actions.includes("retry-build") ? (
        <div className="chat-access-question">
          <BuildConfirm
            familiarName={familiarName}
            projectName={buildProjectName}
            reachNote={buildReachNote}
            then="retry"
            busy={busy}
            onConfirm={() => {
              setConfirming(null);
              onRetryBuild();
            }}
            onCancel={() => {
              setConfirming(null);
              buildTriggerRef.current?.focus();
            }}
          />
        </div>
      ) : null}
      {confirming === "grant" && projectName && actions.includes("grant-write-retry") ? (
        <div className="chat-access-question">
          <GrantConfirm
            familiarName={familiarName}
            projectName={projectName}
            access={grantAccess}
            switchesToBuild={exploring && grantAccess === "write"}
            retries
            reachNote={buildReachNote}
            busy={busy}
            onConfirm={() => {
              setConfirming(null);
              onGrantWriteAndRetry();
            }}
            onCancel={() => {
              setConfirming(null);
              grantTriggerRef.current?.focus();
            }}
          />
        </div>
      ) : null}
    </>
  );
}
