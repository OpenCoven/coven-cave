"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { ChatFileTarget } from "@/lib/chat-file-target";
import { chatFileTarget } from "@/lib/chat-file-target";
import type { ChatLinkedContext } from "@/lib/chat-linked-context";
import type { ChatModelState } from "@/lib/chat-model-state";
import { applyChatPromptEnhancement, prepareChatPromptEnhancement } from "@/lib/chat-prompt-enhance";
import type { Turn } from "@/lib/chat-turn-state";
import { FILE_MENTION_RESULT_LIMIT, fileMentionToken, filterFileMentions, MAX_FILE_MENTIONS } from "@/lib/file-mention";
import { resolveFileRefTarget, type FileRef } from "@/lib/file-ref";
import type { SessionRow } from "@/lib/types";
import { filesInProject, useChatProjectFileIndex } from "@/lib/use-chat-project-file-index";
import { usePromptEnhance } from "@/lib/use-prompt-enhance";
import { listNames } from "./chat-view-helpers";

export interface UseChatMentionsParams {
  familiarId: string;
  session: SessionRow | null | undefined;
  projectRoot?: string;
  activeProjectRoot: string;
  selectedProjectName: string | null;
  input: string;
  setInput: Dispatch<SetStateAction<string>>;
  composerCaret: number;
  setComposerCaret: (caret: number) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  attachments: readonly { name: string }[];
  turns: Turn[];
  modelState: ChatModelState | null;
  composerModelValue: string;
  linkedContext: ChatLinkedContext | null;
  busy: boolean;
}

