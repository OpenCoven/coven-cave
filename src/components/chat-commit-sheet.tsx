"use client";

import "@/styles/chat-commit-sheet.css";

// Stage, unstage and commit from the chat's git chip (#7104 part 6). What is
// staged is what gets committed, on the branch you are on, after a
// confirmation that names the repository, branch and files. Nothing here
// pushes, forces or deletes.

import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { FileDiffBody } from "@/components/session-changes-rows";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { useAnnouncer } from "@/components/ui/live-region";
import { Modal } from "@/components/ui/modal";
import { SkeletonRows } from "@/components/ui/skeleton";
import { TextArea } from "@/components/ui/text-area";
import { TextInput } from "@/components/ui/text-input";
import { openFamiliarProjects } from "@/lib/familiar-projects-events";
import type { FileStatus } from "@/lib/git-changes";
import { Icon } from "@/lib/icon";
import type { DiffState } from "@/lib/session-changes-api";
import { suggestCommitMessage, type StagedFile, type StagedView } from "@/lib/staged-changes";
import { changeStagedFiles, fetchStagedDiff, fetchStagedView, StagedChangesError, type StagedCommit, type StagedWhere } from "@/lib/staged-changes-api";
import { useCopy } from "@/lib/use-copy";

type Side = "staged" | "unstaged";
type Step = { name: "choose" } | { name: "confirm"; view: StagedView } | { name: "done"; commit: StagedCommit; count: number };

const STATUS: Record<FileStatus, string> = {
  modified: "Edited", added: "New", untracked: "New", deleted: "Deleted", renamed: "Renamed", conflicted: "Conflict",
};
const files = (count: number) => `${count} file${count === 1 ? "" : "s"}`;
const nameOf = (path: string) => path.split("/").filter(Boolean).at(-1) ?? path;
const isEnvFile = (path: string) => /^\.env/i.test(nameOf(path));
/** A path as one word in a terminal. */
const shellWord = (path: string) => (/^[\w./@+-]+$/.test(path) ? path : `'${path.replaceAll("'", "'\\''")}'`);

/** Why a file can't be staged here, or null when it can. */
function heldBack(file: StagedFile): string | null {
  if (file.conflicted) return "Resolve it first";
  if (file.outside) return "Outside this project";
  return file.path.endsWith("/") ? "Its own repository" : null;
}

// A message half written survives closing the sheet, or changing chats.
const drafts = new Map<string, string>();

function CopyCommand({ command }: { command: string }) {
  const { copied, copy } = useCopy();
  return (
    <span className="chat-commit__command">
      <code>{command}</code>
      <Button size="sm" variant="ghost" leadingIcon={copied ? "ph:check" : "ph:copy"} aria-label={`Copy ${command}`} onClick={() => copy(command)}>
        {copied ? "Copied" : "Copy"}
      </Button>
    </span>
  );
}

function Notice({ alert = false, children }: { alert?: boolean; children: ReactNode }) {
  return (
    <div className="chat-commit__notice" role={alert ? "alert" : undefined}>
      <Icon name="ph:warning" width={16} aria-hidden />
      <div className="chat-commit__notice-body">{children}</div>
    </div>
  );
}

function FailureNotice({ error, onReviewAccess }: { error: StagedChangesError; onReviewAccess: () => void }) {
  const { copied, copy } = useCopy();
  return (
    <Notice alert>
      <p>{error.message}</p>
      {error.code === "hook" ? <p>Fix what it asks for or change the message, then review the commit again.</p> : null}
      {error.code === "signing" ? <p>Check your signing key, or that its agent is running, then review the commit again.</p> : null}
      {error.detail && error.code !== "access" ? (
        <>
          <pre className="chat-commit__said">{error.detail}</pre>
          <Button size="sm" variant="ghost" leadingIcon={copied ? "ph:check" : "ph:copy"} onClick={() => copy(error.detail!)}>
            {copied ? "Copied" : "Copy what it said"}
          </Button>
        </>
      ) : null}
      {error.code === "access" ? <Button size="sm" onClick={onReviewAccess}>Review project access</Button> : null}
    </Notice>
  );
}

