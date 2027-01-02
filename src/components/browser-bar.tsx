"use client";

import { useEffect, useId, useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { OverflowMenu } from "@/components/ui/overflow-menu";
import { PopoverItem, PopoverSubmenu } from "@/components/ui/popover";
import { Icon } from "@/lib/icon";
import { useProjects } from "@/lib/use-projects";
import { platformizeHint, useKeySymbols } from "@/lib/platform-keys";
import { browserHost, browserTabTitle, normalizeBrowserUrl, type BrowserTab } from "./browser-tab-state";

/** The site's first letter. Fetching a real icon would tell someone else which sites are open. */
function TabIcon({ url }: { url: string }) {
  const letter = browserHost(url).replace(/^www\./, "").match(/^\p{L}/u)?.[0];
  return <span className="browser-tab-icon" aria-hidden>{letter ? letter.toUpperCase() : <Icon name="ph:globe" width={12} />}</span>;
}

/** Mounted only while its menu is open, so the Browser never loads projects otherwise. */
function ProjectChoices({ onChoose }: { onChoose: Props["onSave"] }) {
  const { projects, loading, error } = useProjects();
  if (!projects.length) return <PopoverItem disabled>{error ? "Couldn't load your projects" : loading ? "Loading projects…" : "No projects yet"}</PopoverItem>;
  return projects.map((project) => <PopoverItem key={project.id} onSelect={() => onChoose({ id: project.id, name: project.name })}>{project.name}</PopoverItem>);
}

export type BrowserBarHandle = { focusAddress: (showTabs: boolean) => void };

export type AskAbout = "page" | "copied" | "selected" | "picture";

type Props = {
  handleRef: Ref<BrowserBarHandle>;
  /** Where the page on screen is, or an address on its way. Empty in a new tab. */
  address: string;
  /** The address is a secure page that has opened. */
  secure: boolean;
  loading: boolean;
  tabs: BrowserTab[];
  activeId: string;
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onReload: () => void;
  onOpen: (address: string) => void;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onNewTab: () => void;
  /** Start a message about this page, for the person to finish and send. */
  onAsk: (about: AskAbout) => void;
  /** Cave can read what is selected on the page, and take a picture of it. */
  canReadPage: boolean;
  onSave: (project: { id: string; name: string }) => void;
  onOpenExternal: () => void;
  onOpenDedicated?: () => void;
  /** Something was chosen, so the page takes the focus. */
  onChosen: () => void;
};

/**
 * One bar for the whole Browser. The field holds the address, takes a search,
 * and finds an open tab. Tabs open in a tray under the bar, which moves the
 * page down: the page is a native layer, so anything drawn over it would be
 * hidden behind it.
 */
export function BrowserBar({ handleRef, address, secure, loading, tabs, activeId, canBack, canForward, onBack, onForward, onReload, onOpen, onSelectTab, onCloseTab, onNewTab, onAsk, canReadPage, onSave, onOpenExternal, onOpenDedicated, onChosen }: Props) {
  const keys = useKeySymbols();
  const trayId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const forwardFocused = useRef(false);
  // Forward leaves the bar on the last page. Its focus goes to Back.
  useEffect(() => {
    if (canForward || !forwardFocused.current) return;
    forwardFocused.current = false;
    backRef.current?.focus();
  }, [canForward]);
  const [open, setOpen] = useState(false);
  /** What the person is typing, or null while the field shows the address. */
  const [typed, setTyped] = useState<string | null>(null);

  const close = () => { setOpen(false); setTyped(null); };
  useImperativeHandle(handleRef, () => ({
    focusAddress: (showTabs) => {
      inputRef.current?.focus();
      inputRef.current?.select();
      setOpen(showTabs);
    },
  }), []);
  // The page moved on, so half-typed text would misname it.
  useEffect(() => { setTyped(null); }, [address, activeId]);

  const query = (typed ?? "").trim().toLowerCase();
  const shown = query
    ? tabs.filter((tab) => tab.url && `${browserTabTitle(tab.url, tab.title)} ${tab.title} ${tab.url}`.toLowerCase().includes(query))
    : tabs;
  const target = query ? normalizeBrowserUrl(typed ?? "") : "";
  const isSearch = target.startsWith("https://www.google.com/search?") && !query.startsWith("http");
  const trayOpen = open && (Boolean(query) || tabs.length > 0);

  useEffect(() => {
    if (trayOpen) listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [trayOpen]);

  const submit = () => {
    const next = (typed ?? address).trim();
    if (!next) return;
    close();
    onChosen();
    onOpen(next);
  };

  const tabRows = () => Array.from(listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? []);
  /** Close a tab from the keyboard, and keep the focus in the list. */
  const closeRow = (at: number) => {
    const rows = tabRows();
    const id = rows[at]?.dataset.tabId;
    (rows[at + 1] ?? rows[at - 1] ?? inputRef.current)?.focus();
    if (id) onCloseTab(id);
  };

  const moveInTabs = (event: KeyboardEvent<HTMLElement>) => {
    const rows = tabRows();
    const current = rows.indexOf(event.target as HTMLElement);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      inputRef.current?.focus(); // Taking the focus opens the tabs, so close them after.
      close();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) setOpen(true);
      requestAnimationFrame(() => {
        const next = tabRows();
        next[Math.min(current + 1, next.length - 1)]?.focus();
      });
    } else if (event.key === "ArrowUp" && current >= 0) {
      event.preventDefault();
      (current === 0 ? inputRef.current : rows[current - 1])?.focus();
    } else if (current >= 0 && (event.key === "Home" || event.key === "End")) {
      event.preventDefault();
      rows[event.key === "Home" ? 0 : rows.length - 1]?.focus();
    } else if (current >= 0 && (event.key === "Delete" || event.key === "Backspace")) {
      event.preventDefault();
      closeRow(current);
    }
  };

  return (
    <div ref={rootRef} className="browser-chrome" onKeyDown={moveInTabs}
      onBlur={(event) => { if (!rootRef.current?.contains(event.relatedTarget)) close(); }}>
      <header className="browser-toolbar" data-loading={loading || undefined} aria-label="Browser controls">
        <h1 className="sr-only">Browser</h1>
        <IconButton ref={backRef} icon="ph:arrow-left-bold" aria-label="Back" title="Back" disabled={!canBack} onClick={onBack} />
        {canForward && <IconButton icon="ph:arrow-right-bold" aria-label="Forward" title="Forward" onClick={onForward}
          onFocus={() => { forwardFocused.current = true; }} onBlur={() => { forwardFocused.current = false; }} />}
        <form className="browser-address-form" onSubmit={(event) => { event.preventDefault(); submit(); }}>
          {secure && typed === null && <Icon name="ph:lock-simple-bold" width={11} className="browser-address-lock" aria-label="Secure" />}
          <input
            ref={inputRef}
            type="text"
            value={typed ?? address}
            onChange={(event) => { setTyped(event.target.value); setOpen(true); }}
            onFocus={(event) => { event.currentTarget.select(); if (tabs.length > 1) setOpen(true); }}
            aria-label="Address bar"
            title={platformizeHint("Address bar (⌘L)", keys)}
            placeholder="Search, or type an address"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="browser-address-input"
          />
          {address && typed === null && <IconButton size="sm" icon="ph:arrows-clockwise-bold" aria-label="Reload" title="Reload" onClick={onReload} />}
          {tabs.length > 0 && (
            // Holding on to the focus keeps the field's own blur from closing
            // the tray just before this click would open it.
            <Button size="xs" variant="ghost" className="browser-tab-count" aria-label={tabs.length === 1 ? "1 open tab" : `${tabs.length} open tabs`} title="Open tabs"
              aria-expanded={trayOpen} aria-controls={trayId} onMouseDown={(event) => event.preventDefault()} onClick={() => (trayOpen ? close() : setOpen(true))}>
              {tabs.length}
            </Button>
          )}
        </form>
        {address && <IconButton icon="ph:chat-circle-dots" aria-label="Ask a familiar about this page" title="Ask a familiar about this page" onClick={() => onAsk("page")} />}
        <OverflowMenu ariaLabel="More Browser actions">
          <PopoverItem icon="ph:plus" onSelect={onNewTab}>New tab</PopoverItem>
          {canReadPage
            ? <PopoverItem icon="ph:text-align-left" disabled={!address} onSelect={() => onAsk("selected")}>Ask about selected text</PopoverItem>
            : <PopoverItem icon="ph:clipboard-text" disabled={!address} onSelect={() => onAsk("copied")}>Ask about copied text</PopoverItem>}
          {canReadPage && <PopoverItem icon="ph:camera" disabled={!address} onSelect={() => onAsk("picture")}>Ask with a picture of the page</PopoverItem>}
          {address && <PopoverSubmenu icon="ph:folder" label="Save to a project"><ProjectChoices onChoose={onSave} /></PopoverSubmenu>}
          <PopoverItem icon="ph:arrow-square-out" disabled={!address} onSelect={onOpenExternal}>Open in your browser</PopoverItem>
          {onOpenDedicated && <PopoverItem icon="ph:arrows-out" disabled={!address} onSelect={onOpenDedicated}>Open in its own window</PopoverItem>}
        </OverflowMenu>
      </header>
      {trayOpen && (
        <div className="browser-tray" id={trayId} onMouseDown={(event) => event.preventDefault()}>
          {query && (
            <Button variant="ghost" className="browser-go" tabIndex={-1} onClick={submit}>
              <Icon name={isSearch ? "ph:magnifying-glass" : "ph:arrow-right-bold"} width={16} aria-hidden />
              <span>{isSearch ? `Search the web for “${typed?.trim()}”` : `Go to ${browserHost(target)}`}</span>
            </Button>
          )}
          <div ref={listRef} role="tablist" aria-orientation="vertical" aria-label="Open tabs" className="browser-tabs">
            {shown.map((tab, index) => {
              const title = tab.url ? browserTabTitle(tab.url, tab.title) : "New tab";
              const isActive = tab.id === activeId;
              const reachable = shown.some((candidate) => candidate.id === activeId) ? isActive : index === 0;
              return (
                <div className="browser-site" data-active={isActive} data-tab-id={tab.id} key={tab.id}>
                  <Button variant="ghost" role="tab" data-tab-id={tab.id} aria-label={title} aria-selected={isActive} tabIndex={reachable ? 0 : -1} title={tab.url}
                    onClick={() => { close(); onChosen(); onSelectTab(tab.id); }}>
                    <TabIcon url={tab.url} />
                    <span className="browser-site-title">{title}</span>
                    {tab.url && <span className="browser-site-host" aria-hidden>{browserHost(tab.url)}</span>}
                  </Button>
                  <IconButton size="xs" icon="ph:x" aria-label={`Close tab: ${title}`}
                    onClick={(event) => (event.detail === 0 ? closeRow(index) : onCloseTab(tab.id))} />
                </div>
              );
            })}
          </div>
          {!query && (
            <Button variant="ghost" className="browser-new-tab" onClick={() => { close(); onNewTab(); }}>
              <Icon name="ph:plus" width={16} aria-hidden /><span>New tab</span>
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
