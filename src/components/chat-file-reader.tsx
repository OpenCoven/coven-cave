"use client";

import "@/styles/chat-file-reader.css";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { Button as CaveAction } from "@/components/ui/button";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ChatMarkdownReader } from "@/components/chat-markdown-reader";
import type { RailFileViewMode } from "@/components/rail-file-preview";
import { Icon } from "@/lib/icon";
import { fetchChangesSummary } from "@/lib/changes-summary-fetch";
import { changedEntryFor, type ChatFileTarget } from "@/lib/chat-file-target";
import { isMarkdownRefPath } from "@/lib/file-ref-open";
import { roomEnabledInBuild } from "@/lib/room-flags";
import { fetchSessionFileDiff, type ChangedFile, type DiffState } from "@/lib/session-changes-api";
import { CODE_SURFACE_ID } from "@/components/role-surfaces/ids";

// The viewer brings an editor with it; a chat pays for that on first open.
const RailFilePreview = dynamic(
  () => import("@/components/rail-file-preview").then((module) => module.RailFilePreview),
  { ssr: false, loading: () => <SkeletonRows count={6} /> },
);

type LoadState =
  | { status: "loading" }
  | { status: "ready"; markdown: string }
  | { status: "error"; message: string };

/** What the working tree says about this file. */
type ChangeState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "unchanged" }
  | { status: "changed"; repoRoot: string; file: ChangedFile };

function fileName(path: string): string {
  return path.split("/").filter(Boolean).at(-1) ?? path;
}

function errorForStatus(status: number): string {
  if (status === 404) return "The file is no longer at that path.";
  if (status === 403) return "That path sits outside a granted project root.";
  if (status === 413) return "The file is too large to read in chat.";
  return "Cave could not read the file.";
}

/** Whether the file has uncommitted changes, read when it opens and on ask. */
function useFileChange(target: ChatFileTarget): { change: ChangeState; recheck: () => void } {
  const [change, setChange] = useState<ChangeState>({ status: "loading" });
  const [asked, setAsked] = useState(0);
  const { absPath, root } = target;
  useEffect(() => {
    let cancelled = false;
    setChange({ status: "loading" });
    fetchChangesSummary(root, { force: asked > 0 }).then(({ httpOk, json }) => {
      if (cancelled) return;
      if (!httpOk || !json.ok) return setChange({ status: "failed" });
      const file = changedEntryFor(absPath, json.repoRoot, (json.files ?? []) as ChangedFile[]);
      setChange(file ? { status: "changed", repoRoot: json.repoRoot ?? root, file } : { status: "unchanged" });
    }, () => {
      if (!cancelled) setChange({ status: "failed" });
    });
    return () => { cancelled = true; };
  }, [absPath, asked, root]);
  return { change, recheck: useCallback(() => setAsked((n) => n + 1), []) };
}

/** A source file, or any file's changes: the viewer the code rail uses. */
function SourceView({ target, familiarId, change, recheck, mode, onModeChange }: {
  target: ChatFileTarget;
  familiarId: string | null;
  change: ChangeState;
  recheck: () => void;
  mode: RailFileViewMode;
  onModeChange: (mode: RailFileViewMode) => void;
}) {
  const [diff, setDiff] = useState<DiffState>({ loading: true });
  const repoRoot = change.status === "changed" ? change.repoRoot : null;
  const changedPath = change.status === "changed" ? change.file.path : null;
  const version = change.status === "changed" ? change.file.changeVersion ?? null : null;
  useEffect(() => {
    if (!repoRoot || !changedPath) return;
    let cancelled = false;
    setDiff({ loading: true });
    fetchSessionFileDiff(fetch, repoRoot, changedPath).then(
      (json) => { if (!cancelled) setDiff({ loading: false, ...json }); },
      (error) => { if (!cancelled) setDiff({ loading: false, error: error instanceof Error ? error.message : String(error) }); },
    );
    return () => { cancelled = true; };
  }, [changedPath, repoRoot, version]);

  const note = change.status === "failed"
    ? "Cave couldn't read what changed in this file."
    : change.status === "unchanged" && target.view === "changes"
      ? "This file has no uncommitted changes. They may have been committed or undone since."
      : diff.error && mode === "diff" && change.status === "changed"
        ? "Cave couldn't read this file's diff."
        : null;
  return (
    <>
      {note ? (
        <div className="chat-file-reader__note" role="status">
          <span>{note}</span>
          <CaveAction size="sm" variant="ghost" onClick={recheck}>Check again</CaveAction>
        </div>
      ) : null}
      <div className="chat-file-reader__viewer">
        <RailFilePreview
          path={target.absPath}
          projectRoot={target.root}
          familiarId={familiarId}
          initialLine={target.line}
          changeVersion={version}
          diff={changedPath ? { mode, onModeChange, state: diff, label: changedPath } : null}
        />
      </div>
    </>
  );
}