function FileRow({ file, side, where, version, busy, onMove }: {
  file: StagedFile;
  side: Side;
  where: StagedWhere;
  /** Changes when the list is read again, so an open diff is too. */
  version: number;
  busy: boolean;
  onMove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [diff, setDiff] = useState<DiffState>({ loading: true });
  const diffId = useId();
  const { projectRoot, familiarId } = where;
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetchStagedDiff({ projectRoot, familiarId }, file.path, side).then(
      (json) => { if (!cancelled) setDiff({ loading: false, diff: json.diff, truncated: json.truncated }); },
      (error: Error) => { if (!cancelled) setDiff({ loading: false, error: error.message }); },
    );
    return () => { cancelled = true; };
  }, [open, version, projectRoot, familiarId, file.path, side]);
  const held = side === "unstaged" ? heldBack(file) : null;
  const folder = file.path.slice(0, file.path.length - nameOf(file.path).length);
  return (
    <li className="chat-commit__file">
      <div className="chat-commit__row">
        <Button
          size="sm"
          variant="ghost"
          className="chat-commit__name"
          leadingIcon={open ? "ph:caret-down" : "ph:caret-right"}
          aria-expanded={open}
          aria-controls={open ? diffId : undefined}
          aria-label={`${open ? "Hide" : "Show"} changes in ${file.path}`}
          title={file.renamedFrom ? `${file.renamedFrom} → ${file.path}` : file.path}
          onClick={() => setOpen((was) => !was)}
        >
          <span className="chat-commit__file-name">{nameOf(file.path)}</span>
          <span className="chat-commit__folder">{folder}</span>
        </Button>
        <span className="chat-commit__status">{STATUS[file[side] ?? "modified"]}</span>
        {held ? <span className="chat-commit__held">{held}</span> : (
          <Button size="sm" data-move={side} disabled={busy} aria-label={`${side === "staged" ? "Unstage" : "Stage"} ${file.path}`} onClick={onMove}>
            {side === "staged" ? "Unstage" : "Stage"}
          </Button>
        )}
      </div>
      {open ? <div id={diffId} className="chat-commit__diff"><FileDiffBody diffState={diff} label={file.path} /></div> : null}
    </li>
  );
}

function FileGroup({ side, rows, empty, busy, movable, onMove, ...row }: {
  side: Side;
  rows: StagedFile[];
  empty: string;
  busy: boolean;
  movable: string[];
  onMove: (paths: string[], index: number) => void;
  where: StagedWhere;
  version: number;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="chat-commit__group">
      <div className="chat-commit__group-head">
        <h3 id={headingId}>{side === "staged" ? "Staged" : "Not staged"}</h3>
        <span className="chat-commit__count">{rows.length}</span>
        {movable.length > 1 ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => onMove(movable, 0)}>{side === "staged" ? "Unstage all" : "Stage all"}</Button>
        ) : null}
      </div>
      {rows.length > 0 ? (
        <ul className="chat-commit__files">
          {rows.map((file, index) => (
            <FileRow key={file.path} file={file} side={side} busy={busy} onMove={() => onMove([file.path], index)} {...row} />
          ))}
        </ul>
      ) : <p className="chat-commit__quiet">{empty}</p>}
    </section>
  );
}

/** A branch for a detached HEAD, made where it stands. */
function NameBranch({ busy, onCreate }: { busy: boolean; onCreate: (name: string) => void }) {
  const [name, setName] = useState("");
  const create = () => { if (name.trim() && !busy) onCreate(name.trim()); };
  return (
    <div className="chat-commit__branch-form">
      <Field label="Branch name">
        <TextInput
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); create(); } }}
          placeholder="fix/what-changed"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
        />
      </Field>
      <Button size="sm" disabled={busy || !name.trim()} onClick={create}>Create branch</Button>
    </div>
  );
}

