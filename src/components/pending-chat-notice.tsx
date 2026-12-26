"use client";

import { FamiliarAvatar } from "@/components/familiar-avatar";
import { Button } from "@/components/ui/button";
import { FloatingNotice, splitNoticeHeadline } from "@/components/ui/floating-notice";
import type { AgentsNewChatRequest } from "@/lib/agents-new-chat";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import { Icon } from "@/lib/icon";

/** The problem a chat reports when it is waiting for someone to choose its
 *  familiar. Not a failure: the notice asks rather than warns. */
export const PENDING_CHAT_NEEDS_FAMILIAR = "Choose a familiar to start this chat.";

/**
 * Whether setting this chat aside would lose anything: words the person wrote
 * for it, or a caller waiting on its result. A bare New Chat carries neither,
 * so cancelling its familiar choice simply closes it.
 */
export function pendingChatCarriesWork(request: AgentsNewChatRequest): boolean {
  return Boolean(request.initialPrompt?.trim() || request.initialDraft?.trim() || request.requestId);
}

export type SavedChatDefault = { familiarId: string; projectRoot: string; projectName: string };

type Props = {
  request: AgentsNewChatRequest;
  problem: string;
  familiars: ResolvedFamiliar[];
  projects: ReadonlyArray<{ root: string; name: string }>;
  /** The saved defaults, when they are ready to start a chat. */
  savedDefault: SavedChatDefault | null;
  onRetry: () => void;
  onUseSavedDefault: () => void;
  onEditDefaults: () => void;
  onDiscard: () => void;
};

const folderName = (root: string) => root.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || root;

/**
 * A chat that could not start yet, and the ways forward. The headline says
 * what it is waiting for in plain words; the first action fixes that; the
 * chips name the familiar and project it was asked for.
 */
export function PendingChatNotice({
  request,
  problem,
  familiars,
  projects,
  savedDefault,
  onRetry,
  onUseSavedDefault,
  onEditDefaults,
  onDiscard,
}: Props) {
  const needsFamiliar = problem === PENDING_CHAT_NEEDS_FAMILIAR;
  const familiar = request.familiarId ? familiars.find((item) => item.id === request.familiarId) : undefined;
  const projectRoot = request.projectRoot ?? null;
  const projectName = projectRoot
    ? projects.find((project) => project.root === projectRoot)?.name ?? folderName(projectRoot)
    : null;
  const savedFamiliar = savedDefault ? familiars.find((item) => item.id === savedDefault.familiarId) : undefined;
  // Offer the saved defaults only when they would change something.
  const savedChoice = savedDefault && savedFamiliar
    && (savedDefault.familiarId !== request.familiarId || savedDefault.projectRoot !== projectRoot)
    ? `Use ${savedFamiliar.display_name} in ${savedDefault.projectName}`
    : null;
  const brief = request.initialPrompt?.trim() || request.initialDraft?.trim() || "";
  const { headline, detail } = needsFamiliar
    ? {
      headline: "Who should take this chat?",
      detail: brief ? "Choose a familiar and the chat starts with your message." : "Choose a familiar to start it.",
    }
    : splitNoticeHeadline(problem);

  return (
    <FloatingNotice
      label="Chat waiting to start"
      tone={needsFamiliar ? "info" : "warning"}
      title={headline}
      actions={
        <>
          <Button variant="primary" size="sm" leadingIcon={needsFamiliar ? "ph:users-three" : "ph:arrow-clockwise"} onClick={onRetry}>
            {needsFamiliar ? "Choose familiar" : "Try again"}
          </Button>
          {savedChoice ? (
            <Button
              variant="secondary"
              size="sm"
              title="Start this chat with your saved familiar and project instead."
              onClick={onUseSavedDefault}
            >
              {savedChoice}
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" leadingIcon="ph:sliders-horizontal" onClick={onEditDefaults}>Edit defaults</Button>
          <Button variant="danger-ghost" size="sm" data-placement="end" aria-label="Discard this chat" onClick={onDiscard}>Discard</Button>
        </>
      }
    >
      {detail ? <p>{detail}</p> : null}
      {request.familiarId || projectRoot ? (
        <ul className="floating-notice__facts" aria-label="This chat">
          {request.familiarId ? (
            <li>
              {familiar ? <FamiliarAvatar familiar={familiar} size="sm" /> : <Icon name="ph:user-circle" width={12} aria-hidden />}
              <span className="sr-only">Familiar:</span>
              {familiar?.display_name ?? request.familiarId}
            </li>
          ) : null}
          {projectRoot ? (
            <li title={projectRoot}>
              <Icon name="ph:folder-open" width={12} aria-hidden />
              <span className="sr-only">Project:</span>
              <span className="floating-notice__fact-text">{projectName}</span>
            </li>
          ) : null}
        </ul>
      ) : null}
      {brief ? <p className="floating-notice__quote">{brief}</p> : null}
    </FloatingNotice>
  );
}
