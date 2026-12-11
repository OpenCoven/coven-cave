"use client";

/**
 * CodeTerminalWorkspace — the Coding Desk's terminal center (cave-98o51).
 *
 * The middle zone of the three-zone Room: a persistent, splittable terminal
 * surface that never unmounts while the reader works in the context dock. It
 * renders the pure split tree from `@/lib/code-terminal-tree` through
 * react-resizable-panels, one {@link BottomTerminal} per leaf.
 *
 * Why every leaf stays mounted: a pane's PTY is adopted by thread id, and
 * unmounting is what loses scrollback. `visible` is true for every leaf so the
 * screen-reader mirror keeps flowing; `active` is true only for the focused
 * one, which is what drives refit + refocus.
 *
 * Broadcast input rides each pane's own transport via `TerminalWriterHandle`
 * rather than a second PTY API: the focused pane reports what the user typed
 * and this host mirrors it into the other leaves, which is why a broadcast
 * keystroke never echoes back into its source.
 *
 * Two guards the count cap does not cover (cave-uod42):
 *
 *  - splitting is refused when the focused pane is already too small to halve,
 *    measured rather than assumed, so a narrow Room never offers a split that
 *    produces an unreadable shell;
 *  - the Room's keyboard shortcuts are resolved through a pure module and
 *    ignored while the user is typing in a real text field, so no binding can
 *    quietly eat a keystroke meant for a running shell.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Group, Panel, Separator } from "react-resizable-panels";
import {
  BottomTerminal,
  type TerminalHealth,
  type TerminalWriterHandle,
} from "@/components/bottom-terminal";
import { SeparatorHandle } from "@/components/ui/separator-handle";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Icon } from "@/lib/icon";
import { useAnnouncer } from "@/components/ui/live-region";
import {
  CODE_ROOM_SHORTCUT_HINTS,
  isCodeRoomTypingTarget,
  resolveCodeRoomShortcut,
} from "@/lib/code-room-shortcuts";
import {
  MIN_TERMINAL_PANE_HEIGHT_PX,
  MIN_TERMINAL_PANE_WIDTH_PX,
  PRIMARY_TERMINAL_PANE_ID,
  canSplitPaneSize,
  canSplitTerminalPane,
  listTerminalPanes,
  nextTerminalPaneId,
  terminalBroadcastTargets,
  terminalPaneThreadId,
  type TerminalLayoutNode,
} from "@/lib/code-terminal-tree";
import { platformizeHint, useKeySymbols } from "@/lib/platform-keys";

/** Floors that keep a split pane wide/tall enough to read a shell in. Below
 *  these a terminal wraps into letter soup, so the divider stops rather than
 *  producing a pane nobody can use. Derived from the model's numbers so the
 *  divider stop and the disabled split button cannot drift apart. */
const MIN_PANE_WIDTH = `${MIN_TERMINAL_PANE_WIDTH_PX}px`;
const MIN_PANE_HEIGHT = `${MIN_TERMINAL_PANE_HEIGHT_PX}px`;

type PaneFits = { right: boolean; down: boolean };
const DEFAULT_PANE_FITS: PaneFits = { right: true, down: true };

function samePaneFits(a: Record<string, PaneFits>, b: Record<string, PaneFits>) {
  const keys = Object.keys(b);
  if (Object.keys(a).length !== keys.length) return false;
  return keys.every((key) => {
    const prev = a[key];
    return prev !== undefined && prev.right === b[key].right && prev.down === b[key].down;
  });
}

export type CodeTerminalWorkspaceProps = {
  sessionId: string;
  projectRoot: string | null;
  layout: TerminalLayoutNode;
  focusedPaneId: string;
  /** This whole zone is on-screen (false on a narrow drill-in showing context). */
  visible: boolean;
  broadcast: boolean;
  onFocusPane: (paneId: string) => void;
  onSplit: (paneId: string, direction: "horizontal" | "vertical") => void;
  onClosePane: (paneId: string) => void;
  onToggleBroadcast: () => void;
  /** Host controls for the pane bar's end — the drawer's height toggle (#5718),
   *  so the drawer needs no bar of its own above this one. */
  trailingActions?: ReactNode;
  /** Keys the host handles even while a pane has focus (#5729). */
  releaseKey?: (event: KeyboardEvent) => boolean;
  /** Where the pane bar renders (#6911): the drawer's own bar row, so the
   *  controls cost the shell no line of their own. Shown only while the
   *  workspace is visible. Without a host the bar sits above the panes. */
  toolbarHost?: HTMLElement | null;
};