/**
 * Opens a project file in the chat (#7104): a document in the chat's Markdown
 * reader, any other file in the code rail's viewer, highlighted at its line.
 * A file with uncommitted changes offers its diff. The Code route stays one
 * click away in builds that have it.
 */
export function ChatFileReader({
  target,
  familiarId = null,
  onClose,
  onOpenUrl,
}: {
  target: ChatFileTarget;
  familiarId?: string | null;
  onClose: () => void;
  onOpenUrl?: (url: string) => void;
}) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const { path, absPath, line, view } = target;
  const { change, recheck } = useFileChange(target);
  const isDocument = isMarkdownRefPath(path);
  // Null until chosen here: what was clicked decides, a diff only if there is one.
  const [mode, setMode] = useState<RailFileViewMode | null>(null);
  useEffect(() => setMode(null), [target]);
  const shownMode = mode ?? (view === "changes" ? "diff" : "source");
  const asDocument = isDocument && (shownMode === "source" || change.status === "unchanged");

  useEffect(() => {
    if (!isDocument) return;
    let cancelled = false;
    setState({ status: "loading" });
    void (async () => {
      try {
        const res = await fetch(
          `/api/project-file?path=${encodeURIComponent(absPath)}`,
          { cache: "no-store" },
        );
        const json = (await res.json().catch(() => null)) as
          | { ok?: boolean; kind?: string; content?: string; error?: string }
          | null;
        if (cancelled) return;
        if (!res.ok || json?.ok !== true || json.kind !== "text" || typeof json.content !== "string") {
          setState({ status: "error", message: errorForStatus(res.status) });
          return;
        }
        setState({ status: "ready", markdown: json.content });
      } catch {
        if (!cancelled) {
          setState({
            status: "error",
            message: "Cave could not reach the file service.",
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [absPath, isDocument]);

  const openInCode = () => {
    // From a diff to the desk's review of that file, else to the file.
    window.dispatchEvent(shownMode === "diff" && change.status === "changed"
      ? new CustomEvent("cave:open-file-diff", { detail: { path } })
      : new CustomEvent("cave:open-project-file", { detail: { path, line } }));
    onClose();
  };

  const codeButton = roomEnabledInBuild(CODE_SURFACE_ID) ? (
    <CaveAction
      type="button"
      variant="ghost" size="sm" className="focus-ring"
      onClick={openInCode}
    >
      <Icon name="ph:code" width={14} aria-hidden />
      Open in Code
    </CaveAction>
  ) : null;
  const headerActions = (
    <>
      {asDocument && change.status === "changed" ? (
        <CaveAction type="button" variant="ghost" size="sm" className="focus-ring" onClick={() => setMode("diff")}>
          <Icon name="ph:git-diff" width={14} aria-hidden />
          See changes
        </CaveAction>
      ) : null}
      {codeButton}
    </>
  );

  return (
    <ChatMarkdownReader
      title={fileName(path)}
      eyebrow={isDocument ? "Project document" : "Project file"}
      noun={isDocument ? "document" : "file"}
      subject={isDocument ? "Document" : "File"}
      markdown={asDocument && state.status === "ready" ? state.markdown : null}
      content={asDocument ? undefined : (
        <SourceView
          target={target}
          familiarId={familiarId}
          change={change}
          recheck={recheck}
          mode={shownMode}
          onModeChange={setMode}
        />
      )}
      loading={asDocument && state.status === "loading"}
      error={asDocument && state.status === "error" ? state.message : null}
      metaPrefix={path}
      fallbackFilename="project-document"
      headerActions={headerActions}
      errorActions={codeButton}
      onClose={onClose}
      onOpenUrl={onOpenUrl}
    />
  );
}
