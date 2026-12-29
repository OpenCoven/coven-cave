"use client";

import "@/styles/handoff-send-dialog.css";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Disclosure, DisclosureSection, disclosureCount } from "@/components/ui/disclosure";
import { Modal } from "@/components/ui/modal";
import { StandardSelect } from "@/components/ui/select";
import { Icon } from "@/lib/icon";
import {
  AGENTS_NEW_CHAT_RESULT_EVENT,
  requestAgentsNewChat,
  type AgentsNewChatResult,
} from "@/lib/agents-new-chat";
import type { CaveProject } from "@/lib/cave-projects-types";
import {
  buildHandoffBrief,
  HANDOFF_BRIEF_MAX_CHARS,
  handoffReadiness,
} from "@/lib/handoff-document";
import type { HandoffDelivery } from "@/lib/handoff-deliveries";
import type { HandoffDeliveryContextValue } from "@/lib/handoff-delivery-context";
import { fetchProjectsFromCache } from "@/lib/use-projects-cache";

/** How long to wait for Chat to confirm the new conversation started. */
const LAUNCH_CONFIRM_MS = 30_000;

type ProjectsState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; projects: CaveProject[] }
  | { status: "error"; error: string };

function sameRoot(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return a.replace(/\/+$/, "") === b.replace(/\/+$/, "");
}

function familiarName(familiar: { id: string; display_name?: string; name?: string }): string {
  return familiar.display_name?.trim() || familiar.name?.trim() || familiar.id;
}

const sentAtFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export function formatHandoffSentAt(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : sentAtFormat.format(at);
}

export type HandoffSendDialogProps = {
  title: string;
  markdown: string;
  digest: string;
  deliveries: readonly HandoffDelivery[];
  context: HandoffDeliveryContextValue;
  onClose: () => void;
  onSent: (delivery: HandoffDelivery) => void;
};

/**
 * Review-then-send for a familiar handoff: pick the receiving familiar and a
 * project it can use, read the exact message it will get, then start its chat
 * through the same verified launch path as every other new chat. The dialog
 * stays open until Chat confirms the conversation started, so a refused
 * launch is reported here instead of being recorded as sent.
 */
