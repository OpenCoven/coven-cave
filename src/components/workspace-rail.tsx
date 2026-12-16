"use client";

import "@/styles/cave-chat.css";
import { Button } from "@opencoven/ui/components/ui/button";
import { CodeRailChangeCount, describeCodeRailChanges } from "@/components/code-rail-toggle";
import { IconButton } from "@/components/ui/icon-button";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/lib/icon";
import dynamic from "next/dynamic";
import { SessionChangesPanel } from "@/components/session-changes-panel";
import { RailFilesPanel } from "@/components/rail-files-panel";
import type { CodeRailTab } from "@/lib/code-rail";

const RailTerminalPanel = dynamic(
  () => import("@/components/rail-terminal-panel").then((module) => module.RailTerminalPanel),
  { ssr: false, loading: () => null },
);
import type { PendingCodeOpen as CodeRailFocus } from "@/lib/pending-code-open";

const TAB_TITLE: Record<CodeRailTab, string> = {
  changes: "Changes",
  files: "Files",
  terminal: "Terminal",
};

export function WorkspaceRail({
  changeCount,
  activeTab,
  pinned,
  projectRoot,
  familiarId,
  sessionId,
  focus,
  hidePin = false,
  terminalInFooter = false,
  onSelectTab,
  onTogglePin,
  onCollapse,
}: {
  changeCount: number;
  activeTab: CodeRailTab;
  pinned: boolean;
  projectRoot: string | null;
  familiarId?: string | null;
  sessionId: string | null;
  focus?: CodeRailFocus | null;
  /** Hide the pin toggle (e.g. when hosted in a mobile sheet, where pinning a
   *  transient overlay open is meaningless). Defaults to false — desktop keeps
   *  the pin control. */
  hidePin?: boolean;
  terminalInFooter?: boolean;
  onSelectTab: (tab: CodeRailTab) => void;
  onTogglePin: () => void;
  onCollapse: () => void;
}) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  // Lazy pty: the terminal (and its shell) is not mounted until the Terminal tab
  // is first selected. Once opened it stays mounted (keepalive) but is hidden
  // when another tab is active.
  const [terminalEverOpened, setTerminalEverOpened] = useState(false);
  useEffect(() => {
    if (!terminalInFooter && activeTab === "terminal") setTerminalEverOpened(true);
  }, [activeTab, terminalInFooter]);
  const terminalVisible = !terminalInFooter && activeTab === "terminal";
  // Picking the Terminal tab is the user asking for the shell. A shell that
  // starts takes focus only from nothing or from its host (#5781), so the
  // first click left focus on the tab (#5795). Focus goes into the host, and
  // the shell takes it when it starts; focus moved on before then (to the
  // composer, say) stays where it went.
  const terminalHostRef = useRef<HTMLDivElement | null>(null);
  const focusTerminalHostRef = useRef(false);
  useEffect(() => {
    const host = terminalHostRef.current;
    if (!focusTerminalHostRef.current || !terminalVisible || !host) return;
    focusTerminalHostRef.current = false;
    host.focus();
  }, [terminalEverOpened, terminalVisible]);
  const selectedTab = terminalInFooter && activeTab === "terminal" ? "files" : activeTab;
  const title = TAB_TITLE[selectedTab];

  return (
    <section
      className={`workspace-rail${isFullscreen ? " workspace-rail--fullscreen" : ""}`}
      aria-label="Code rail"
      data-fullscreen={isFullscreen ? "true" : undefined}
    >
      <nav className="workspace-rail__strip" aria-label="Code rail tabs">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Changes"
          aria-description={describeCodeRailChanges(changeCount)}
          aria-pressed={activeTab === "changes"}
          className="workspace-rail__tab"
          onClick={() => onSelectTab("changes")}
        >
          <Icon name="ph:git-diff" width={16} aria-hidden />
          <CodeRailChangeCount count={changeCount} />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Files"
          aria-pressed={selectedTab === "files"}
          className="workspace-rail__tab"
          onClick={() => onSelectTab("files")}
        >
          <Icon name="ph:folder" width={16} aria-hidden />
        </Button>
        {!terminalInFooter && <Button
          variant="ghost"
          size="icon"
          aria-label="Terminal"
          aria-pressed={activeTab === "terminal"}
          className="workspace-rail__tab"
          onClick={() => {
            focusTerminalHostRef.current = activeTab !== "terminal";
            onSelectTab("terminal");
          }}
        >
          <Icon name="ph:terminal-window" width={16} aria-hidden />
        </Button>}
      </nav>
      <div className="workspace-rail__body">
        <header className="workspace-rail__head">
          <span className="workspace-rail__title">{title}</span>
          <span className="workspace-rail__actions">
            {!hidePin && (
              <IconButton
                icon={pinned ? "ph:push-pin-fill" : "ph:push-pin"}
                size="sm"
                aria-label={pinned ? "Unpin code rail" : "Pin code rail open"}
                title={pinned ? "Unpin code rail" : "Pin code rail open"}
                active={pinned}
                aria-pressed={pinned}
                onClick={onTogglePin}
              />
            )}
            <IconButton
              icon={isFullscreen ? "ph:arrows-in" : "ph:arrows-out"}
              size="sm"
              aria-label={isFullscreen ? "Exit code rail fullscreen" : "Expand code rail fullscreen"}
              title={isFullscreen ? "Exit code rail fullscreen" : "Expand code rail fullscreen"}
              active={isFullscreen}
              aria-pressed={isFullscreen}
              onClick={() => setIsFullscreen((value) => !value)}
            />
            <IconButton
              icon="ph:caret-right"
              size="sm"
              aria-label="Collapse code rail"
              title="Collapse code rail"
              onClick={onCollapse}
            />
          </span>
        </header>
        <div className="workspace-rail__pane">
          {/* Non-terminal panel body. Keyed by activeTab so React remounts it on
              a Changes<->Files switch and the CSS entrance animation replays
              (short crossfade). The terminal host below is deliberately OUTSIDE
              this keyed wrapper so its pty keepalive is never remounted. */}
          {selectedTab !== "terminal" ? (
            <div className="workspace-rail__panel" key={activeTab}>
              {activeTab === "changes" ? (
                <SessionChangesPanel
                  focusPath={focus?.kind === "changes" ? focus.path : null}
                  focusNonce={focus?.kind === "changes" ? focus.nonce : undefined}
                />
              ) : (
                <RailFilesPanel
                  projectRoot={projectRoot}
                  familiarId={familiarId}
                  isFullscreen={isFullscreen}
                  focusPath={focus?.kind === "files" ? focus.path : null}
                  focusLine={focus?.kind === "files" ? focus.line : undefined}
                  focusNonce={focus?.kind === "files" ? focus.nonce : undefined}
                />
              )}
            </div>
          ) : null}
          {/* Terminal: mounted lazily on first selection, then kept mounted but
              visually hidden when another tab is active so the pty persists. */}
          {terminalEverOpened ? (
            <div
              ref={terminalHostRef}
              className={`workspace-rail__terminal workspace-rail__panel${terminalVisible ? "" : " is-hidden"}`}
              hidden={!terminalVisible}
              // The terminal's host: focus here lets a shell that starts take it.
              data-terminal-host=""
              tabIndex={-1}
            >
              <RailTerminalPanel
                sessionId={sessionId}
                projectRoot={projectRoot}
                active={terminalVisible}
              />
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
