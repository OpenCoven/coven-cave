"use client";

/**
 * CodeWorkbench — the Coding Desk's per-session workbench (cave-k0ua,
 * recomposed for cave-98o51, rebuilt from the design frame for cave-0rcku).
 *
 * The `Cody Code Reading v2` frame's shape:
 *
 *   header            session picker · branch · diffstat · PR · inspector
 *   [source-context]  the handoff card, when you arrived from a chat block
 *   tree | viewer | review rail
 *   terminal bar      always present, expands into a drawer over the room
 *                     (on a narrow desk, the last step instead: #6915)
 *   composer
 *
 * What changed from the previous three-zone room, and why. The terminal used to
 * be the centre column, which was the right answer to "don't hide the shell"
 * but the wrong one for a surface whose name is *reading*: two columns of the
 * room went to a shell and a dock, and the source itself never got a column at
 * all. The frame keeps the same commitment — the shell is permanently present,
 * never a tab — and pays for it in height instead of width. The drawer never
 * unmounts (`CodeTerminalDrawer`), so the `cave.rail.<id>` PTY started from
 * Chat is still the same shell here, scrollback intact.
 *
 * Nothing was dropped in the move. The old dock's Inspector is the header's
 * popover; its GitHub and Browser tabs are the surface's own top-level tabs and
 * the Browser surface, both of which already existed and neither of which ever
 * wanted a sidebar-width column.
 *
 * The #5705 overhaul, in the order you meet it top to bottom:
 *   - the header is an identity strip — activity pill, branch, PR state,
 *     diffstat and review progress as chips whose meaning is a word;
 *   - the viewer keeps a strip of open-file tabs (`code-open-files.ts`), so a
 *     second file no longer erases the first;
 *   - the per-file *viewed* state lives here, not in the rail, so the header
 *     can print progress while the rail is a spine and "Next unviewed" can open
 *     the file in the viewer while focusing its diff in the rail;
 *   - a changed file opens in the viewer as its diff, with Source a press
 *     away, and a wide desk opens on the first unviewed change (#6912);
 *   - the terminal drawer is resizable and remembers its height;
 *   - the composer knows the open file and the session's state.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import "@/styles/globals/surface-code-room.css";
import { Icon } from "@/lib/icon";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { EmptyState } from "@/components/ui/empty-state";
import { Popover } from "@/components/ui/popover";
import { relativeTime } from "@/lib/relative-time";
import { CodeComposer } from "@/components/code-composer";
import { CodeOpenFileTabs, codeOpenFileTabId } from "@/components/code-open-file-tabs";
import { codeTablistKeyTarget } from "@/lib/code-tablist-keys";
import { fileEditDrafts, isDraftDirty } from "@/lib/file-edit-drafts";
import { copyText } from "@/lib/clipboard";
import { describeHiddenUnicode } from "@/lib/hidden-unicode";
import { CodeReviewRail } from "@/components/code-review-rail";
import { CodeSessionPicker } from "@/components/code-session-picker";
import { CodeShortcutsDialog } from "@/components/code-shortcuts-dialog";
import { CodeTerminalDrawer } from "@/components/code-terminal-drawer";
import { CodeWorkbenchTree, STATUS_LETTER, absolutePath } from "@/components/code-workbench-tree";
import dynamic from "next/dynamic";
import { CodeInspector } from "@/components/code-inspector";
import { RailFilePreview } from "@/components/rail-file-preview";
import { useAnnouncer } from "@/components/ui/live-region";
import { useIsMobile, useMediaQuery } from "@/lib/use-viewport";
import { useMeasuredHeight, useMeasuredWidth } from "@/lib/use-measured-width";
import {
  CODE_STEP_ANNOUNCEMENT,
  CODE_WORKBENCH_STEPS,
  codeRailTabForWorkbenchTab,
  codeSessionActivity,
  codeSessionWorkRoot,
  codeWorkbenchFitsSplit,
  codeWorkbenchPhoneChrome,
  resolveCodeWorkbenchPanels,
  type CodeWorkbenchStep,
  type CodeWorkbenchTab,
} from "@/lib/code-surface";
import {
  CODE_RAIL_DEFAULT_WIDTH_PX,
  clampCodeRailWidth,
  countCodeRailViewed,
  nextUnviewedCodeFile,
  toggleCodeRailViewed,
  type CodeRailTab,
  type CodeRailViewedState,
  codeRailShapeOf,
  codeChangeSnapshotKey,
} from "@/lib/code-side-rail";
import { codeDeskIdentity, codeDeskReviewProgress } from "@/lib/code-desk-header";
import {
  closeCodeFile,
  cycleCodeFile,
  emptyCodeOpenFiles,
  openCodeFile,
  sameCodePath,
  withDraftTabs,
  type CodeOpenFiles,
} from "@/lib/code-open-files";
import { fetchSessionFileDiff, type ChangedFile, type DiffState } from "@/lib/session-changes-api";
import type { RailFileViewMode } from "@/components/rail-file-preview";
import { codeDeskMemory } from "@/lib/code-desk-memory";
import {
  CODE_SHORTCUT_STORAGE_KEY,
  codeComboFromEvent,
  codeShortcutForCombo,
  isCodeShortcutAllowed,
  codeComboChips,
  defaultCodeKeymap,
  isCodeDeskKeyOrigin,
  mergeCodeKeymap,
  type CodeShortcutId,
} from "@/lib/code-shortcuts";
import { useWorktreeChanges } from "@/lib/use-worktree-changes";
import type { PendingCodeOpen } from "@/lib/pending-code-open";
import type { CodeQueueMode, CodeReviewQueue } from "@/lib/code-review-queue";
import { HiddenUnicodeText } from "@/components/ui/hidden-unicode-text";
import type { SessionRow } from "@/lib/types";

// The reader pulls a markdown renderer and a diff highlighter; the room opens
// far more often than the full PR view, so it stays out of the first chunk.
const LazyPrReader = dynamic(
  () => import("@/components/github-pr-reader").then((m) => m.GitHubPrReader),
  { ssr: false },
);

const STEP_LABEL: Record<CodeWorkbenchStep, string> = {
  files: "Files",
  source: "Source",
  // The step that shows the review rail: "Changes", so the phone's steps
  // don't hold a second "Review" beside the surface's own tab (#6916).
  review: "Changes",
  terminal: "Terminal",
};

export function CodeWorkbench({
  row,
  queue,
  queueMode,
  reviewOpen,
  terminalOpen,
  initialTab,
  openTarget,
  onQueueModeChange,
  onReviewOpenChange,
  onTerminalOpenChange,
  onSelectSession,
  onNewSession,
  onJumpToSession,
  onRefresh,
  onInitialTabHandled,
  onBack,
}: {
  row: SessionRow;
  /** The shared precomputed queue, for the header picker. */
  queue: CodeReviewQueue;
  queueMode: CodeQueueMode;
  reviewOpen?: boolean;
  terminalOpen?: boolean;
  /** Deep-linked review tab (?wtab=), mapped through the rail vocabulary. */
  initialTab?: CodeWorkbenchTab;
  /** A routed file/diff open (cave-ohcj): lands on the file or the review rail
   *  with that path focused. `nonce` re-triggers the jump for a repeat path. */
  openTarget?: PendingCodeOpen;
  onQueueModeChange: (mode: CodeQueueMode) => void;
  onReviewOpenChange: (open: boolean) => void;
  onTerminalOpenChange: (open: boolean) => void;
  onSelectSession?: (sessionId: string) => void;
  /** Receives the picker's unmatched query, which seeds the kickoff prompt. */
  onNewSession?: (seed: string) => void;
  onJumpToSession: (sessionId: string, familiarId?: string | null) => void;
  /** Re-poll the enriched session list (branch/worktree chips) after inspector mutations. */
  onRefresh?: () => void;
  onInitialTabHandled?: () => void;
  /** Back to the review list, from the session row's leading button. */
  onBack?: () => void;
}) {
  const workRoot = codeSessionWorkRoot(row);
  const pr = row.pullRequest;
  const prRepo = pr?.repo ?? null;
  const prNumber = pr?.number ?? null;
  const running = codeSessionActivity(row) === "running";
  const handledOpenRef = useRef<PendingCodeOpen | null>(null);
  const handledInitialTabRef = useRef<CodeWorkbenchTab | null>(null);

  // ── Layout state ───────────────────────────────────────────────────────────
  // Measured against the workbench's OWN body, not the viewport: this renders
  // inside the role-surface host beside the app sidebar and can be placed in a
  // split, so the viewport says nothing useful about the width the three
  // columns actually got. `useIsMobile` only stands in for the frames before
  // the first measurement lands.
  const roomRef = useRef<HTMLDivElement | null>(null);
  const measuredWidth = useMeasuredWidth(roomRef);
  const deskRef = useRef<HTMLDivElement | null>(null);
  // Measure the space shared by the columns and terminal independently of the drawer animation.
  const workAreaRef = useRef<HTMLDivElement | null>(null);
  const workAreaHeight = useMeasuredHeight(workAreaRef);
  const isMobile = useIsMobile();
  const roomWidth = measuredWidth ?? (isMobile ? 390 : 1200);

  const [railTab, setRailTab] = useState<CodeRailTab>(() =>
    codeRailTabForWorkbenchTab(initialTab) ?? "changes",
  );
  const [railWidth, setRailWidth] = useState(CODE_RAIL_DEFAULT_WIDTH_PX);
  const [treeChangedOnly, setTreeChangedOnly] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  // The frame's `prFull`: the reader replaces the columns, and the room keeps
  // your file, your rail width and your step for the trip back. It holds the
  // PR it opened (#5745): a sessions poll that briefly loses `pullRequest`
  // (a failed revalidation) used to leave every column and the reader null,
  // a blank desk with no way back.
  const [prFull, setPrFull] = useState<{ repo: string; number: number } | null>(null);
  // The PR merged from the rail's Pull request tab, `repo#number` (#6913).
  // Held here, not in the tab, so the header chip says merged in the same
  // render as the tab does, before the sessions poll catches up.
  const [mergedPrKey, setMergedPrKey] = useState<string | null>(null);
  // Bumped when the inspector changes the session's git state: the open file
  // is read again even if it is not in the changes list (#5745).
  const [viewerRefresh, setViewerRefresh] = useState(0);
  const [keysOpen, setKeysOpen] = useState(false);
  const inspectorAnchor = useRef<HTMLButtonElement | null>(null);
  // On a phone the inspector opens from the session menu, under its trigger.
  const pickerTrigger = useRef<HTMLButtonElement | null>(null);

  // The inspector's actions change the session's branch or worktree: re-poll
  // the session list (the host's onRefresh) and read the open file again
  // (#5745). It used to reload only the GitHub task feed. The changes views
  // hear it from the inspector itself.
  const onInspectorChanged = useCallback(() => {
    onRefresh?.();
    setViewerRefresh((tick) => tick + 1);
  }, [onRefresh]);

  // Opening the inspector moves focus into it (#5745): it is portaled after
  // the whole desk, so Tab reached it only after every other control. Its
  // controls can arrive after a fetch, so the panel itself takes focus when
  // none is there yet.
  useEffect(() => {
    if (!inspectorOpen) return;
    const frame = requestAnimationFrame(() => {
      const panel = document.querySelector<HTMLElement>(".code-room__inspector");
      const control = panel?.querySelector<HTMLElement>(
        'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      );
      (control ?? panel)?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [inspectorOpen]);

  // Full PR view by keyboard (#5745): the reader focuses its own Back control
  // when it mounts (it loads lazily), and Back returns to the control that
  // opened it. Both used to drop focus on the page.
  const openFullPr = useCallback((repo: string, number: number) => {
    setPrFull({ repo, number });
  }, []);
  const closeFullPr = useCallback(() => {
    setPrFull(null);
    requestAnimationFrame(() => {
      const opener =
        roomRef.current?.querySelector<HTMLElement>(".code-rail__full") ??
        roomRef.current?.querySelector<HTMLElement>('[data-testid="code-review-rail"] [role="tab"][aria-selected="true"]');
      opener?.focus();
    });
  }, []);

  // Keep the rail inside the room when the room itself is resized.
  useEffect(() => {
    setRailWidth((width) => clampCodeRailWidth(width, roomWidth));
  }, [roomWidth]);

  // ── Narrow rooms drill in (cave-k3a9u, kept) ───────────────────────────────
  // Measured against the room's own box, never the viewport: the Room renders
  // inside the role-surface host beside the app sidebar and can be placed in a
  // split, so viewport width systematically overstates what it actually got.
  // Three crushed columns is the failure this prevents.
  const fitsSplit = codeWorkbenchFitsSplit(measuredWidth, isMobile);
  // On a phone held upright (#6915, decision 16 on #6910) the session row's
  // chips and actions live in the session menu and the follow-up field rests
  // on one line: each step keeps half the screen. The viewport stands in only
  // until the room is measured.
  const phoneViewport = useMediaQuery("(max-width: 768px)");
  const phoneChrome = codeWorkbenchPhoneChrome(measuredWidth, phoneViewport);
  const initialTabNeedsMeasuredLayout = (initialTab === "files" || initialTab === "terminal") && measuredWidth === null && typeof ResizeObserver !== "undefined" && !isMobile;
  const [step, setStep] = useState<CodeWorkbenchStep>("source");
  const { announce } = useAnnouncer();
  // Tab ↔ panel wiring (#5729): the steps, the open files and the viewer each
  // need ids the other side can point at.
  const deskId = useId();
  const stepTabId = (id: CodeWorkbenchStep) => `${deskId}-step-${id}`;
  const stepPanelId = (id: CodeWorkbenchStep) => `${deskId}-step-panel-${id}`;
  const stepPanel = (id: CodeWorkbenchStep) =>
    fitsSplit ? {} : { id: stepPanelId(id), role: "tabpanel" as const, "aria-labelledby": stepTabId(id) };
  const fileTabPrefix = `${deskId}-file`;
  const viewerPanelId = `${deskId}-viewer`;
  const stepTabRefs = useRef(new Map<CodeWorkbenchStep, HTMLButtonElement>());
  const announcedStepRef = useRef<CodeWorkbenchStep | null>(null);
  // Announced from an effect, never from inside a setState updater — React
  // re-invokes updaters while rendering, and writing to the live region there
  // is a render-phase setState on another component.
  useEffect(() => {
    if (announcedStepRef.current === step) return;
    announcedStepRef.current = step;
    // Silent while all three columns are showing — the step means nothing then.
    if (fitsSplit) return;
    announce(CODE_STEP_ANNOUNCEMENT[step]);
  }, [announce, fitsSplit, step]);

  // Where focus lands in a step (#5795): the active file tab or the viewer's
  // header for Source, the rail's selected tab for Review, the tree for Files.
  // Looked up for a few frames, since the step mounts after this call and the
  // tree lists itself only after its first load. ⌘⇧F `force`s it: that key
  // says "focus the tree". Otherwise it acts only while focus is on the page.
  const landStepFocus = useCallback((target: CodeWorkbenchStep, force = false) => {
    let frames = 0;
    const attempt = () => {
      const active = document.activeElement;
      if (!force && active && active !== document.body) return;
      const room = roomRef.current;
      let element: HTMLElement | null | undefined;
      if (target === "files") {
        // The tree, or the changed-only list when that filter is on. Looked
        // up one at a time: a combined selector returns the first match in
        // document order, which is always the filter button above both
        // (#5737 review).
        const column = room?.querySelector<HTMLElement>(".code-room__tree");
        element =
          column?.querySelector<HTMLElement>('[role="tree"]') ??
          column?.querySelector<HTMLElement>(".code-tree__changed-row");
      } else if (target === "source") {
        element =
          room?.querySelector<HTMLElement>('[data-testid="code-open-file-tabs"] [role="tab"][aria-selected="true"]') ??
          room?.querySelector<HTMLElement>(".code-room__viewer .workspace-rail__preview-head");
      } else if (target === "terminal") {
        // The shell takes focus itself once it starts; until then, its bar.
        element = deskRef.current?.querySelector<HTMLElement>(".code-term__bar");
      } else {
        element = room?.querySelector<HTMLElement>('[data-testid="code-review-rail"] [role="tab"][aria-selected="true"]');
      }
      if (element) element.focus();
      else if (++frames < 30) requestAnimationFrame(attempt);
      else if (target === "files") room?.querySelector<HTMLElement>(".code-room__tree .code-tree__filter")?.focus();
      else stepTabRefs.current.get(target)?.focus();
    };
    requestAnimationFrame(attempt);
  }, []);
  // A step change made from inside a step (#5795): the narrow desk unmounts
  // the step that held focus, and choosing a file, ⌘⇧C or ⌘⇧R, hiding the
  // rail and Next unviewed each left keyboard users on <body>. When the
  // control that last had focus in the columns went with its step, focus
  // lands in the new one. The step tabs sit outside the columns and keep it.
  const lastBodyFocusRef = useRef<HTMLElement | null>(null);
  const shownStepRef = useRef(step);
  useEffect(() => {
    if (shownStepRef.current === step) return;
    shownStepRef.current = step;
    const last = lastBodyFocusRef.current;
    if (fitsSplit || !last || last.isConnected) return;
    landStepFocus(step);
  }, [fitsSplit, landStepFocus, step]);

  // ── Selected file ──────────────────────────────────────────────────────────
  // Tabs, viewed ticks and the draft are remembered per session (#5718):
  // CodeView remounts this workbench for every session it shows, so without
  // the memory a round trip to another session threw the reader's work away.
  // Unsaved drafts under this session's root get a tab (#5756): a draft
  // recovered after a reload or a desktop restart is otherwise invisible,
  // since the tab memory itself doesn't survive one.
  const [initialOpenFiles] = useState<CodeOpenFiles>(() =>
    withDraftTabs(codeDeskMemory.read(row.id)?.openFiles ?? emptyCodeOpenFiles(), fileEditDrafts.dirtyPaths(), workRoot),
  );
  const [selectedPath, setSelectedPath] = useState<string | null>(initialOpenFiles.active);
  const [focusLine, setFocusLine] = useState<number | null>(null);
  const [rangeLabel, setRangeLabel] = useState<string | null>(null);
  // Open-file tabs (#5705): per session, bounded, the viewer's own history.
  const [openFiles, setOpenFiles] = useState<CodeOpenFiles>(initialOpenFiles);
  // The file shown as its source rather than its diff (#6912). A changed file
  // opens on its diff each time it is opened; Source holds until then.
  const [sourceView, setSourceView] = useState<string | null>(null);
  // Review state is per session: carrying one session's ticks into another
  // would certify files nobody looked at. Restoring a session's OWN ticks is
  // safe — each is recorded against the file's diffstat, so a file that
  // changed while you were away reads as unviewed again.
  const [viewed, setViewed] = useState<CodeRailViewedState>(() => codeDeskMemory.read(row.id)?.viewed ?? {});
  const [reviewFocus, setReviewFocus] = useState<{ path: string; nonce: number } | null>(null);
  // One workbench per session: CodeView keys this component by session id,
  // so `row.id` is fixed for the life of a mount and the state above is seeded
  // from that session's memory exactly once (#5729). A `[row.id]` effect that
  // re-applied the memory used to sit here; it never ran for a real switch,
  // and under StrictMode's mount, unmount, mount it reset the rail focus a
  // routed diff open had just set, so the handed-off file arrived collapsed.
  useEffect(() => {
    codeDeskMemory.write(row.id, { openFiles, viewed });
  }, [openFiles, row.id, viewed]);

  const panels = resolveCodeWorkbenchPanels({
    row,
    reviewOpen,
    terminalOpen,
    initialTab:
      handledInitialTabRef.current === initialTab ? undefined : initialTab,
    openTarget:
      openTarget && handledOpenRef.current === openTarget ? undefined : openTarget,
  });

  const openFilesRef = useRef(openFiles);
  openFilesRef.current = openFiles;
  const openPath = useCallback(
    (path: string) => {
      const given = path.startsWith("/") ? path : absolutePath(workRoot, path);
      // One file, one tab and one draft (#5795): the tree spells a name as
      // the disk stores it (decomposed on macOS), the change list as git
      // reports it (precomposed), and the two opened twice, each with its
      // own edit. A tab or an edit already open under the other spelling is
      // the one used; the spelling itself is what reads and writes the file.
      const absolute =
        openFilesRef.current.paths.find((open) => sameCodePath(open, given)) ?? fileEditDrafts.get(given)?.path ?? given;
      setSelectedPath(absolute);
      setFocusLine(null);
      setRangeLabel(null);
      setSourceView(null);
      setOpenFiles((current) => openCodeFile(current, absolute));
      return absolute;
    },
    [workRoot],
  );

  // Switching tabs keeps the strip; a routed line/range belongs to the open
  // that carried it, so leaving that tab drops it.
  const selectTab = useCallback((path: string) => {
    setOpenFiles((current) => openCodeFile(current, path));
    setSelectedPath(path);
    setFocusLine(null);
    setRangeLabel(null);
    setSourceView(null);
  }, []);
  const closeTab = useCallback((path: string) => {
    // Closing keeps an unsaved edit (#5745); say so, since the tab that showed
    // its marker is gone.
    if (isDraftDirty(fileEditDrafts.get(path))) {
      announce(`Closed ${path.split("/").pop() ?? path}. Its unsaved changes are kept; open it again to continue.`);
    }
    setOpenFiles((current) => {
      const next = closeCodeFile(current, path);
      if (next === current) return current;
      if (current.active === path) {
        setSelectedPath(next.active);
        setFocusLine(null);
        setRangeLabel(null);
        setSourceView(null);
      }
      return next;
    });
  }, [announce]);
  const cycleTab = useCallback((direction: 1 | -1) => {
    setOpenFiles((current) => {
      const next = cycleCodeFile(current, direction);
      if (next !== current && next.active) {
        setSelectedPath(next.active);
        setFocusLine(null);
        setRangeLabel(null);
        setSourceView(null);
      }
      return next;
    });
  }, []);

  // A routed open outranks whatever the room was showing: a diff jump selects
  // the review rail, a file open selects the file — and either one reopens a
  // closed rail (and drills the narrow room to the right step) so the routed
  // target is actually visible rather than silently correct behind something.
  useEffect(() => {
    if (initialTabNeedsMeasuredLayout) return;
    if (!initialTab) return;
    if (handledInitialTabRef.current === initialTab) return;
    handledInitialTabRef.current = initialTab;
    const nextRailTab = codeRailTabForWorkbenchTab(initialTab);
    if (initialTab === "terminal") {
      onTerminalOpenChange(true);
      // On a narrow desk the terminal is a step (#6915).
      if (!fitsSplit) setStep("terminal");
    }
    if (initialTab === "files" && !fitsSplit) setStep("files");
    if (nextRailTab) {
      setRailTab(nextRailTab);
      onReviewOpenChange(true);
      setStep("review");
    }
    onInitialTabHandled?.();
  }, [fitsSplit, initialTab, initialTabNeedsMeasuredLayout, onInitialTabHandled, onReviewOpenChange, onTerminalOpenChange]);

  useEffect(() => {
    if (!openTarget) return;
    // Once per routed open (#5729). CodeView keeps the target set until the
    // reader switches session and passes `onReviewOpenChange` as a fresh arrow
    // each render, so without this every re-render (a sessions poll, hiding
    // the rail) replayed the open: the rail could not be hidden, and the
    // viewer jumped back to the routed file over whatever was open.
    // Tracked by identity, not by nonce: producers mint nonces from
    // Date.now(), so two opens in one millisecond could share one.
    if (handledOpenRef.current === openTarget) return;
    handledOpenRef.current = openTarget;
    if (openTarget.kind === "changes") {
      setRailTab("changes");
      onReviewOpenChange(true);
      setStep("review");
      const focusPath = openTarget.path;
      if (focusPath) setReviewFocus((current) => ({ path: focusPath, nonce: (current?.nonce ?? 0) + 1 }));
    } else if (openTarget.path) {
      const opened = openPath(openTarget.path);
      setFocusLine(openTarget.line ?? null);
      // A handed-over line or range is a place in the source (#6912).
      if (openTarget.line != null || openTarget.origin?.selectionLabel) setSourceView(opened);
      setStep("source");
    }
    setRangeLabel(openTarget.origin?.selectionLabel ?? null);
  }, [onReviewOpenChange, openPath, openTarget]);

  const changes = useWorktreeChanges(workRoot, running);
  // One notice for a session with no folder, or one gone from disk (#5781),
  // instead of the tree, the rail and the header each failing on their own,
  // with Retry buttons that could never work.
  const rootNotice: { icon: "ph:folder" | "ph:warning"; headline: string; subtitle: string; retry: boolean } | null = !workRoot.trim()
    ? {
        icon: "ph:folder",
        headline: "This session has no project folder",
        subtitle: "There are no files or changes to review here.",
        retry: false,
      }
    : changes.missingRoot
      ? {
          icon: "ph:warning",
          headline: "This session's folder is no longer on disk",
          subtitle: workRoot,
          retry: true,
        }
      : null;

  // ── The terminal as a step (#6915) ─────────────────────────────────────────
  // On a desk too narrow for the split the terminal is the last step, not a
  // drawer stacked over the step you are reading: on a phone that left the
  // step about 60px. The step shows the desk's one drawer, filling the work
  // area, so the shell still never unmounts. Not over the full PR view or the
  // folder notice, which hide the steps: there, as on a wide desk, the drawer
  // keeps its own open state.
  const terminalAsStep = !fitsSplit && !prFull && !rootNotice;
  const terminalShown = terminalAsStep ? step === "terminal" : panels.terminalOpen;
  // The step the terminal goes back to when it is closed.
  const readingStepRef = useRef<CodeWorkbenchStep>("source");
  useEffect(() => {
    if (step !== "terminal") readingStepRef.current = step;
  }, [step]);
  // Everything that opens or closes the terminal — its bar, the terminal key
  // — selects the Terminal step on a narrow desk, and leaves it for the step
  // it came from.
  const setTerminalOpen = useCallback(
    (open: boolean) => {
      if (!terminalAsStep) onTerminalOpenChange(open);
      else setStep(open ? "terminal" : readingStepRef.current);
    },
    [onTerminalOpenChange, terminalAsStep],
  );

  // The tree and the tabs resolve change paths against the same base.
  const changesBase = changes.repoRoot || workRoot;
  // Keyed by each tab's own spelling, matched in one Unicode form (#5795): a
  // tab opened from the tree's decomposed name lost its letter.
  const tabStatus = useMemo(() => {
    const byFile = new Map<string, string>();
    for (const file of changes.files) {
      byFile.set(absolutePath(changesBase, file.path).normalize("NFC"), STATUS_LETTER[file.status] ?? "M");
    }
    const map = new Map<string, string>();
    for (const path of openFiles.paths) {
      const letter = byFile.get(path.normalize("NFC"));
      if (letter) map.set(path, letter);
    }
    return map;
  }, [changes.files, changesBase, openFiles.paths]);
  const activeTabIndex = openFiles.active ? openFiles.paths.indexOf(openFiles.active) : -1;
  // The open file's version in the live changes list. When the agent rewrites
  // it (or a revert restores it), the viewer reads it again (#5745).
  // It is also what makes the open file a changed one, shown as its diff (#6912).
  const selectedChange = useMemo(() => {
    if (!selectedPath) return null;
    // Either spelling (#5795): a file opened by its decomposed name never read
    // the agent's rewrite again.
    return changes.files.find((file) => sameCodePath(absolutePath(changesBase, file.path), selectedPath)) ?? null;
  }, [changes.files, changesBase, selectedPath]);
  const selectedChangeVersion = selectedChange?.changeVersion ?? null;
  // Files with unsaved edits, for the tab marker: the tabs' own spellings
  // of the drafts' files (#5795).
  const draftPaths = useSyncExternalStore(fileEditDrafts.subscribe, fileEditDrafts.dirtyPaths, fileEditDrafts.dirtyPaths);
  const dirtyPaths = useMemo(() => {
    const drafted = new Set([...draftPaths].map((path) => path.normalize("NFC")));
    return new Set(openFiles.paths.filter((path) => drafted.has(path.normalize("NFC"))));
  }, [draftPaths, openFiles.paths]);

  // Unsaved edits under a folder that's gone (#5795). The notice replaces the
  // tree, the tabs and the viewer, so an edit open when the folder went had no
  // editor and no Copy edit, and ⌘S said to open a file that couldn't be. The
  // notice lists them, each with Copy edit and Discard.
  const goneDrafts = useMemo(() => {
    if (!changes.missingRoot || !workRoot.trim()) return [];
    const prefix = `${workRoot.replace(/\/+$/, "")}/`.normalize("NFC");
    return [...draftPaths].filter((path) => path.normalize("NFC").startsWith(prefix));
  }, [changes.missingRoot, draftPaths, workRoot]);
  const goneDraftsRef = useRef(goneDrafts);
  goneDraftsRef.current = goneDrafts;
  const [copiedDraft, setCopiedDraft] = useState<string | null>(null);
  const goneDraftLabel = useCallback(
    (path: string) => {
      const root = `${workRoot.replace(/\/+$/, "")}/`;
      return path.startsWith(root) ? path.slice(root.length) : path;
    },
    [workRoot],
  );
  const copyGoneDraft = useCallback((path: string) => {
    const draft = fileEditDrafts.get(path);
    if (!draft) return;
    void copyText(draft.content).then((ok) => {
      if (!ok) return;
      setCopiedDraft(path);
      window.setTimeout(() => setCopiedDraft((current) => (current === path ? null : current)), 1500);
    });
  }, []);
  const discardGoneDraft = useCallback(
    (path: string, index: number) => {
      fileEditDrafts.discard(path);
      announce(`Discarded the unsaved edit to ${goneDraftLabel(path)}.`);
      // Its row goes with the button that had focus: the next edit's Copy,
      // or Check again when none is left.
      requestAnimationFrame(() => {
        const active = document.activeElement;
        if (active && active !== document.body) return;
        const rows = roomRef.current?.querySelectorAll<HTMLElement>(".code-room__gone-draft") ?? [];
        const row = rows[Math.min(index, rows.length - 1)];
        (row?.querySelector<HTMLElement>("button") ?? roomRef.current?.querySelector<HTMLElement>(".ui-empty-state-actions button"))?.focus();
      });
    },
    [announce, goneDraftLabel],
  );
  const selectedRelative = useMemo(() => {
    if (!selectedPath) return null;
    const base = changesBase.replace(/\/$/, "");
    return selectedPath.startsWith(`${base}/`) ? selectedPath.slice(base.length + 1) : selectedPath;
  }, [changesBase, selectedPath]);

  // ── Review progress (#5705) ────────────────────────────────────────────────
  const toggleViewed = useCallback((file: ChangedFile) => {
    setViewed((current) => toggleCodeRailViewed(current, codeRailShapeOf(file)));
  }, []);
  const railFileShapes = useMemo(
    () => changes.files.map(codeRailShapeOf),
    [changes.files],
  );
  const viewedCount = countCodeRailViewed(viewed, railFileShapes);

  // ── One snapshot (#5720 review, reworked for #5729) ────────────────────────
  // The changes panel keeps its own fetch — it owns the commit, revert and
  // error states — and the panel is where the reader's own actions land
  // (revert, commit, Refresh). So the panel leads: each time ITS snapshot
  // changes and disagrees with the room's, the room refetches once. Nothing
  // else triggers it, which bounds the work by the panel's own updates.
  // The first version refetched BOTH on any disagreement: the panel's initial
  // `[]` forced a round on every mount, a list left behind by an unmounted
  // panel forced one on every room update, and a worktree under continuous
  // writes kept producing fresh disagreements.
  const [panelFiles, setPanelFiles] = useState<ChangedFile[] | null>(null);
  const panelKey = useMemo(
    () => (panelFiles ? codeChangeSnapshotKey(panelFiles.map(codeRailShapeOf)) : null),
    [panelFiles],
  );
  const roomKeyRef = useRef("");
  // Computed once per list, not on every render (#5745): it sorts and joins
  // every path, and the desk re-renders on each poll and each drag frame.
  const roomKey = useMemo(() => codeChangeSnapshotKey(railFileShapes), [railFileShapes]);
  roomKeyRef.current = roomKey;
  const refreshRoomRef = useRef(changes.refresh);
  refreshRoomRef.current = changes.refresh;
  useEffect(() => {
    if (panelKey === null || panelKey === roomKeyRef.current) return;
    refreshRoomRef.current();
  }, [panelKey]);
  const reviewProgress = codeDeskReviewProgress(viewedCount, changes.files.length);
  const nextUnviewedShape = nextUnviewedCodeFile(railFileShapes, viewed, selectedRelative);
  const nextUnviewed = nextUnviewedShape ? changes.files.find((file) => file.path === nextUnviewedShape.path) ?? null : null;
  const openNextUnviewed = useCallback(() => {
    if (!nextUnviewed) return;
    openPath(absolutePath(changesBase, nextUnviewed.path));
    setFocusLine(null);
    setRangeLabel(null);
    setRailTab("changes");
    onReviewOpenChange(true);
    setReviewFocus((current) => ({ path: nextUnviewed.path, nonce: (current?.nonce ?? 0) + 1 }));
    if (!fitsSplit) setStep("source");
    announce(`Opened ${nextUnviewed.path}.`);
  }, [announce, changesBase, fitsSplit, nextUnviewed, onReviewOpenChange, openPath]);

  // ── The open file's diff (#6912) ───────────────────────────────────────────
  // A changed file opens in the viewer as its diff, rendered as the rail's
  // expanded row renders it; Source shows the file itself. The diff is read
  // only while it is what the viewer shows, and again when the file changes.
  // The same file read again keeps its diff on screen until the new one lands.
  const viewerShown = !rootNotice && !prFull && (fitsSplit || step === "source");
  const viewMode: RailFileViewMode = selectedChange && sourceView !== selectedPath ? "diff" : "source";
  const diffPath = selectedChange?.path ?? null;
  const diffSig = selectedChange
    ? `${selectedChange.status}:${selectedChange.insertions ?? 0}:${selectedChange.deletions ?? 0}:${selectedChange.changeVersion ?? ""}`
    : null;
  const wantDiff = viewerShown && viewMode === "diff";
  const [viewerDiff, setViewerDiff] = useState<{ path: string; sig: string; state: DiffState } | null>(null);
  const viewerDiffRef = useRef(viewerDiff);
  viewerDiffRef.current = viewerDiff;
  useEffect(() => {
    if (!wantDiff || diffPath === null || diffSig === null || !workRoot.trim()) return;
    const held = viewerDiffRef.current;
    if (held && held.path === diffPath && held.sig === diffSig && !held.state.loading && !held.state.error) return;
    let cancelled = false;
    if (!held || held.path !== diffPath) setViewerDiff({ path: diffPath, sig: diffSig, state: { loading: true } });
    void fetchSessionFileDiff(fetch, workRoot, diffPath)
      .then((json) => {
        if (cancelled) return;
        setViewerDiff({ path: diffPath, sig: diffSig, state: { loading: false, sig: diffSig, diff: json.diff, truncated: json.truncated } });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        // A failed re-read keeps the diff already on screen.
        setViewerDiff((current) =>
          current && current.path === diffPath && current.state.diff !== undefined
            ? current
            : { path: diffPath, sig: diffSig, state: { loading: false, error: err instanceof Error ? err.message : String(err) } },
        );
      });
    return () => {
      cancelled = true;
    };
  }, [diffPath, diffSig, wantDiff, workRoot]);
  const onViewModeChange = useCallback(
    (mode: RailFileViewMode) => setSourceView(mode === "source" ? selectedPath : null),
    [selectedPath],
  );
  const viewerDiffState = viewerDiff && viewerDiff.path === diffPath ? viewerDiff.state : undefined;
  const fileDiff = useMemo(
    () => (diffPath ? { mode: viewMode, onModeChange: onViewModeChange, state: viewerDiffState, label: diffPath } : null),
    [diffPath, onViewModeChange, viewMode, viewerDiffState],
  );

  // A desk wide enough for the split opens a session with unviewed changes on
  // the first one (#6912), not on an empty viewer. Once per visit, and only
  // into an empty viewer: a file already open, or a routed open, is left
  // alone. Not on the narrow desk (a phone), whose steps choose what shows.
  const autoOpenedRef = useRef(false);
  useEffect(() => {
    if (autoOpenedRef.current || measuredWidth === null || !changes.loaded) return;
    autoOpenedRef.current = true;
    if (!fitsSplit || rootNotice || selectedPath || openTarget || !changes.ok) return;
    // A deleted file has no source to fall back to; the launchpad skips them too.
    const candidates = changes.files.filter((file) => file.status !== "deleted").map(codeRailShapeOf);
    const first = nextUnviewedCodeFile(candidates, viewed, null);
    if (first) openPath(absolutePath(changesBase, first.path));
  }, [changes.files, changes.loaded, changes.ok, changesBase, fitsSplit, measuredWidth, openPath, openTarget, rootNotice, selectedPath, viewed]);

  // ── Shortcuts ──────────────────────────────────────────────────────────────
  const [keymap, setKeymap] = useState<Record<CodeShortcutId, string>>(defaultCodeKeymap);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(CODE_SHORTCUT_STORAGE_KEY);
      if (raw) setKeymap(mergeCodeKeymap(JSON.parse(raw)));
    } catch {
      /* a corrupt keymap falls back to defaults rather than blocking the room */
    }
  }, []);
  // The terminal toggle as the desk binds it: the drawer bar's hint and the
  // key a focused terminal hands back (#5729). Read through a ref so the
  // terminal never needs re-creating when the binding changes.
  const [apple, setApple] = useState(false);
  useEffect(() => {
    setApple(/Mac|iPhone|iPad|iPod/.test(navigator.platform));
  }, []);
  const terminalHint = useMemo(() => codeComboChips(keymap.terminal, apple), [apple, keymap.terminal]);
  const keymapRef = useRef(keymap);
  keymapRef.current = keymap;
  const terminalReleaseKey = useCallback(
    (event: KeyboardEvent) =>
      event.type === "keydown" && codeShortcutForCombo(keymapRef.current, codeComboFromEvent(event)) === "terminal",
    [],
  );
  const updateKeymap = useCallback((next: Record<CodeShortcutId, string>) => {
    setKeymap(next);
    try {
      window.localStorage.setItem(CODE_SHORTCUT_STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* private mode / quota — the binding still applies for this session */
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      // Nothing behind a dialog, and nothing from outside the desk (#5795):
      // with the Keyboard shortcuts dialog open, Alt+↑ switched the file
      // behind it, ⌘P opened the picker over it, and ⌘⇧F took focus out of
      // it to a tree row. A key pressed with focus on the page itself (it
      // fell to <body>) is still the desk's.
      if (keysOpen || !isCodeDeskKeyOrigin(event.target, deskRef.current)) return;
      // Never steal a plain keystroke from a field — the composer, the
      // picker's filter, the editor — nor anything from a focused TERMINAL
      // pane, where Ctrl+P and Ctrl+C belong to the shell. The exceptions are
      // the drawer's own toggle, which a focused terminal hands back (#5729),
      // and a ⌘ chord in a field, which the browser otherwise took (#5795);
      // the rules live in one predicate so the room and the terminal cannot
      // disagree.
      const combo = codeComboFromEvent(event);
      const action = codeShortcutForCombo(keymap, combo);
      if (!isCodeShortcutAllowed(event.target, action, combo)) return;
      event.preventDefault();
      if (action === "help") setKeysOpen((open) => !open);
      else if (action === "terminal") {
        const leavingTerminal =
          terminalShown &&
          event.target instanceof Element &&
          Boolean(event.target.closest(".code-term__drawer"));
        setTerminalOpen(!terminalShown);
        // Closing hides the drawer (inert), which would drop focus on the
        // page; land it on the bar that reopens the drawer instead.
        if (leavingTerminal) {
          requestAnimationFrame(() => deskRef.current?.querySelector<HTMLElement>(".code-term__bar")?.focus());
        }
      }
      else if (action === "changes" || action === "pr") {
        setRailTab(action);
        onReviewOpenChange(true);
        // In the narrow layout the rail is a step; switching tab behind a
        // hidden step did nothing visible (#5729).
        if (!fitsSplit) setStep("review");
      } else if (action === "files") {
        if (!fitsSplit) setStep("files");
        // The tree, or the changed-only list, or at last the filter above
        // them, from wherever focus is.
        landStepFocus("files", true);
      } else if (action === "outline") {
        roomRef.current
          ?.querySelector<HTMLElement>('.workspace-rail__preview-action[aria-expanded]')
          ?.click();
      } else if (action === "prompt") {
        deskRef.current?.querySelector<HTMLTextAreaElement>(".code-composer textarea")?.focus();
      } else if (action === "picker") {
        deskRef.current?.querySelector<HTMLElement>(".code-picker__trigger")?.click();
      } else if (action === "next-file") {
        cycleTab(1);
      } else if (action === "previous-file") {
        cycleTab(-1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cycleTab, fitsSplit, keymap, keysOpen, landStepFocus, onReviewOpenChange, setTerminalOpen, terminalShown]);

  // ⌘S with the viewer away (#5781): the narrow Files and Review steps and
  // the full PR view unmount it, and ⌘S opened the browser's Save page even
  // with an edit open. It never does now. Where the viewer is, it saves.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "s" || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.defaultPrevented) return;
      if (deskRef.current?.querySelector(".code-room__viewer")) return; // the viewer's own handler saves
      // The desk's key only from the desk (#5795), as the viewer's is.
      if (!isCodeDeskKeyOrigin(event.target, deskRef.current)) return;
      event.preventDefault();
      // Not "open it" when it can't be (#5795): the folder is gone.
      if (goneDraftsRef.current.length > 0) {
        announce("This session's folder is no longer on disk, so its unsaved edits can't be saved. Copy them from the list.");
      } else if (fileEditDrafts.hasDirty()) announce("Open the edited file to save it.");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [announce]);

  const changedFiles = useMemo(() => changes.files, [changes.files]);
  const identity = codeDeskIdentity(row, changes, mergedPrKey);
  // Nothing of the old changes while the notice shows (#5795): with the
  // folder gone, the header still read "+17 −3 · 0 of 2 viewed", and the dock
  // offered to review changes that were no longer anywhere. The session
  // list's figure is no better a witness then.
  const diffChip = rootNotice ? null : identity.diff;
  // The session's identity chips: on the session row, or on a phone in the
  // session menu with the row's actions (#6915, decision 16 on #6910), so the
  // steps get the height. Each keeps its words and its action there.
  const identityChips = (
    <>
      {identity.branch ? (
        // The whole name in its tooltip (#5795): a long one is cut
        // short with an ellipsis rather than running over the actions.
        <span
          className="code-room__chip"
          title={`${describeHiddenUnicode(identity.branch.name)}\n${workRoot}`}
          data-testid="code-desk-branch"
        >
          <Icon name="ph:git-branch" width={11} height={11} aria-hidden />
          <span className="code-room__chip-value"><HiddenUnicodeText text={identity.branch.name} /></span>
          {identity.branch.worktree ? <span className="code-room__chip-note">worktree</span> : null}
        </span>
      ) : null}
      {identity.pr ? (
        identity.pr.url ? (
          <a
            className="focus-ring code-room__chip code-room__chip--link"
            data-tone={identity.pr.tone}
            data-state={identity.pr.state}
            data-testid="code-desk-pr"
            href={identity.pr.url}
            target="_blank"
            rel="noreferrer"
          >
            <Icon name={identity.pr.state === "merged" ? "ph:git-merge" : "ph:git-pull-request"} width={11} height={11} aria-hidden />
            <span className="code-room__chip-value">{identity.pr.label}</span>
            <span className="code-room__chip-state">{identity.pr.state}</span>
          </a>
        ) : (
          <span
            className="code-room__chip"
            data-tone={identity.pr.tone}
            data-state={identity.pr.state}
            data-testid="code-desk-pr"
          >
            <Icon name="ph:git-pull-request" width={11} height={11} aria-hidden />
            <span className="code-room__chip-value">{identity.pr.label}</span>
            <span className="code-room__chip-state">{identity.pr.state}</span>
          </span>
        )
      ) : null}
      {diffChip ? (
        <span
          className="code-room__chip"
          data-testid="code-desk-diffstat"
          // The tooltip reads the same figure the chip prints (#5720 review).
          title={`${diffChip.additions} added, ${diffChip.deletions} removed`}
        >
          <Icon name="ph:git-diff" width={11} height={11} aria-hidden />
          <span className="code-rail__add">+{diffChip.additions}</span>
          <span className="code-rail__del">&minus;{diffChip.deletions}</span>
        </span>
      ) : null}
      {reviewProgress && !rootNotice ? (
        <span className="code-room__chip" data-testid="code-desk-progress" data-complete={viewedCount === changes.files.length ? "true" : undefined}>
          <Icon name="ph:eye" width={11} height={11} aria-hidden />
          {reviewProgress}
        </span>
      ) : null}
      <span className="code-room__chip code-room__chip--muted" title={row.updated_at}>
        {relativeTime(row.updated_at)}
      </span>
    </>
  );
  const sessionMenu = phoneChrome
    ? (close: () => void) => (
        <>
          <div className="code-room__chips code-picker__session-chips">{identityChips}</div>
          <div className="code-picker__session-actions">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              leadingIcon="ph:sliders-bold"
              aria-label="Session inspector — branch, worktree, environment"
              onClick={() => {
                close();
                setInspectorOpen(true);
              }}
            >
              Session inspector
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              leadingIcon="ph:key-bold"
              onClick={() => {
                close();
                setKeysOpen(true);
              }}
            >
              Keyboard shortcuts
            </Button>
            <Button
              size="sm"
              onClick={() => {
                close();
                onJumpToSession(row.id, row.familiarId);
              }}
            >
              Open in Chat
            </Button>
          </div>
        </>
      )
    : undefined;

  return (
    <div className="code-room" data-testid="code-workbench" ref={deskRef}>
      <div className="code-room__header" data-testid="code-workbench-header" data-split={fitsSplit ? "true" : undefined}>
        <div className="code-room__identity">
          <div className="code-room__identity-row">
            {onBack ? (
              <IconButton icon="ph:arrow-left" size="sm" aria-label="Back to review" title="Back to review" onClick={onBack} />
            ) : null}
            <CodeSessionPicker
              queue={queue}
              mode={queueMode}
              selected={row}
              onModeChange={onQueueModeChange}
              onSelect={(id) => onSelectSession?.(id)}
              onCreate={onNewSession}
              triggerRef={pickerTrigger}
              session={sessionMenu}
            />
            {/* Activity is a WORD beside the dot, never the dot alone. */}
            <span
              className="code-room__pill"
              data-tone={identity.activity.tone}
              data-activity={identity.activity.kind}
              data-testid="code-desk-activity"
            >
              <span className="code-room__pill-dot" aria-hidden="true" />
              {identity.activity.word}
            </span>
          </div>
          {/* On a phone they are in the session menu instead (#6915). */}
          {phoneChrome ? null : (
            <div className="code-room__chips" data-testid="code-desk-chips">
              {identityChips}
            </div>
          )}
        </div>
        {phoneChrome ? null : (
          <div className="code-room__header-actions" role="group" aria-label="Session controls">
            <Button
              ref={inspectorAnchor}
              type="button"
              size="xs"
              variant={inspectorOpen ? "secondary" : "ghost"}
              leadingIcon="ph:sliders-bold"
              aria-expanded={inspectorOpen}
              aria-label="Session inspector — branch, worktree, environment"
              title="Session inspector — branch, worktree, environment"
              onClick={() => setInspectorOpen((open) => !open)}
            >
              Session
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              leadingIcon="ph:key-bold"
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts"
              onClick={() => setKeysOpen(true)}
            >
              Shortcuts
            </Button>
            <Button size="sm" onClick={() => onJumpToSession(row.id, row.familiarId)}>
              Open in Chat
            </Button>
          </div>
        )}
        <Popover
          open={inspectorOpen}
          onOpenChange={setInspectorOpen}
          anchorRef={phoneChrome ? pickerTrigger : inspectorAnchor}
          placement="bottom-end"
          minWidth={320}
          scrollStrategy="content"
          ariaLabel="Session inspector"
        >
          <div className="code-room__inspector" tabIndex={-1} aria-label="Session inspector">
            <CodeInspector row={row} onChanged={onInspectorChanged} />
          </div>
        </Popover>
      </div>

      {/* Narrow: a step switcher stands in for the three columns. It is the
          only control that can bring a hidden column back, so it renders
          BEFORE the body — reachable by tab from the header, not after a
          full-height file list. */}
      {/* Not over the folder notice either (#5795): it replaces every step,
          so the tabs switched nothing and named a panel that wasn't there. */}
      {fitsSplit || prFull || rootNotice ? null : (
        <div role="tablist" aria-label="Workbench step" className="code-room__steps">
          {CODE_WORKBENCH_STEPS.map((id, index) => (
            <button
              key={id}
              ref={(node) => {
                if (node) stepTabRefs.current.set(id, node);
                else stepTabRefs.current.delete(id);
              }}
              type="button"
              role="tab"
              id={stepTabId(id)}
              // "Changes pane", not "Changes": the review rail's own tabs
              // already have a Changes, and two same-named tabs on one
              // screen are indistinguishable by name (#5729).
              aria-label={`${STEP_LABEL[id]} pane`}
              aria-selected={step === id}
              // Only the shown step's panel exists to point at.
              aria-controls={step === id ? stepPanelId(id) : undefined}
              tabIndex={step === id ? 0 : -1}
              data-selected={step === id ? "true" : undefined}
              className="focus-ring code-room__step"
              onClick={() => setStep(id)}
              onKeyDown={(event) => {
                const next = codeTablistKeyTarget(event, index, CODE_WORKBENCH_STEPS.length);
                if (next === null) return;
                event.preventDefault();
                const target = CODE_WORKBENCH_STEPS[next];
                setStep(target);
                stepTabRefs.current.get(target)?.focus();
              }}
            >
              {STEP_LABEL[id]}
            </button>
          ))}
        </div>
      )}

      <div className="code-room__work-area" ref={workAreaRef}>
        <div
          className="code-room__body"
          ref={roomRef}
          data-split={fitsSplit ? "true" : undefined}
          // The Terminal step shows no column: the body gives it the room.
          data-terminal-step={terminalAsStep && step === "terminal" ? "true" : undefined}
          onFocus={(event) => { lastBodyFocusRef.current = event.target; }}
        >
          {rootNotice ? (
            <div className="code-room__root-notice">
              <EmptyState
                icon={rootNotice.icon}
                headline={rootNotice.headline}
                subtitle={rootNotice.subtitle}
                actions={rootNotice.retry ? (
                  <Button variant="secondary" size="xs" onClick={changes.refresh}>Check again</Button>
                ) : undefined}
              />
              {rootNotice.retry && goneDrafts.length > 0 ? (
                <section className="code-room__gone-drafts" aria-labelledby={`${deskId}-gone-drafts`} data-testid="code-gone-drafts">
                  <p className="code-room__gone-drafts-title" id={`${deskId}-gone-drafts`}>
                    {goneDrafts.length === 1
                      ? "One unsaved edit in this folder is kept. Copy it before you discard it."
                      : `${goneDrafts.length} unsaved edits in this folder are kept. Copy them before you discard them.`}
                  </p>
                  <ul className="code-room__gone-drafts-list">
                    {goneDrafts.map((path, index) => {
                      const label = goneDraftLabel(path);
                      return (
                        <li key={path} className="code-room__gone-draft">
                          <span className="code-room__gone-draft-name" title={describeHiddenUnicode(path)}>
                            <bdi className="[direction:ltr] [unicode-bidi:isolate]"><HiddenUnicodeText text={label} /></bdi>
                          </span>
                          {/* Named for their file, the visible word first. */}
                          <Button
                            variant="secondary"
                            size="xs"
                            aria-label={`${copiedDraft === path ? "Copied" : "Copy edit"}, ${describeHiddenUnicode(label)}`}
                            onClick={() => copyGoneDraft(path)}
                          >
                            {copiedDraft === path ? "Copied" : "Copy edit"}
                          </Button>
                          <Button
                            variant="ghost"
                            size="xs"
                            aria-label={`Discard, ${describeHiddenUnicode(label)}`}
                            onClick={() => discardGoneDraft(path, index)}
                          >
                            Discard
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ) : null}
            </div>
          ) : (
          <>
          {prFull ? (
            <LazyPrReader repo={prFull.repo} number={prFull.number} onBack={closeFullPr} />
          ) : null}
          {prFull ? null : fitsSplit || step === "files" ? (
            <div className="code-room__tree" {...stepPanel("files")}>
              <CodeWorkbenchTree
                projectRoot={workRoot}
                familiarId={row.familiarId}
                selectedPath={selectedPath}
                onSelect={(path) => {
                  openPath(path);
                  // Picking a file on a narrow room is a request to READ it —
                  // staying on the tree would look like the click did nothing.
                  if (!fitsSplit) setStep("source");
                }}
                changes={changedFiles}
                repoRoot={changes.repoRoot}
                changedOnly={treeChangedOnly}
                changesStatus={changes.loaded ? (changes.ok ? "ready" : "unavailable") : "loading"}
                onChangedOnlyChange={setTreeChangedOnly}
              />
            </div>
          ) : null}
          {prFull ? null : fitsSplit || step === "source" ? (
            <div className="code-room__viewer" {...stepPanel("source")}>
              <CodeOpenFileTabs
                paths={openFiles.paths}
                active={openFiles.active}
                status={tabStatus}
                onSelect={selectTab}
                onClose={closeTab}
                idPrefix={fileTabPrefix}
                panelId={viewerPanelId}
                dirty={dirtyPaths}
              />
              {/* The open-file tabs' panel. Without tabs there is no tablist to
                  belong to, so it is a plain container then. */}
              <div
                className="code-room__viewer-panel"
                id={viewerPanelId}
                role={activeTabIndex >= 0 ? "tabpanel" : undefined}
                aria-labelledby={activeTabIndex >= 0 ? codeOpenFileTabId(fileTabPrefix, activeTabIndex) : undefined}
              >
                <RailFilePreview
                  path={selectedPath}
                  projectRoot={workRoot}
                  familiarId={row.familiarId}
                  onOpenPath={openPath}
                  variant="workbench"
                  rangeLabel={rangeLabel}
                  initialLine={focusLine}
                  changeVersion={`${selectedChangeVersion ?? ""}|${viewerRefresh}`}
                  diff={fileDiff}
                />
              </div>
            </div>
          ) : null}
          {prFull ? null : fitsSplit || step === "review" ? (
            <CodeReviewRail
              row={row}
              projectRoot={workRoot}
              running={running}
              tab={railTab}
              onTabChange={setRailTab}
              // A rail closed to its spine while the room was wide must not
              // survive into the narrow step — the Review step would render a
              // 28px sliver with no control to recover it. The state itself is
              // left alone so returning to the split restores what you chose.
              open={fitsSplit ? panels.reviewOpen : true}
              onOpenChange={fitsSplit ? onReviewOpenChange : () => setStep("source")}
              widthPx={fitsSplit ? railWidth : roomWidth}
              onWidthChange={setRailWidth}
              roomWidthPx={roomWidth}
              // The narrow Review step fills the room: a grip and a widen
              // control there would change nothing visible (#5729).
              resizable={fitsSplit}
              stepPanel={fitsSplit ? undefined : { id: stepPanelId("review"), labelledBy: stepTabId("review") }}
              focusPath={reviewFocus?.path}
              focusNonce={reviewFocus?.nonce}
              onOpenFullPr={prRepo && prNumber != null ? () => openFullPr(prRepo, prNumber) : undefined}
              files={changes.files}
              viewed={viewed}
              onToggleViewed={toggleViewed}
              nextUnviewed={nextUnviewed}
              onOpenNextUnviewed={openNextUnviewed}
              onPanelFilesChange={setPanelFiles}
              mergedPrKey={mergedPrKey}
              onPrMerged={setMergedPrKey}
            />
          ) : null}
          </>
          )}
        </div>

        <CodeTerminalDrawer
          toggleHint={terminalHint}
          releaseKey={terminalReleaseKey}
          sessionId={row.id}
          projectRoot={workRoot}
          running={running}
          open={terminalShown}
          onOpenChange={setTerminalOpen}
          workAreaHeightPx={workAreaHeight}
          toolsInBar={fitsSplit}
          asStep={terminalAsStep}
          stepPanel={terminalAsStep && step === "terminal" ? { id: stepPanelId("terminal"), labelledBy: stepTabId("terminal") } : undefined}
        />
      </div>

      <CodeComposer
        key={row.id}
        row={row}
        initialDraft={codeDeskMemory.read(row.id)?.draft ?? ""}
        onDraftChange={(draft) => codeDeskMemory.write(row.id, { draft })}
        onJumpToSession={onJumpToSession}
        // No file and no changes to offer while the notice shows (#5795).
        contextPath={rootNotice ? null : selectedRelative}
        rangeLabel={rangeLabel}
        hasChanges={!rootNotice && changedFiles.length > 0}
        hasPr={Boolean(pr)}
        hasProject={!rootNotice}
        compact={phoneChrome}
      />

      <CodeShortcutsDialog
        open={keysOpen}
        onClose={() => setKeysOpen(false)}
        keymap={keymap}
        onChange={updateKeymap}
      />
    </div>
  );
}