/** What stands between these files and a commit, with a way on. */
function Blocker({ view, busy, onCreateBranch, onUnstage }: {
  view: StagedView;
  busy: boolean;
  onCreateBranch: (name: string) => void;
  onUnstage: (paths: string[]) => void;
}) {
  if (view.operation) {
    const { name, finish, stop } = view.operation;
    return (
      <Notice>
        <p>A {name} is part-way through here. Finish it or stop it in a terminal, then check again.</p>
        <CopyCommand command={finish} />
        <CopyCommand command={stop} />
      </Notice>
    );
  }
  const conflicts = view.files.filter((file) => file.conflicted);
  if (conflicts.length > 0) {
    return (
      <Notice>
        <p>
          {conflicts.length === 1 ? `${conflicts[0].path} still has a conflict.` : `${files(conflicts.length)} still have conflicts.`}{" "}
          Choose what to keep, then mark {conflicts.length === 1 ? "it" : "them"} resolved in a terminal and check again.
        </p>
        <CopyCommand command={`git add -- ${conflicts.map((file) => shellWord(file.path)).join(" ")}`} />
      </Notice>
    );
  }
  if (view.detached) {
    return (
      <Notice>
        <p>You aren't on a branch, so a commit here would be easy to lose. Name a branch for it; your changes come along.</p>
        <NameBranch busy={busy} onCreate={onCreateBranch} />
      </Notice>
    );
  }
  const strays = view.files.filter((file) => file.staged && file.outside).map((file) => file.path);
  if (strays.length > 0) {
    return (
      <Notice>
        <p>{strays.length === 1 ? `${strays[0]} is` : `${files(strays.length)} staged here are`} outside this chat's project folder, so they can't be committed from it.</p>
        <Button size="sm" disabled={busy} onClick={() => onUnstage(strays)}>Unstage files outside the project</Button>
      </Notice>
    );
  }
  if (!view.identity) {
    return (
      <Notice>
        <p>Git doesn't know who is committing. Run these once in a terminal with your own details, then check again.</p>
        <CopyCommand command={'git config --global user.name "Your Name"'} />
        <CopyCommand command={'git config --global user.email "you@example.com"'} />
      </Notice>
    );
  }
  return null;
}

function isBlocked(view: StagedView): boolean {
  return Boolean(view.operation) || view.detached || !view.identity || view.files.some((file) => file.conflicted || (file.staged && file.outside));
}