export function useChatMentions({
  familiarId,
  session,
  projectRoot,
  activeProjectRoot,
  selectedProjectName,
  input,
  setInput,
  composerCaret,
  setComposerCaret,
  inputRef,
  attachments,
  turns,
  modelState,
  composerModelValue,
  linkedContext,
  busy,
}: UseChatMentionsParams) {
  // @-file mentions (CHAT-D1-04). Typing `@` opens a workspace-file picker
  // for the selected predetermined project. The file index is fetched once
  // per root from /api/project/files and fuzzy-filtered client-side. Mentions
  // stay disjoint from the slash menu because each requires its own boundary.
  const mentionRoot = activeProjectRoot.trim();
  const [mentionIdx, setMentionIdx] = useState(0);
  // Esc hides the picker for the current input; any edit brings it back.
  const [mentionDismissed, setMentionDismissed] = useState(false);
  // Paths the user picked this draft — sent alongside the prompt so the
  // server can hand the harness resolvable absolute paths.
  const [mentionedFiles, setMentionedFiles] = useState<string[]>([]);
  // The project those paths were found in. A path means nothing in another
  // one, so a project change checks them again before Send can use them (#7104).
  const [mentionsRoot, setMentionsRoot] = useState("");
  const mentionsPending = mentionedFiles.length > 0 && Boolean(mentionRoot) && mentionsRoot !== mentionRoot;
  const [mentionNotice, setMentionNotice] = useState<string | null>(null);
  /** An unsent message came back to the message box: what to check (#7104). */
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null);
  const mentionProjectName = selectedProjectName ?? "this project";

  useEffect(() => {
    if (!mentionsPending) return;
    let cancelled = false;
    void filesInProject(mentionRoot, familiarId, mentionedFiles).then((found) => {
      if (cancelled) return;
      const draft = inputRef.current?.value ?? "";
      const lost = mentionedFiles.filter((path) => !found?.includes(path) && draft.includes(`@${path}`));
      setMentionedFiles(found ?? []);
      setMentionsRoot(mentionRoot);
      const one = lost.length === 1;
      setMentionNotice(!lost.length ? null : found
        ? `${listNames(lost)} ${one ? "isn’t" : "aren’t"} in ${mentionProjectName}, so ${one ? "it" : "they"} will be sent as plain text.`
        : `Couldn’t check ${listNames(lost)} in ${mentionProjectName}, so ${one ? "it" : "they"} will be sent as plain text. Pick ${one ? "it" : "them"} again with @ to attach ${one ? "it" : "them"}.`);
    });
    return () => { cancelled = true; };
  }, [mentionsPending, mentionRoot, mentionedFiles, familiarId, inputRef, mentionProjectName]);

  const clearDraftNotices = () => {
    setMentionNotice(null);
    setRestoreNotice(null);
  };

  // Prompt enhancement (cave-b6c2): shared model-backed hook — streams a real
  // rewrite from this thread's familiar (no scripted fallback; failures keep
  // the draft) and owns the race-safe apply/suggest/revert lifecycle.
  const preparedPromptEnhancement = prepareChatPromptEnhancement(
    input,
    Boolean(activeProjectRoot),
  );
  const promptEnhancementCommandPrefix = preparedPromptEnhancement.commandPrefix;
  const transformEnhancedPrompt = useCallback(
    (enhanced: string) => applyChatPromptEnhancement(
      { commandPrefix: promptEnhancementCommandPrefix },
      enhanced,
    ),
    [promptEnhancementCommandPrefix],
  );
  const promptEnhance = usePromptEnhance({
    draft: input,
    sourceDraft: preparedPromptEnhancement.draft,
    setDraft: setInput,
    transformEnhanced: transformEnhancedPrompt,
    familiarId,
    mode: preparedPromptEnhancement.mode,
    context: {
      activeProject: activeProjectRoot
        ? { name: selectedProjectName, root: activeProjectRoot }
        : null,
      selectedFiles: [...mentionedFiles, ...attachments.map((attachment) => attachment.name)],
      recentThreadTitle: session?.title ?? null,
      modelScope: `${modelState?.source ?? "runtime-default"}:${composerModelValue}`,
      recentMessages: turns
        .filter((turn) => (turn.role === "user" || turn.role === "assistant") && !turn.pending && !turn.error)
        .slice(-4)
        .map((turn) => ({ id: turn.id, role: turn.role, text: turn.text })),
      recentToolOutcomes: turns
        .flatMap((turn) => turn.tools ?? [])
        .filter((tool) => tool.status === "ok" || tool.status === "error")
        .slice(-3)
        // Names and outcomes only: a loaded tool result stays in its card (#6486).
        .map((tool) => ({ id: tool.id, name: tool.name, status: tool.status })),
      linkedTask: linkedContext?.task ?? null,
    },
    disabled: busy,
  });

  const mentionListboxId = useId();
  const activeMentionOptionRef = useRef<HTMLButtonElement | null>(null);

  const mentionToken = useMemo(
    () => (mentionRoot ? fileMentionToken(input, composerCaret) : null),
    [input, composerCaret, mentionRoot],
  );
  const mentionIndex = useChatProjectFileIndex(mentionToken ? mentionRoot : null, familiarId);
  const mentionMatches: string[] = useMemo(() => {
    if (!mentionToken || mentionDismissed) return [];
    if (!mentionIndex?.repo) return [];
    return filterFileMentions(mentionIndex.files, mentionToken.query, FILE_MENTION_RESULT_LIMIT);
  }, [mentionToken, mentionDismissed, mentionIndex]);
  const mentionOpen = mentionMatches.length > 0;
  const mentionActiveIdx = mentionOpen ? Math.min(mentionIdx, mentionMatches.length - 1) : 0;

  // The mention picker shares the composer combobox with the slash menu but
  // the two can never open together (`@` is mid-token, `/` first-token-only),
  // so while the picker IS open these override the closed slash menu's ARIA
  // wiring (later JSX attributes win; AriaAttributes keys are optional so the
  // override spread typechecks).
  const mentionAriaOverrides: React.AriaAttributes = mentionOpen
    ? {
        "aria-expanded": true,
        "aria-controls": mentionListboxId,
        "aria-activedescendant": `${mentionListboxId}-opt-${mentionActiveIdx}`,
      }
    : {};

  // Transcript file-ref links: prose refs (`src/foo.ts:42`) only render as
  // clickable when they resolve to a real file under the session's project
  // root — a rendered link is a promise the click opens it in the code rail,
  // so no root or an unindexed path keeps the ref as plain text. The index is
  // fetched once per root (same /api/project/files the @-mention picker uses;
  // the API's short-lived cache absorbs re-opens).
  const transcriptFileRoot = session?.project_root ?? projectRoot ?? null;
  const transcriptProjectIndex = useChatProjectFileIndex(transcriptFileRoot, familiarId);
  const fileRefIndex = useMemo(() => transcriptProjectIndex?.repo
    ? { root: transcriptProjectIndex.root, files: new Set(transcriptProjectIndex.files) }
    : null, [transcriptProjectIndex]);
  const fileLinkResolver = useCallback(
    (ref: FileRef) =>
      fileRefIndex?.root === transcriptFileRoot &&
      resolveFileRefTarget(ref, transcriptFileRoot, fileRefIndex.files) != null,
    [fileRefIndex, transcriptFileRoot],
  );

  // A file named or changed in this chat opens here, not in the Code workspace
  // (Val, 2026-08-20 for documents; #7104 for every file, since a released
  // build has no Code workspace). The event is cancelable, so claiming it is
  // what keeps every other surface on the Code route.
  const [documentTarget, setDocumentTarget] = useState<ChatFileTarget | null>(null);
  useEffect(() => {
    const onOpenFile = (event: Event) => {
      // A second transcript (the right-hand chat panel) listens too; the first
      // to claim it wins, so two readers never stack over one click.
      if (event.defaultPrevented) return;
      const detail = (event as CustomEvent<{ path?: string; line?: number; view?: "changes" }>).detail;
      const files = fileRefIndex?.root === transcriptFileRoot ? fileRefIndex?.files : null;
      const target = typeof detail?.path === "string" ? chatFileTarget(detail.path, transcriptFileRoot, files) : null;
      if (!target) return;
      event.preventDefault();
      setDocumentTarget({ ...target, view: detail.view, line: typeof detail.line === "number" ? detail.line : undefined });
    };
    window.addEventListener("cave:open-chat-file", onOpenFile as EventListener);
    return () => {
      window.removeEventListener("cave:open-chat-file", onOpenFile as EventListener);
    };
  }, [transcriptFileRoot, fileRefIndex]);

  // Insert the picked path inline, replacing the `@query` token (Claude Code
  // convention: `@src/foo.ts`), and record it for the send body.
  const selectMention = (relPath: string) => {
    if (!mentionToken) return;
    const insert = `@${relPath} `;
    const next = input.slice(0, mentionToken.start) + insert + input.slice(composerCaret);
    const nextCaret = mentionToken.start + insert.length;
    setInput(next);
    setComposerCaret(nextCaret);
    if (!mentionsPending) setMentionsRoot(mentionRoot);
    setMentionedFiles((prev) =>
      (prev.includes(relPath) ? prev : [...prev, relPath]).slice(0, MAX_FILE_MENTIONS),
    );
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextCaret, nextCaret);
    });
  };

  const syncComposerCaret = (e: React.SyntheticEvent<HTMLTextAreaElement>) => {
    setComposerCaret(e.currentTarget.selectionStart ?? e.currentTarget.value.length);
  };

  return {
    mentionRoot,
    mentionIdx,
    setMentionIdx,
    mentionDismissed,
    setMentionDismissed,
    mentionedFiles,
    setMentionedFiles,
    mentionsRoot,
    setMentionsRoot,
    mentionsPending,
    mentionNotice,
    setMentionNotice,
    restoreNotice,
    setRestoreNotice,
    clearDraftNotices,
    promptEnhance,
    mentionListboxId,
    activeMentionOptionRef,
    mentionMatches,
    mentionOpen,
    mentionActiveIdx,
    mentionAriaOverrides,
    fileLinkResolver,
    documentTarget,
    setDocumentTarget,
    selectMention,
    syncComposerCaret,
  };
}