export function CodeTerminalWorkspace({
  sessionId,
  projectRoot,
  layout,
  focusedPaneId,
  visible,
  broadcast,
  onFocusPane,
  onSplit,
  onClosePane,
  onToggleBroadcast,
  trailingActions,
  releaseKey,
  toolbarHost,
}: CodeTerminalWorkspaceProps) {
  const keys = useKeySymbols();
  const { announce } = useAnnouncer();
  const panes = useMemo(() => listTerminalPanes(layout), [layout]);
  const paneCount = panes.length;
  const underPaneCap = canSplitTerminalPane(layout);
  const [focusMode, setFocusMode] = useState(false);
  const [previewPaneId, setPreviewPaneId] = useState<string | null>(null);
  const [healthByPane, setHealthByPane] = useState<Record<string, TerminalHealth>>({});
  const visiblePaneId = previewPaneId ?? focusedPaneId;

  useEffect(() => {
    if (paneCount < 2) {
      setFocusMode(false);
      setPreviewPaneId(null);
    }
  }, [paneCount]);

  const pinPane = useCallback((paneId: string) => {
    setPreviewPaneId(null);
    onFocusPane(paneId);
    announce(`${panes.find((pane) => pane.id === paneId)?.label ?? "Terminal"} pinned.`);
  }, [announce, onFocusPane, panes]);

  const toggleFocusMode = useCallback(() => {
    setFocusMode((current) => {
      const next = !current;
      setPreviewPaneId(null);
      announce(next ? "Focused terminal view on." : "Focused terminal view off.");
      return next;
    });
  }, [announce]);

  // Measured split capacity, per pane. The count cap alone lets a 380px Room
  // offer a split that produces two unreadable shells, so the affordance also
  // asks the pane being split whether it can survive being halved. Measuring
  // only the focused pane would mis-state every other pane's own header
  // buttons, which stay live whether or not that pane holds focus.
  const paneElsRef = useRef(new Map<string, HTMLElement>());
  const [fitsByPane, setFitsByPane] = useState<Record<string, PaneFits>>({});
  const fitsByPaneRef = useRef(fitsByPane);
  fitsByPaneRef.current = fitsByPane;
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") {
      setFitsByPane({});
      return;
    }
    const read = () => {
      const next: Record<string, PaneFits> = {};
      for (const pane of panes) {
        const el = paneElsRef.current.get(pane.id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        next[pane.id] = {
          right: canSplitPaneSize(rect, "horizontal"),
          down: canSplitPaneSize(rect, "vertical"),
        };
      }
      setFitsByPane((prev) => (samePaneFits(prev, next) ? prev : next));
    };
    read();
    const observer = new ResizeObserver(read);
    for (const pane of panes) {
      const el = paneElsRef.current.get(pane.id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [panes]);

  // Unmeasurable is not the same as too small: an unknown pane stays enabled so
  // a server-rendered or test environment never shows a control that latches
  // disabled and never re-enables.
  const paneFits = useCallback(
    (paneId: string): PaneFits => fitsByPane[paneId] ?? DEFAULT_PANE_FITS,
    [fitsByPane],
  );

  const focusedFits = paneFits(focusedPaneId);
  const canSplitRight = underPaneCap && focusedFits.right;
  const canSplitDown = underPaneCap && focusedFits.down;
  const splitBlockedTitle = underPaneCap
    ? "Not enough room to split"
    : "Terminal limit reached";

  // One writer handle per live pane. A plain ref map (not state) — registering
  // a writer must not re-render the pane that just mounted.
  const writersRef = useRef(new Map<string, TerminalWriterHandle | null>());
  // Drop writers for panes that no longer exist so a closed pane can't be
  // written into by a later broadcast.
  useEffect(() => {
    const live = new Set(panes.map((pane) => pane.id));
    for (const id of [...writersRef.current.keys()]) {
      if (!live.has(id)) writersRef.current.delete(id);
    }
  }, [panes]);

  const broadcastRef = useRef(broadcast);
  broadcastRef.current = broadcast;
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const handleUserInput = useCallback((sourcePaneId: string, data: string) => {
    if (!broadcastRef.current) return;
    for (const targetId of terminalBroadcastTargets(layoutRef.current, sourcePaneId)) {
      writersRef.current.get(targetId)?.write(data);
    }
  }, []);

  const handleSplit = useCallback(
    (paneId: string, direction: "horizontal" | "vertical") => {
      if (!canSplitTerminalPane(layoutRef.current)) {
        announce("Terminal limit reached. Close a terminal before splitting again.");
        return;
      }
      const fits = fitsByPaneRef.current[paneId] ?? DEFAULT_PANE_FITS;
      if (!(direction === "horizontal" ? fits.right : fits.down)) {
        announce("Not enough room to split this terminal.");
        return;
      }
      onSplit(paneId, direction);
      announce(direction === "horizontal" ? "Terminal split right." : "Terminal split down.");
    },
    [announce, onSplit],
  );

  const handleClose = useCallback(
    (paneId: string) => {
      onClosePane(paneId);
      announce("Terminal closed.");
    },
    [announce, onClosePane],
  );

  const handleToggleBroadcast = useCallback(() => {
    onToggleBroadcast();
    announce(broadcastRef.current ? "Broadcast input off." : "Broadcast input on.");
  }, [announce, onToggleBroadcast]);

  const handleCycleFocus = useCallback(
    (step: 1 | -1) => {
      const nextId = nextTerminalPaneId(layoutRef.current, focusedPaneId, step);
      if (nextId === focusedPaneId) return;
      onFocusPane(nextId);
      const label =
        listTerminalPanes(layoutRef.current).find((pane) => pane.id === nextId)?.label ??
        "Terminal";
      announce(`${label} focused.`);
    },
    [announce, focusedPaneId, onFocusPane],
  );

  // Room shortcuts live on the workspace container, not on `window`: the Room
  // can sit beside other surfaces, and a global listener would fire from them.
  // Events bubble here from xterm's hidden textarea, which is why the typing
  // guard has to make an exception for it rather than checking the tag name.
  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const shortcut = resolveCodeRoomShortcut(event);
      if (!shortcut) return;
      if (isCodeRoomTypingTarget(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      switch (shortcut) {
        case "focus-next-terminal":
          handleCycleFocus(1);
          return;
        case "focus-previous-terminal":
          handleCycleFocus(-1);
          return;
        case "split-right":
          handleSplit(focusedPaneId, "horizontal");
          return;
        case "split-down":
          handleSplit(focusedPaneId, "vertical");
          return;
        case "close-terminal":
          if (focusedPaneId === PRIMARY_TERMINAL_PANE_ID) {
            announce("The primary terminal cannot be closed.");
            return;
          }
          handleClose(focusedPaneId);
          return;
        case "toggle-broadcast":
          // Broadcast with one pane has no targets; the button is disabled
          // there, so the shortcut has to refuse too rather than leave a
          // pressed toggle that does nothing.
          if (listTerminalPanes(layoutRef.current).length < 2) {
            announce("Broadcast needs a second terminal.");
            return;
          }
          handleToggleBroadcast();
      }
    },
    [announce, focusedPaneId, handleClose, handleCycleFocus, handleSplit, handleToggleBroadcast],
  );

  const renderLeaf = (paneId: string) => {
    const descriptor = panes.find((pane) => pane.id === paneId);
    const label = descriptor?.label ?? "Terminal";
    const isFocused = paneId === focusedPaneId;
    const isPrimary = paneId === PRIMARY_TERMINAL_PANE_ID;
    // This pane's own measurement, not the focused pane's — its header buttons
    // act on itself regardless of where focus currently sits.
    const fits = paneFits(paneId);
    const paneCanSplitRight = underPaneCap && fits.right;
    const paneCanSplitDown = underPaneCap && fits.down;
    return (
      <section
        aria-label={label}
        // Focus is a border tint + a "Focused" chip + an explicit aria-current,
        // never colour alone — the split is unreadable to anyone who can't see
        // the tint.
        aria-current={isFocused ? "true" : undefined}
        data-focused={isFocused ? "true" : undefined}
        data-focus-visible={focusMode && paneId === visiblePaneId ? "true" : undefined}
        data-testid="code-terminal-pane"
        className="code-terminal-pane"
        ref={(el) => {
          if (el) paneElsRef.current.set(paneId, el);
          else paneElsRef.current.delete(paneId);
        }}
        onFocusCapture={() => onFocusPane(paneId)}
        onPointerDownCapture={() => onFocusPane(paneId)}
      >
        {paneCount > 1 ? (
          <header className="code-terminal-pane__bar">
            <span className="code-terminal-pane__name">{label}</span>
            {isFocused ? <span className="code-terminal-pane__badge">Focused</span> : null}
            <span className="code-terminal-pane__actions">
              <IconButton
                icon="ph:columns"
                size="sm"
                aria-label={`Split ${label} right`}
                title={paneCanSplitRight ? "Split right" : splitBlockedTitle}
                disabled={!paneCanSplitRight}
                onClick={() => handleSplit(paneId, "horizontal")}
              />
              <IconButton
                icon="ph:rows"
                size="sm"
                aria-label={`Split ${label} down`}
                title={paneCanSplitDown ? "Split down" : splitBlockedTitle}
                disabled={!paneCanSplitDown}
                onClick={() => handleSplit(paneId, "vertical")}
              />
              {isPrimary ? null : (
                <IconButton
                  icon="ph:x"
                  size="sm"
                  aria-label={`Close ${label}`}
                  title={`Close terminal (${platformizeHint(CODE_ROOM_SHORTCUT_HINTS["close-terminal"], keys)})`}
                  onClick={() => handleClose(paneId)}
                />
              )}
            </span>
          </header>
        ) : null}
        <div className="code-terminal-pane__body">
          <BottomTerminal
            threadId={terminalPaneThreadId(sessionId, paneId)}
            projectRoot={projectRoot ?? undefined}
            label={label}
            active={visible && isFocused}
            visible={visible}
            onUserInput={(data) => handleUserInput(paneId, data)}
            writerRef={(handle) => {
              if (handle) writersRef.current.set(paneId, handle);
              else writersRef.current.delete(paneId);
            }}
            onHealthChange={(health) => {
              setHealthByPane((current) =>
                current[paneId] === health ? current : { ...current, [paneId]: health },
              );
            }}
            releaseKey={releaseKey}
          />
        </div>
      </section>
    );
  };

  const renderNode = (node: TerminalLayoutNode): React.ReactNode => {
    if (node.kind === "pane") {
      return (
        <Panel
          id={`code-terminal-${node.id}`}
          className="code-terminal-panel"
          minSize={MIN_PANE_WIDTH}
        >
          {renderLeaf(node.id)}
        </Panel>
      );
    }
    const orientation = node.direction === "horizontal" ? "horizontal" : "vertical";
    const minSize = node.direction === "horizontal" ? MIN_PANE_WIDTH : MIN_PANE_HEIGHT;
    return (
      <Panel id={`code-terminal-group-${node.id}`} className="code-terminal-panel" minSize={minSize}>
        <Group className="code-terminal-group" orientation={orientation}>
          {renderNode(node.first)}
          <Separator className="shell-separator code-terminal-sep">
            <SeparatorHandle orientation={node.direction === "horizontal" ? "col" : "row"} />
          </Separator>
          {renderNode(node.second)}
        </Group>
      </Panel>
    );
  };

  const toolbar = (
    <div className="code-terminal-workspace__bar">
      <span className="code-terminal-workspace__count">
        {paneCount === 1 ? "1 terminal" : `${paneCount} terminals`}
      </span>
      <div className="code-terminal-workspace__actions">
        <Button
          variant="ghost"
          size="sm"
          leadingIcon={focusMode ? "ph:arrows-in" : "ph:arrows-out"}
          className="code-terminal-workspace__action"
          aria-pressed={focusMode}
          // A toggle keeps one name; aria-pressed says whether it is on. A
          // name that flipped with the state read "Exit focused terminal,
          // pressed" (#5729).
          aria-label="Focus current terminal"
          title={focusMode ? "Show every terminal" : "Focus the current terminal"}
          disabled={paneCount < 2}
          onClick={toggleFocusMode}
        >
          {/* One visible word too: the name must contain what is shown, and
              "All panes" was not in it (#5729). The icon and pressed state
              say which way it is set. */}
          Focus
        </Button>
        <Button
          variant="ghost"
          size="sm"
          leadingIcon="ph:columns"
          className="code-terminal-workspace__action"
          aria-label="Split terminal right"
          title={
            canSplitRight
              ? `Split right (${platformizeHint(CODE_ROOM_SHORTCUT_HINTS["split-right"], keys)})`
              : splitBlockedTitle
          }
          disabled={!canSplitRight}
          onClick={() => handleSplit(focusedPaneId, "horizontal")}
        >
          Split right
        </Button>
        <Button
          variant="ghost"
          size="sm"
          leadingIcon="ph:rows"
          className="code-terminal-workspace__action"
          aria-label="Split terminal down"
          title={
            canSplitDown
              ? `Split down (${platformizeHint(CODE_ROOM_SHORTCUT_HINTS["split-down"], keys)})`
              : splitBlockedTitle
          }
          disabled={!canSplitDown}
          onClick={() => handleSplit(focusedPaneId, "vertical")}
        >
          Split down
        </Button>
        <Button
          variant="ghost"
          size="sm"
          leadingIcon="ph:broadcast"
          className="code-terminal-workspace__action"
          aria-pressed={broadcast}
          // Broadcast is meaningless with one pane, and enabling it there
          // would leave a pressed toggle that does nothing.
          disabled={paneCount < 2}
          aria-label="Broadcast input"
          title={`Type once, send to every terminal (${platformizeHint(CODE_ROOM_SHORTCUT_HINTS["toggle-broadcast"], keys)})`}
          onClick={handleToggleBroadcast}
        >
          Broadcast
        </Button>
        {trailingActions}
      </div>
    </div>
  );

  return (
    <div
      className="code-terminal-workspace"
      data-testid="code-terminal-workspace"
      data-focus-mode={focusMode ? "true" : undefined}
      onKeyDown={handleKeyDown}
    >
      {/* A portal keeps the bar in this React tree, so the Room's shortcuts
          (handleKeyDown above) still hear keys pressed on its buttons. */}
      {toolbarHost === undefined ? toolbar : visible && toolbarHost ? createPortal(toolbar, toolbarHost) : null}
      <div className="code-terminal-workspace__body">
        <Group className="code-terminal-group" orientation="horizontal">
          {renderNode(layout)}
        </Group>
        {focusMode ? (
          <div
            className="code-terminal-carousel"
            role="listbox"
            aria-label="Terminal panes"
            onPointerLeave={() => setPreviewPaneId(null)}
          >
            {panes.map((pane) => {
              const selected = pane.id === focusedPaneId;
              const previewing = pane.id === previewPaneId;
              const health = healthByPane[pane.id] ?? "starting";
              return (
                <button
                  key={pane.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className="focus-ring code-terminal-carousel__item"
                  data-previewing={previewing ? "true" : undefined}
                  data-health={health}
                  onPointerEnter={() => setPreviewPaneId(pane.id)}
                  onFocus={() => setPreviewPaneId(pane.id)}
                  onBlur={() => setPreviewPaneId(null)}
                  onClick={() => pinPane(pane.id)}
                  title={`${pane.label} · ${health}`}
                >
                  <span className="code-terminal-carousel__status" aria-hidden />
                  <span className="code-terminal-carousel__index">{pane.index}</span>
                  <Icon
                    name={selected ? "ph:push-pin-fill" : "ph:terminal-window"}
                    width={13}
                    height={13}
                    aria-hidden
                  />
                  <span className="sr-only">{pane.label} · {health}</span>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
    </div>
  );
}