export function ChatCommitSheet({ open, onClose, projectRoot, familiarId, returnFocusTo }: {
  open: boolean;
  onClose: () => void;
  projectRoot: string;
  familiarId: string | null;
  returnFocusTo?: RefObject<HTMLElement | null>;
}) {
  const [view, setView] = useState<StagedView | null>(null);
  const [version, setVersion] = useState(0);
  const [step, setStep] = useState<Step>({ name: "choose" });
  const [failure, setFailure] = useState<StagedChangesError | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessageState] = useState(() => drafts.get(projectRoot) ?? "");
  const { announce } = useAnnouncer();
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const focusRow = useRef<{ side: Side; index: number } | null>(null);
  const latestRead = useRef(0);
  const readFailure = useRef<StagedChangesError | null>(null);
  const working = useRef(false);

  const setMessage = useCallback((next: string) => {
    setMessageState(next);
    if (next) drafts.set(projectRoot, next);
    else drafts.delete(projectRoot);
  }, [projectRoot]);

  /** Reads the repository again. The newest read wins. */
  const reload = useCallback(async () => {
    const read = ++latestRead.current;
    try {
      const next = await fetchStagedView({ projectRoot, familiarId });
      if (read !== latestRead.current) return;
      setView(next);
      setVersion((n) => n + 1);
      // Only what the failed read said is out of date; a hook's refusal is not.
      setFailure((shown) => (shown === readFailure.current ? null : shown));
    } catch (error) {
      if (read !== latestRead.current) return;
      setView(null);
      readFailure.current = error as StagedChangesError;
      setFailure(readFailure.current);
    }
  }, [familiarId, projectRoot]);

  useEffect(() => {
    if (!open) return;
    setStep({ name: "choose" });
    setFailure(null);
    setView(null);
    void reload();
  }, [open, reload]);

  // Files can change under an open sheet: a familiar at work, or a terminal.
  const choosing = step.name === "choose";
  useEffect(() => {
    if (!open || !choosing) return;
    const refresh = () => { if (!working.current) void reload(); };
    window.addEventListener("cave:changes-refresh", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("cave:changes-refresh", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [choosing, open, reload]);

  // The pressed row moved to the other group: the next one takes its focus.
  useEffect(() => {
    const target = focusRow.current;
    if (busy || !target) return;
    focusRow.current = null;
    const body = bodyRef.current;
    const buttons = body?.querySelectorAll<HTMLElement>(`[data-move="${target.side}"]`);
    (buttons?.[Math.min(target.index, buttons.length - 1)] ?? body)?.focus();
  }, [busy, version]);

  const firstStep = useRef(true);
  useEffect(() => {
    if (firstStep.current) { firstStep.current = false; return; }
    if (open) bodyRef.current?.focus();
  }, [open, step.name]);

  /** One write at a time, then the list as it now stands. */
  const write = async <T,>(action: Parameters<typeof changeStagedFiles>[1], body: Record<string, unknown>): Promise<T | null> => {
    if (working.current) return null;
    working.current = true;
    setBusy(true);
    setFailure(null);
    let result: T | null = null;
    let refused: StagedChangesError | null = null;
    try {
      result = await changeStagedFiles<T>({ projectRoot, familiarId }, action, body);
    } catch (error) {
      refused = error as StagedChangesError;
    }
    await reload();
    if (refused) {
      setFailure(refused);
      setStep({ name: "choose" });
    }
    working.current = false;
    setBusy(false);
    window.dispatchEvent(new CustomEvent("cave:changes-refresh"));
    return result;
  };

  const move = async (side: Side, paths: string[], index: number | null) => {
    if (index !== null) focusRow.current = { side, index };
    const done = await write(side === "staged" ? "unstage" : "stage", { paths });
    if (done) announce(`${side === "staged" ? "Unstaged" : "Staged"} ${paths.length === 1 ? paths[0] : files(paths.length)}.`);
  };

  const commit = async (reviewed: StagedView) => {
    const count = reviewed.files.filter((file) => file.staged).length;
    const done = await write<StagedCommit>("commit-staged", { message, token: reviewed.token, expectedBranch: reviewed.branch });
    if (!done) return;
    setMessage("");
    setStep({ name: "done", commit: done, count });
    announce(`Committed ${files(count)}.`);
  };

  const close = () => { if (!(busy && step.name === "confirm")) onClose(); };
  const checkAgain = () => { setFailure(null); void reload(); };

  const staged = view?.files.filter((file) => file.staged) ?? [];
  const unstaged = view?.files.filter((file) => file.unstaged) ?? [];
  const suggestion = suggestCommitMessage(staged);
  const blocked = !view || isBlocked(view);
  const missing = !view || blocked || view.files.length === 0 ? null
    : staged.length === 0 ? "Stage at least one file to commit."
    : !message.trim() ? "Write a message to commit." : null;

  let title = "Commit changes";
  let body: ReactNode;
  let actions: ReactNode;
  let hint: ReactNode = null;
  if (step.name === "confirm") {
    const { view: reviewed } = step;
    const listed = reviewed.files.filter((file) => file.staged);
    title = "Check this commit";
    body = (
      <>
        <dl className="chat-commit__facts">
          <dt>Repository</dt>
          <dd><strong>{nameOf(reviewed.repoRoot)}</strong><span className="chat-commit__path">{reviewed.repoRoot}</span></dd>
          <dt>Branch</dt>
          <dd>
            <span className="chat-commit__branch">{reviewed.branch}</span>
            {reviewed.onDefaultBranch ? <span className="chat-commit__quiet">This is the repository's default branch.</span> : null}
          </dd>
          <dt>Message</dt>
          <dd><pre className="chat-commit__message">{message.trim()}</pre></dd>
          <dt>{files(listed.length)}</dt>
          <dd>
            <ul className="chat-commit__review">
              {listed.map((file) => (
                <li key={file.path}>
                  <span className="chat-commit__path">{file.path}</span>
                  <span className="chat-commit__status">{STATUS[file.staged!]}</span>
                </li>
              ))}
            </ul>
            {listed.some((file) => file.unstaged) ? <p className="chat-commit__quiet">Some of these have newer edits that aren't staged. Those stay out.</p> : null}
          </dd>
        </dl>
        {listed.some((file) => isEnvFile(file.path) && file.staged !== "deleted") ? (
          <Notice><p>This includes a .env file, which often holds passwords or keys. They would stay in the repository's history.</p></Notice>
        ) : null}
        <p className="chat-commit__quiet">The commit stays on this computer. Nothing is pushed.</p>
      </>
    );
    actions = (
      <>
        <Button disabled={busy} onClick={() => setStep({ name: "choose" })}>Back</Button>
        <Button variant="primary" disabled={busy} onClick={() => void commit(reviewed)}>{busy ? "Committing…" : `Commit ${files(listed.length)}`}</Button>
      </>
    );
  } else if (step.name === "done") {
    title = "Committed";
    body = (
      <>
        <EmptyState
          icon="ph:check-circle"
          headline={`${files(step.count)} to ${step.commit.branch}${step.commit.sha ? ` as ${step.commit.sha}` : ""}`}
          subtitle="It's on this computer only. Nothing was pushed."
          live={false}
        />
        {step.commit.warning ? <Notice><p>{step.commit.warning}</p></Notice> : null}
      </>
    );
    actions = (
      <>
        {view && view.files.length > 0 ? <Button onClick={() => setStep({ name: "choose" })}>Commit more</Button> : null}
        <Button variant="primary" onClick={onClose}>Done</Button>
      </>
    );
  } else {
    const row = { busy, version, where: { projectRoot, familiarId } };
    body = (
      <>
        <div className="chat-commit__where">
          {view ? (
            <>
              <Icon name="ph:git-branch" width={14} aria-hidden />
              <span className="chat-commit__branch">{view.branch ?? "No branch"}</span>
              <span className="chat-commit__quiet" title={view.repoRoot}>in {nameOf(view.repoRoot)}</span>
            </>
          ) : null}
          <Button size="sm" variant="ghost" leadingIcon="ph:arrow-clockwise" disabled={busy} onClick={checkAgain}>Check again</Button>
        </div>
        {failure ? <FailureNotice error={failure} onReviewAccess={() => { onClose(); openFamiliarProjects({ familiarId }); }} /> : null}
        {view ? <Blocker view={view} busy={busy} onUnstage={(paths) => void move("staged", paths, null)} onCreateBranch={(branch) => void write("name-branch", { branch })} /> : null}
        {!view ? (failure ? null : <SkeletonRows count={4} />) : view.files.length === 0 ? (
          <EmptyState icon="ph:check-circle" headline="Nothing to commit" subtitle="Every change here is already committed. When a file changes, check again." />
        ) : (
          <>
            <FileGroup side="staged" rows={staged} empty="Nothing yet. Stage the files you want in this commit." movable={staged.map((file) => file.path)} onMove={(paths, index) => void move("staged", paths, index)} {...row} />
            <FileGroup side="unstaged" rows={unstaged} empty="Every change is staged." movable={unstaged.filter((file) => !heldBack(file)).map((file) => file.path)} onMove={(paths, index) => void move("unstaged", paths, index)} {...row} />
            {view.truncated ? <p className="chat-commit__quiet">Only the first {view.files.length.toLocaleString()} changed files are listed.</p> : null}
            <Field label="Commit message">
              <TextArea rows={3} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="What changed, and why" />
            </Field>
            {suggestion && !message.trim() ? (
              <Button size="sm" variant="ghost" className="chat-commit__suggest" onClick={() => setMessage(suggestion)}>Use “{suggestion}”</Button>
            ) : null}
          </>
        )}
      </>
    );
    hint = missing;
    actions = view && view.files.length === 0 ? <Button variant="primary" onClick={onClose}>Close</Button> : (
      <>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={busy || blocked || missing !== null} onClick={() => { setFailure(null); setStep({ name: "confirm", view: view! }); }}>
          Review commit
        </Button>
      </>
    );
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title={title}
      wide
      dismissOnBackdrop={false}
      dismissOnEscape={!(busy && step.name === "confirm")}
      returnFocusTo={returnFocusTo}
      footerPills={hint ? <span className="chat-commit__quiet" role="status">{hint}</span> : undefined}
      footerActions={<div className="chat-commit__actions">{actions}</div>}
    >
      <div ref={bodyRef} tabIndex={-1} className="chat-commit">{body}</div>
    </Modal>
  );
}