export function HandoffSendDialog({
  title,
  markdown,
  digest,
  deliveries,
  context,
  onClose,
  onSent,
}: HandoffSendDialogProps) {
  const destinations = useMemo(
    () =>
      context.familiars
        .filter((familiar) => familiar.id !== context.sourceFamiliar?.id)
        .map((familiar) => ({ id: familiar.id, name: familiarName(familiar), role: familiar.role })),
    [context.familiars, context.sourceFamiliar?.id],
  );
  const [familiarId, setFamiliarId] = useState<string>(destinations[0]?.id ?? "");
  const [projectsState, setProjectsState] = useState<ProjectsState>({ status: "idle" });
  const [projectRoot, setProjectRoot] = useState<string>("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const pendingRequestRef = useRef<string | null>(null);
  const descriptionId = useId();
  const familiarFieldId = useId();
  const projectFieldId = useId();

  const destination = destinations.find((entry) => entry.id === familiarId) ?? null;

  useEffect(() => {
    if (!familiarId) return;
    let cancelled = false;
    setProjectsState({ status: "loading" });
    setError(null);
    // Force a fresh, familiar-scoped read: another familiar's grants prove
    // nothing about this one.
    fetchProjectsFromCache(familiarId, { force: true })
      .then((payload) => {
        if (cancelled) return;
        if (payload.ok === false || !Array.isArray(payload.projects)) {
          setProjectsState({ status: "error", error: payload.error ?? "Project access is unavailable. Try again." });
          return;
        }
        const usable = payload.projects.filter((project) => project.access !== undefined);
        setProjectsState({ status: "ready", projects: usable });
        setProjectRoot((current) => {
          if (usable.some((project) => sameRoot(project.root, current))) return current;
          return usable.find((project) => sameRoot(project.root, context.projectRoot))?.root ?? usable[0]?.root ?? "";
        });
      })
      .catch(() => {
        if (!cancelled) setProjectsState({ status: "error", error: "Project access is unavailable. Try again." });
      });
    return () => {
      cancelled = true;
    };
  }, [familiarId, context.projectRoot]);

  const projects = projectsState.status === "ready" ? projectsState.projects : [];
  const project = projects.find((entry) => sameRoot(entry.root, projectRoot)) ?? null;
  const brief = useMemo(
    () =>
      buildHandoffBrief({
        title,
        markdown,
        sourceFamiliarName: context.sourceFamiliar?.name ?? null,
        projectName: project?.name ?? null,
      }),
    [title, markdown, context.sourceFamiliar?.name, project?.name],
  );
  const readiness = useMemo(() => handoffReadiness(markdown), [markdown]);
  const tooLong = brief.length > HANDOFF_BRIEF_MAX_CHARS;
  const priorSend = destination && project
    ? [...deliveries].reverse().find((entry) => entry.familiarId === destination.id && sameRoot(entry.projectRoot, project.root))
    : undefined;
  // The server delivers a handoff to a familiar and project once (#6630). An
  // older note on this device never knew its chat, so that one can still go.
  const delivered = priorSend && priorSend.sessionId !== undefined ? priorSend : undefined;
  const canSend = Boolean(context.canSend && destination && project && !tooLong && !sending && !delivered);

  // Settle on Chat's answer for this exact request.
  useEffect(() => {
    if (!sending) return;
    const onResult = (event: Event) => {
      const detail = (event as CustomEvent<AgentsNewChatResult>).detail;
      if (!detail || detail.requestId !== pendingRequestRef.current) return;
      pendingRequestRef.current = null;
      setSending(false);
      if (!detail.ok) {
        setError(detail.error);
        setStatus(`Not sent. ${detail.error}`);
        return;
      }
      if (!destination || !project) return;
      const delivery: HandoffDelivery = {
        familiarId: destination.id,
        familiarName: destination.name,
        projectRoot: project.root,
        projectName: project.name,
        sentAt: new Date().toISOString(),
      };
      onSent(delivery);
    };
    const timer = window.setTimeout(() => {
      if (!pendingRequestRef.current) return;
      pendingRequestRef.current = null;
      setSending(false);
      const message = "Chat didn't confirm the new conversation. Check Chat before sending again.";
      setError(message);
      setStatus(message);
    }, LAUNCH_CONFIRM_MS);
    window.addEventListener(AGENTS_NEW_CHAT_RESULT_EVENT, onResult);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(AGENTS_NEW_CHAT_RESULT_EVENT, onResult);
    };
  }, [sending, destination, project, onSent]);

  const send = () => {
    if (!canSend || !destination || !project) return;
    const requestId = `handoff-${digest}-${Date.now().toString(36)}`;
    pendingRequestRef.current = requestId;
    setError(null);
    setSending(true);
    setStatus(`Starting a chat with ${destination.name}…`);
    const result = requestAgentsNewChat({
      requestId,
      familiarId: destination.id,
      projectRoot: project.root,
      sourceSessionId: null,
      initialPrompt: brief,
      handoffDigest: digest,
    });
    if (!result.ok) {
      pendingRequestRef.current = null;
      setSending(false);
      setError(result.error);
      setStatus(`Not sent. ${result.error}`);
    }
  };

  const sentTo = priorSend
    ? `${priorSend.familiarName} in ${project?.name ?? priorSend.projectName} on ${formatHandoffSentAt(priorSend.sentAt)}`
    : "";
  const openDelivered = (sessionId: string) => {
    onClose();
    window.dispatchEvent(new CustomEvent("cave:agents-open-session", {
      detail: { sessionId, familiarId: destination?.id ?? null },
    }));
  };

  const familiarOptions = destinations.map((entry) => ({
    value: entry.id,
    label: entry.name,
    detail: entry.role || undefined,
  }));
  const projectOptions = projects.map((entry) => ({
    value: entry.root,
    label: entry.name,
    detail: entry.access === "read" ? "Read only" : entry.access === "write" ? "Can edit" : undefined,
  }));

  return (
    <Modal
      open
      onClose={() => {
        if (!sending) onClose();
      }}
      title="Send handoff to a familiar"
      ariaDescribedBy={descriptionId}
      dismissOnBackdrop={!sending}
      dismissOnEscape={!sending}
      footerActions={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={sending}>
            Cancel
          </Button>
          {delivered?.sessionId ? (
            <Button type="button" variant="primary" onClick={() => openDelivered(delivered.sessionId!)}>
              <Icon name="ph:arrow-square-out" width={14} aria-hidden />
              Open chat with {delivered.familiarName}
            </Button>
          ) : (
            <Button type="button" variant="primary" onClick={send} disabled={!canSend} aria-describedby={descriptionId}>
              <Icon name="ph:paper-plane-tilt" width={14} aria-hidden />
              {sending
                ? "Starting chat…"
                : priorSend && !delivered
                  ? `Send again to ${destination?.name ?? "familiar"}`
                  : `Send to ${destination?.name ?? "familiar"}`}
            </Button>
          )}
        </>
      }
    >
      <div className="handoff-send">
        <p id={descriptionId} className="handoff-send__lede">
          {delivered
            ? "To pass this handoff on, choose another familiar or project."
            : destination && project
            ? `Cave opens a new chat with ${destination.name} in ${project.name} and sends the message below. ${destination.name} starts on it right away and replies with a receipt.`
            : "Choose who picks this up and where they work. They get the whole handoff as one message and start on it right away."}
        </p>

        <div className="handoff-send__doc">
          <span className="handoff-send__doc-icon" aria-hidden>
            <Icon name="ph:file-text-bold" width={16} />
          </span>
          <span className="handoff-send__doc-text">
            <span className="handoff-send__eyebrow">Handoff</span>
            <strong>{title}</strong>
          </span>
          {context.sourceFamiliar ? (
            <span className="handoff-send__from">From {context.sourceFamiliar.name}</span>
          ) : null}
        </div>

        {destinations.length === 0 ? (
          <p className="handoff-send__notice" role="status">
            There is no other familiar to send this to yet. Add one in Familiars.
          </p>
        ) : (
          <div className="handoff-send__fields">
            <div className="handoff-send__field">
              <label className="handoff-send__label" htmlFor={familiarFieldId}>Familiar</label>
              <StandardSelect
                id={familiarFieldId}
                label="Familiar"
                value={familiarId}
                onChange={(value) => setFamiliarId(value)}
                options={familiarOptions}
                disabled={sending}
              />
            </div>
            <div className="handoff-send__field">
              <label className="handoff-send__label" htmlFor={projectFieldId}>Project</label>
              {projectsState.status === "loading" ? (
                <p className="handoff-send__hint" role="status">Checking {destination?.name ?? "the familiar"}&rsquo;s project access…</p>
              ) : projectsState.status === "error" ? (
                <p className="handoff-send__hint handoff-send__hint--error" role="alert">{projectsState.error}</p>
              ) : projects.length === 0 ? (
                <p className="handoff-send__hint" role="status">
                  {destination?.name ?? "This familiar"} can&rsquo;t use any project yet. Grant access in Projects, then try again.
                </p>
              ) : (
                <StandardSelect
                  id={projectFieldId}
                  label="Project"
                  value={projectRoot}
                  onChange={(value) => setProjectRoot(value)}
                  options={projectOptions}
                  disabled={sending}
                />
              )}
            </div>
          </div>
        )}

        {!readiness.ready ? (
          <p className="handoff-send__notice" data-tone="caution">
            <Icon name="ph:info" width={14} aria-hidden />
            <span>
              This handoff has no {readiness.missingRequired.map((section) => section.label).join(" or ")} section.
              You can still send it; the familiar will be asked to say what is missing.
            </span>
          </p>
        ) : null}

        {priorSend ? (
          <p className="handoff-send__notice" data-tone="caution">
            <Icon name="ph:clock-counter-clockwise" width={14} aria-hidden />
            <span>
              {delivered?.sessionId === null
                ? `Already sent to ${sentTo}, and that chat was deleted. The same handoff is only sent once.`
                : `Already sent to ${sentTo}. ${delivered ? "The same handoff is only sent once." : "Sending again starts a second chat."}`}
            </span>
          </p>
        ) : null}

        <Disclosure
          className="handoff-send__message"
          summary="Exact message"
          preview={`${disclosureCount(brief.split("\n").length, "line")} · ${brief.length.toLocaleString()} characters`}
        >
          <DisclosureSection>
            <pre tabIndex={0} aria-label="Exact message the familiar receives">{brief}</pre>
          </DisclosureSection>
        </Disclosure>

        {tooLong ? (
          <p className="handoff-send__hint handoff-send__hint--error" role="alert">
            This message is {brief.length.toLocaleString()} characters; a chat message can hold {HANDOFF_BRIEF_MAX_CHARS.toLocaleString()}.
            Shorten the handoff, or download it and attach the file instead.
          </p>
        ) : null}

        {error ? (
          <p className="handoff-send__hint handoff-send__hint--error" role="alert">{error}</p>
        ) : null}
        <span className="sr-only" aria-live="polite">{status}</span>
      </div>
    </Modal>
  );
}
