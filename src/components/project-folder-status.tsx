"use client";

import "@/styles/project-folder-status.css";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { useAnnouncer } from "@/components/ui/live-region";
import type { CaveProject } from "@/lib/cave-projects-types";
import { Icon } from "@/lib/icon";
import { fetchProjectFolderCheck, projectFolderFailure, type ProjectFolderCheckResult } from "@/lib/project-folder-check";
import { useCopy } from "@/lib/use-copy";
import type { ConfirmProjectRootResult } from "@/lib/use-projects";

/**
 * A project's folder: where it is, and whether chats can start there. It looks
 * before it asks (#7130), so a confirm button appears only when a person has
 * something to approve. Confirming still goes through Touch ID (#6215).
 */
export function ProjectFolderStatus({
  project,
  onConfirm,
  disabled = false,
}: {
  project: CaveProject;
  /** Omit where a folder can't be confirmed: only the path shows. */
  onConfirm?: (id: string) => Promise<ConfirmProjectRootResult>;
  disabled?: boolean;
}) {
  const { announce } = useAnnouncer();
  const { copied, copy } = useCopy();
  const [found, setFound] = useState<{ key: string; result: ProjectFolderCheckResult } | null>(null);
  const [round, setRound] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const checks = Boolean(onConfirm);
  const pin = project.rootRealpath?.trim() || null;
  const key = JSON.stringify([project.id, project.root, pin]);
  useEffect(() => {
    if (!checks) return;
    const controller = new AbortController();
    void fetchProjectFolderCheck(project.id, controller.signal).then((result) => {
      if (!controller.signal.aborted) setFound({ key, result });
    });
    return () => controller.abort();
  }, [checks, project.id, key, round]);

  // Until the answer is in, the saved confirmation stands.
  const result = found?.key === key ? found.result : null;
  const state = result?.state === "missing" ? "missing" : !pin ? "unconfirmed" : result?.state === "moved" ? "moved" : "confirmed";

  const confirm = async () => {
    if (confirming || !onConfirm) return;
    setConfirming(true);
    setError(null);
    const outcome = await onConfirm(project.id);
    setConfirming(false);
    if (!outcome.ok) {
      const message = projectFolderFailure(outcome);
      setError(message);
      announce(message, "assertive");
      return;
    }
    setFound(null);
    setRound((value) => value + 1);
    announce("Folder confirmed.");
  };
  const checkAgain = () => {
    setError(null);
    setRound((value) => value + 1);
  };

  const cut = project.root.replace(/[\\/]+$/, "").search(/[^\\/]+$/);
  return (
    <section className="cave-folder" data-state={checks ? state : undefined} aria-label="Project folder">
      <span className="cave-folder__tile" aria-hidden>
        <Icon name="ph:folder" />
      </span>
      <div className="cave-folder__text">
        <div className="cave-folder__path">
          <code title={project.root}>
            <span>{project.root.slice(0, Math.max(0, cut))}</span>
            {project.root.slice(Math.max(0, cut))}
          </code>
          <IconButton
            icon={copied ? "ph:check" : "ph:copy"}
            size="sm"
            aria-label={copied ? "Folder path copied" : "Copy folder path"}
            title={copied ? "Copied" : "Copy"}
            onClick={() => copy(project.root)}
          />
        </div>
        {!checks ? null : state === "confirmed" ? (
          <p className="cave-folder__note">
            <Icon name="ph:seal-check" width={14} height={14} aria-hidden />
            <strong>Folder confirmed</strong>
            <span>{result?.state === "failed" ? "Couldn’t check whether it moved." : "Chats start only inside this folder."}</span>
          </p>
        ) : (
          <div className="cave-folder__problem">
            <strong>
              {state === "missing" ? "Folder not found" : state === "moved" ? "This folder moved" : "Folder not confirmed"}
            </strong>
            {state === "missing" ? (
              <p>Nothing is at this path now. Put the folder back, or remove this project and add it from its new place.</p>
            ) : state === "moved" ? (
              <p>
                This path now opens <code>{result && "realpath" in result ? result.realpath : ""}</code>. It was confirmed
                as <code>{pin}</code>. If you moved it on purpose, confirm the new place with Touch ID.
              </p>
            ) : (
              <p>Chats can’t start in this project until you confirm its folder with Touch ID.</p>
            )}
          </div>
        )}
        {error ? <p role="alert" className="cave-folder__error">{error}</p> : null}
      </div>
      {!checks ? null : state === "unconfirmed" || state === "moved" ? (
        <Button variant="primary" size="sm" loading={confirming} disabled={disabled} onClick={() => void confirm()}>
          {state === "moved" ? "Confirm new place" : "Confirm folder"}
        </Button>
      ) : state === "missing" || result?.state === "failed" ? (
        <Button variant="ghost" size="sm" disabled={disabled} onClick={checkAgain}>
          Check again
        </Button>
      ) : null}
    </section>
  );
}
