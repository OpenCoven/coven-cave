"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import "@/styles/directory-picker-modal.css";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { Button } from "@/components/ui/button";
import { Icon, type IconName } from "@/lib/icon";
import {
  LOCAL_PROJECT_CREATION_MESSAGE,
  LOCAL_REQUEST_REQUIRED_CODE,
} from "@/lib/project-errors";
import { PROJECT_ROOT_WORKSPACE_HELP } from "@/lib/project-root-guidance";
import {
  isPinned,
  readPins,
  togglePin,
  writePins,
  type PinnedPlace,
} from "@/lib/directory-picker-pins";

type DirEntry = { name: string; path: string; workspace?: boolean; hidden?: boolean };
type BrowseResponse = {
  ok: boolean;
  home?: string;
  cwd?: string;
  parent?: string | null;
  entries?: DirEntry[];
  /** Dot folders in `cwd`, counted whether or not this response returned them. */
  hiddenCount?: number;
  code?: string;
  error?: string;
};

/** Sidebar shapes mirrored from home-browse.ts (a server-only module). */
type Place = { id: string; name: string; path: string; kind: "home" | "known" | "drive" | "pinned" };
type PlaceGroup = { id: string; label: string; places: Place[] };
type PlacesResponse = { ok: boolean; home?: string; groups?: PlaceGroup[] };

/** Known-folder id → glyph for the Favorites and Locations rail. */
const PLACE_ICONS: Record<string, IconName> = {
  home: "ph:house",
  desktop: "ph:desktop",
  downloads: "ph:download-simple",
  documents: "ph:file-text",
  pictures: "ph:image",
  music: "ph:music-notes",
  videos: "ph:video",
};

function placeIcon(place: Place): IconName {
  if (place.kind === "drive") return "ph:hard-drives";
  if (place.kind === "pinned") return "ph:push-pin-fill";
  return PLACE_ICONS[place.id] ?? "ph:folder";
}

/** Pseudo-location the fs-browse API uses to list volume roots (drives). */
const DRIVES = "::drives";

const SHOW_HIDDEN_KEY = "cave:directory-picker:show-hidden";

/**
 * "Show hidden folders" is session-scoped on purpose. Revealing dot folders is
 * almost always a one-off — picking a `.config` repository, say — so it should
 * not quietly persist into next week's project pick and leave every listing
 * cluttered. It does have to survive navigating between folders and reopening
 * the modal, which rules out plain component state.
 *
 * Storage can throw outright (private mode, storage disabled), so both sides
 * fall back to the hiding default rather than breaking the picker.
 */
function readShowHidden(): boolean {
  try {
    return window.sessionStorage.getItem(SHOW_HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
}

function writeShowHidden(value: boolean): void {
  try {
    window.sessionStorage.setItem(SHOW_HIDDEN_KEY, value ? "1" : "0");
  } catch {
    /* unavailable — the toggle still holds for the life of this modal */
  }
}

/**
 * Path separator of the server's native paths ("\" only for a Windows host),
 * derived once from the trusted $HOME the fs-browse API reports. Sniffing
 * each path for backslashes misclassifies POSIX folder names that legally
 * contain "\" and corrupts their crumbs.
 */
function serverSep(home: string | null): "/" | "\\" {
  return home && (/^[A-Za-z]:/.test(home) || home.startsWith("\\\\")) ? "\\" : "/";
}

/** True for a bare volume root: "/" or a Windows drive root like "C:\". */
function isVolumeRootPath(value: string): boolean {
  return value === "/" || /^[A-Za-z]:[\\/]$/.test(value);
}

/** Trailing path segment, volume roots yielding themselves ("/" → "/"). */
function baseName(value: string, sep: "/" | "\\"): string {
  return value.slice(value.lastIndexOf(sep) + 1) || value;
}
type CreateFolderResponse = {
  ok: boolean;
  path?: string;
  code?: string;
  error?: string;
};

function isCreateFolderResponse(value: unknown): value is CreateFolderResponse {
  if (!value || typeof value !== "object") return false;
  const body = value as { ok?: unknown; path?: unknown; code?: unknown; error?: unknown };
  return (
    typeof body.ok === "boolean" &&
    (typeof body.path === "string" || typeof body.path === "undefined") &&
    (typeof body.code === "string" || typeof body.code === "undefined") &&
    (typeof body.error === "string" || typeof body.error === "undefined")
  );
}

function browseErrorMessage(
  body: { code?: string; error?: string },
  fallback: string,
): string {
  return body.code === LOCAL_REQUEST_REQUIRED_CODE
    ? LOCAL_PROJECT_CREATION_MESSAGE
    : body.error ?? fallback;
}

/** "Select Documents", truncated so long folder names can't blow out the footer. */
function truncateName(name: string): string {
  return name.length > 22 ? name.slice(0, 21) + "…" : name;
}

export type DirectoryPickerModalProps = {
  open: boolean;
  onClose: () => void;
  /** Called with the absolute path of the chosen directory. */
  onSelect: (dir: string) => void;
};

/**
 * Web folder browser for the "New project" form. Navigates the filesystem one
 * level at a time via GET /api/fs-browse (loopback-only). Browsing opens at
 * $HOME but can walk above it to any volume root, and the ::drives
 * pseudo-location switches drives on multi-volume machines. The desktop build
 * uses the native OS dialog instead of this modal.
 *
 * Interaction model (project-folder-modal redesign): clicking a row selects it
 * without entering; the trailing chevron (or double-click) opens it. The footer
 * echoes the pending path and the primary action names the folder it will
 * select — the current folder when nothing is highlighted. $HOME itself and
 * bare volume roots are never selectable (registering a whole home directory
 * or drive is always a mistake), matching isAllowedNewProjectRoot on the
 * server.
 */
export function DirectoryPickerModal({ open, onClose, onSelect }: DirectoryPickerModalProps) {
  const [home, setHome] = useState<string | null>(null);
  const [cwd, setCwd] = useState<string | null>(null);
  const [parent, setParent] = useState<string | null>(null);
  const [entries, setEntries] = useState<DirEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pathDraft, setPathDraft] = useState("");
  const [pathError, setPathError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [hiddenCount, setHiddenCount] = useState(0);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [placeGroups, setPlaceGroups] = useState<PlaceGroup[]>([]);
  const [pins, setPins] = useState<PinnedPlace[]>([]);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [newFolderError, setNewFolderError] = useState<string | null>(null);
  const [createBusy, setCreateBusy] = useState(false);
  const folderFilterRef = useRef<HTMLInputElement>(null);
  const newFolderInputRef = useRef<HTMLInputElement | null>(null);
  const newFolderTriggerRef = useRef<HTMLButtonElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const modalSessionRef = useRef(0);
  const loadGenerationRef = useRef(0);
  // `load` reads the preference through a ref rather than closing over the
  // state, so toggling it does not produce a new `load` identity — the open
  // effect depends on `load`, and rebuilding it there would re-run the whole
  // modal-open reset and bounce the user back to $HOME.
  const showHiddenRef = useRef(false);
  const newFolderHintId = "directory-picker-new-folder-help";
  const newFolderErrorId = "directory-picker-new-folder-error";
  const pathHintId = "directory-picker-path-help";
  const pathErrorId = "directory-picker-path-error";

  const resetCreateFolderState = useCallback(({ preserveBusy = false }: { preserveBusy?: boolean } = {}) => {
    setCreatingFolder(false);
    setNewFolderName("");
    setNewFolderError(null);
    if (!preserveBusy) setCreateBusy(false);
  }, []);

  const load = useCallback(async (
    dir: string | null,
    sessionGeneration = modalSessionRef.current,
    fromPathEntry = false,
  ) => {
    if (sessionGeneration !== modalSessionRef.current) return;
    const loadGeneration = ++loadGenerationRef.current;
    setLoading(true);
    setError(null);
    setPathError(null);
    try {
      const params = new URLSearchParams();
      if (dir) params.set("dir", dir);
      if (showHiddenRef.current) params.set("hidden", "1");
      const query = params.toString();
      const url = query ? `/api/fs-browse?${query}` : "/api/fs-browse";
      const res = await fetch(url, { cache: "no-store" });
      const body = (await res.json()) as BrowseResponse;
      if (sessionGeneration !== modalSessionRef.current || loadGeneration !== loadGenerationRef.current) return;
      if (!res.ok || !body.ok || !body.cwd) {
        const message = browseErrorMessage(body, "Could not read that folder");
        setError(message);
        if (fromPathEntry) setPathError(message);
        return;
      }
      setHome((h) => h ?? body.home ?? body.cwd!);
      setCwd(body.cwd);
      setParent(body.parent ?? null);
      setEntries(body.entries ?? []);
      setHiddenCount(body.hiddenCount ?? 0);
      setPathDraft(body.cwd === DRIVES ? "" : body.cwd);
    } catch {
      if (sessionGeneration !== modalSessionRef.current || loadGeneration !== loadGenerationRef.current) return;
      const message = "Could not reach the folder browser";
      setError(message);
      if (fromPathEntry) setPathError(message);
    } finally {
      if (sessionGeneration !== modalSessionRef.current || loadGeneration !== loadGenerationRef.current) return;
      setLoading(false);
    }
  }, []);

  // The sidebar is an accelerator, not a prerequisite: a failed places fetch
  // leaves the rail empty and browsing from $HOME still works, so this never
  // surfaces an error the way `load` does.
  const loadPlaces = useCallback(async (sessionGeneration: number) => {
    try {
      const res = await fetch("/api/fs-browse?places=1", { cache: "no-store" });
      const body = (await res.json()) as PlacesResponse;
      if (sessionGeneration !== modalSessionRef.current) return;
      if (res.ok && body.ok && body.groups) setPlaceGroups(body.groups);
    } catch {
      /* offline or loopback-gated — the rail simply stays empty */
    }
  }, []);

  // Navigation (up, crumbs, opening a row) clears the per-folder UI state —
  // filter, highlight, and any in-progress inline create — before loading.
  const navigateTo = useCallback(
    (dir: string | null, { fromPathEntry = false }: { fromPathEntry?: boolean } = {}) => {
      setFilter("");
      setSelectedPath(null);
      resetCreateFolderState();
      void load(dir, modalSessionRef.current, fromPathEntry);
    },
    [load, resetCreateFolderState],
  );

  // Revealing or re-hiding dot folders is a server-side decision, so it costs
  // a reload of the current folder. Any highlight is dropped first: re-hiding
  // while a dot folder is selected would otherwise leave the footer offering
  // to select a row nobody can see.
  const toggleShowHidden = useCallback(() => {
    const next = !showHiddenRef.current;
    showHiddenRef.current = next;
    setShowHidden(next);
    writeShowHidden(next);
    setSelectedPath(null);
    void load(cwd);
  }, [cwd, load]);

  // Load $HOME each time the modal opens; reset when it closes.
  useEffect(() => {
    modalSessionRef.current += 1;
    const sessionGeneration = modalSessionRef.current;
    if (open) {
      // Read the session preference before the first load so reopening the
      // picker restores the state the last pick left it in.
      const restored = readShowHidden();
      showHiddenRef.current = restored;
      setShowHidden(restored);
      void load(null, sessionGeneration);
      void loadPlaces(sessionGeneration);
      setPins(readPins());
    } else {
      loadGenerationRef.current += 1;
      setHome(null);
      setCwd(null);
      setParent(null);
      setEntries([]);
      setLoading(false);
      setError(null);
      setPathDraft("");
      setPathError(null);
      setFilter("");
      setHiddenCount(0);
      setSelectedPath(null);
      setPlaceGroups([]);
      resetCreateFolderState();
    }
  }, [open, load, loadPlaces, resetCreateFolderState]);

  const submitPathDraft = () => {
    const nextPath = pathDraft.trim();
    if (!nextPath || loading || createBusy) return;
    navigateTo(nextPath, { fromPathEntry: true });
  };

  // This is a true modal (aria-modal, covers the page). Trap focus inside it,
  // close on Escape, and restore focus to the trigger on close — the hook does
  // all three, replacing the old window-level Escape listener (which left focus
  // free to Tab out to the page behind the scrim).
  useFocusTrap(open, dialogRef, { onEscape: onClose, initialFocusRef: folderFilterRef });

  const beginCreatingFolder = () => {
    setCreatingFolder(true);
    setNewFolderError(null);
    requestAnimationFrame(() => newFolderInputRef.current?.focus({ preventScroll: true }));
  };

  const cancelCreatingFolder = () => {
    if (createBusy) return;
    resetCreateFolderState();
    requestAnimationFrame(() => newFolderTriggerRef.current?.focus({ preventScroll: true }));
  };

  const createFolder = useCallback(async () => {
    if (!cwd || createBusy) return;
    const requestedName = newFolderName.trim();
    const sessionGeneration = modalSessionRef.current;
    let shouldRefocusInput = false;
    let shouldRefocusCloseButton = false;
    closeButtonRef.current?.focus({ preventScroll: true });
    setCreateBusy(true);
    setNewFolderError(null);
    try {
      const res = await fetch("/api/fs-browse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ dir: cwd, name: newFolderName }),
      });
      const json = await res.json();
      const body = isCreateFolderResponse(json) ? json : null;
      if (sessionGeneration !== modalSessionRef.current) return;
      if (!res.ok || !body?.ok || !body.path) {
        shouldRefocusInput = true;
        setNewFolderError(browseErrorMessage(body ?? {}, "Could not create that folder"));
        return;
      }
      resetCreateFolderState({ preserveBusy: true });
      // Stay in the current folder and highlight the new one, so the footer's
      // "Select <name>" finishes the flow in one click (the old modal jumped
      // inside the empty folder instead).
      setFilter("");
      // …but a dot-prefixed folder would land straight into the hidden set and
      // never come back from the reload, and the footer resolves its pending
      // selection out of the *visible* entries — so "Select .config" would
      // silently become "Select <parent>" and register the wrong project root.
      // Typing the name is as explicit a request to see it as the toggle is.
      if (requestedName.startsWith(".") && !showHiddenRef.current) {
        showHiddenRef.current = true;
        setShowHidden(true);
        writeShowHidden(true);
      }
      await load(cwd, sessionGeneration);
      if (sessionGeneration === modalSessionRef.current) {
        setSelectedPath(body.path);
        shouldRefocusCloseButton = true;
      }
    } catch {
      if (sessionGeneration !== modalSessionRef.current) return;
      shouldRefocusInput = true;
      setNewFolderError("Could not reach the folder browser");
    } finally {
      if (sessionGeneration !== modalSessionRef.current) return;
      setCreateBusy(false);
      if (shouldRefocusCloseButton) {
        requestAnimationFrame(() => closeButtonRef.current?.focus({ preventScroll: true }));
      }
      if (shouldRefocusInput) {
        requestAnimationFrame(() => newFolderInputRef.current?.focus({ preventScroll: true }));
      }
    }
  }, [createBusy, cwd, load, newFolderName, resetCreateFolderState]);

  const onCreateRowKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancelCreatingFolder();
      return;
    }
    if (event.key === "Enter" && event.target === newFolderInputRef.current) {
      event.preventDefault();
      event.stopPropagation();
      if (!createBusy) void createFolder();
    }
  };

  // Breadcrumb trail down to the current folder: `~`-anchored while inside
  // $HOME (the familiar shape), volume-root-anchored above it ("/", "C:\"),
  // and a single "Drives" crumb on the drives list. Separator-aware so the
  // Windows web build gets real crumbs instead of one unsplit path.
  const crumbs = useMemo(() => {
    if (!cwd) return [];
    if (cwd === DRIVES) return [{ name: "Drives", path: DRIVES }];
    const sep = serverSep(home);
    const trail: Array<{ name: string; path: string }> = [];
    let acc: string;
    if (home && (cwd === home || cwd.startsWith(home + sep))) {
      acc = home;
      trail.push({ name: "~", path: home });
    } else {
      acc = sep === "\\" ? cwd.slice(0, cwd.indexOf("\\") + 1) : "/";
      trail.push({ name: acc, path: acc });
    }
    for (const segment of cwd.slice(acc.length).split(sep).filter(Boolean)) {
      acc = acc.endsWith(sep) ? acc + segment : acc + sep + segment;
      trail.push({ name: segment, path: acc });
    }
    return trail;
  }, [cwd, home]);

  // Pins ride along in Quick access, exactly where Explorer puts them — the
  // server owns the fixed half of that group, the browser owns the rest.
  const railGroups = useMemo(() => {
    const pinnedPlaces: Place[] = pins.map((pin) => ({
      id: `pin:${pin.path}`,
      name: pin.name,
      path: pin.path,
      kind: "pinned",
    }));
    return placeGroups.map((group) =>
      group.id === "quick" ? { ...group, places: [...group.places, ...pinnedPlaces] } : group,
    );
  }, [placeGroups, pins]);

  if (!open) return null;

  const onTogglePin = (entry: DirEntry) => {
    const next = togglePin(pins, { name: entry.name, path: entry.path });
    setPins(next);
    writePins(next);
  };

  const sep = serverSep(home);
  const collapseHome = (value: string) =>
    home && (value === home || value.startsWith(home + sep))
      ? "~" + value.slice(home.length)
      : value;

  const query = filter.trim().toLowerCase();
  const visibleEntries = query ? entries.filter((e) => e.name.toLowerCase().includes(query)) : entries;
  // Dot folders the listing is currently withholding. The empty state has to
  // name them: "This folder is empty" would otherwise flatly contradict the
  // count on the toggle directly above it, and filtering for ".config" would
  // report no match for a folder that is really there.
  const withheldHidden = showHidden ? 0 : hiddenCount;
  const selected = selectedPath ? entries.find((e) => e.path === selectedPath) ?? null : null;

  const atHomeRoot = cwd !== null && cwd === home;
  const atDrivesList = cwd === DRIVES;
  const pendingPath = selected?.path ?? (atDrivesList ? null : cwd);
  const pendingName = selected ? selected.name : atHomeRoot || !cwd || atDrivesList ? null : baseName(cwd, sep);
  const selectLabel = pendingName ? `Select ${truncateName(pendingName)}` : atDrivesList ? "Open a drive" : "Select folder";
  // $HOME itself and bare volume roots are never valid project roots
  // (isAllowedNewProjectRoot excludes both as unbounded), so selection stays
  // disabled there until the user highlights or enters a subfolder.
  const selectDisabled =
    !cwd || createBusy || !pendingPath || pendingPath === home || isVolumeRootPath(pendingPath);

  // Portal to <body>: this modal mounts inside arbitrary hosts (the home
  // composer card, the projects form), and a transformed/backdrop-filtered
  // ancestor there becomes the containing block for position:fixed — trapping
  // the scrim in that ancestor's stacking context, where sibling composer
  // chrome paints on top of the "open" modal. Rendering from <body> restores
  // true-viewport fixed positioning regardless of the host's styling.
  // It opens from inside dialogs too (New project, the first-run guide), so it
  // sits above .ui-modal-backdrop (350) and below portaled popovers (400).
  return createPortal(
    <div
      className="directory-picker-scrim fixed inset-0 z-[360] flex items-center justify-center p-6 [background:color-mix(in_oklch,var(--bg-panel)_62%,transparent)] backdrop-blur-[6px] [animation:ui-modal-fade-in_var(--duration-fast)_var(--ease-decelerate)] motion-reduce:[animation:none]"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Choose a project folder"
        tabIndex={-1}
        className="directory-picker flex w-[760px] max-w-full max-h-[min(680px,92dvh)] flex-col overflow-hidden rounded-[var(--radius-panel)] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] shadow-[0_30px_70px_-18px_oklch(0_0_0/70%),0_0_0_1px_color-mix(in_oklch,var(--foreground)_4%,transparent)] [animation:ui-modal-enter_var(--duration-base)_var(--ease-decelerate)] motion-reduce:[animation:none] focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="directory-picker-header flex items-center justify-between gap-4 px-5 py-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-[length:var(--text-md)] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
              Choose a project folder
            </span>
            <span className="text-[length:var(--text-sm)] text-[var(--text-muted)]">
              Pick where this project&apos;s chats will live.
            </span>
            <span className="directory-picker-workspace-help sr-only">
              {PROJECT_ROOT_WORKSPACE_HELP}
            </span>
          </div>
          <Button
            ref={closeButtonRef}
            variant="ghost"
            size="sm"
            onClick={onClose}
            aria-label="Close"
            className="h-[30px] w-[30px] flex-none rounded-[var(--radius-control)] p-0 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <Icon name="ph:x" width={16} height={16} aria-hidden />
          </Button>
        </div>

        <div className="directory-picker-body flex min-h-0 flex-1">
          <nav
            aria-label="Places"
            className="directory-picker-places flex w-[196px] flex-none flex-col gap-3.5 overflow-y-auto border-r border-[var(--border-hairline)] bg-[var(--bg-panel)] px-2 py-2.5"
          >
            {railGroups.map((group) => (
              <div key={group.id} className="flex flex-col gap-px">
                <span className="px-2 pb-1 text-[length:var(--text-2xs)] uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  {group.id === "quick" ? "Favorites" : group.id === "this-pc" ? "Locations" : group.label}
                </span>
                {group.places.map((place) => {
                  const isCurrent = place.path === cwd;
                  return (
                    <Button
                      key={place.id}
                      variant="ghost"
                      size="sm"
                      disabled={createBusy}
                      onClick={() => navigateTo(place.path)}
                      aria-current={isCurrent ? "location" : undefined}
                      title={place.path}
                      className={`h-auto w-full justify-start gap-2.5 rounded-[var(--radius-control)] px-2 py-[7px] text-left font-normal ${
                        isCurrent ? "bg-[var(--bg-hover)] text-[var(--text-primary)]" : ""
                      }`}
                    >
                      <span
                        className={`flex flex-none ${
                          place.kind === "pinned"
                            ? "text-[var(--accent-presence)]"
                            : "text-[var(--text-muted)]"
                        }`}
                        aria-hidden
                      >
                        <Icon name={placeIcon(place)} width={16} height={16} />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[length:var(--text-sm)] text-[var(--text-primary)]">
                        {place.name}
                      </span>
                    </Button>
                  );
                })}
              </div>
            ))}
          </nav>

          <div className="flex min-w-0 flex-1 flex-col">
            <div className="directory-picker-toolbar flex items-center gap-1.5 px-3 py-2">
              <Button
                variant="ghost"
                size="sm"
                disabled={loading || createBusy || parent === null}
                onClick={() => navigateTo(parent)}
                aria-label="Up one folder"
                className="h-[30px] w-[30px] flex-none rounded-[var(--radius-control)] p-0 text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <Icon name="ph:arrow-up" width={15} height={15} aria-hidden />
              </Button>
              <nav
                aria-label="Folder breadcrumbs"
                className="flex min-w-0 flex-1 items-center gap-px overflow-x-auto whitespace-nowrap font-mono text-[length:var(--text-sm)] [scrollbar-width:none] [&::-webkit-scrollbar]:h-0"
              >
                {crumbs.map((crumb, i) => {
                  const isLast = i === crumbs.length - 1;
                  return (
                    <span key={crumb.path} className="flex flex-none items-center gap-px">
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => navigateTo(crumb.path)}
                        disabled={createBusy}
                        aria-current={isLast ? "location" : undefined}
                        className={`h-auto rounded-[6px] px-1.5 py-[3px] font-mono text-[length:var(--text-sm)] ${
                          isLast ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {crumb.name}
                      </Button>
                      {!isLast ? (
                        <span className="flex flex-none text-[var(--text-muted)] opacity-50" aria-hidden>
                          <Icon name="ph:caret-right" width={13} height={13} />
                        </span>
                      ) : null}
                    </span>
                  );
                })}
                {crumbs.length === 0 ? <span className="px-1.5 text-[var(--text-muted)]">…</span> : null}
              </nav>
              <Button
                ref={newFolderTriggerRef}
                variant="ghost"
                size="sm"
                disabled={loading || createBusy || !cwd || creatingFolder || cwd === DRIVES}
                onClick={beginCreatingFolder}
                leadingIcon="ph:plus"
                className="h-[30px] flex-none rounded-[var(--radius-control)] px-2.5 text-[length:var(--text-sm)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                New folder
              </Button>
            </div>

            <div className="directory-picker-address px-3 pb-2">
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  submitPathDraft();
                }}
                className="flex h-9 items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--bg-sunken)] px-2 transition-colors focus-within:border-[var(--ring-focus)]"
              >
                <label
                  htmlFor="directory-picker-path"
                  className="flex-none text-[length:var(--text-xs)] font-medium text-[var(--text-secondary)]"
                >
                  Folder path
                </label>
                <input
                  id="directory-picker-path"
                  className="focus-ring h-full min-w-0 flex-1 rounded-[var(--radius-control)] bg-transparent font-mono text-[length:var(--text-sm)] text-[var(--foreground)] outline-none placeholder:text-[var(--text-muted)] disabled:opacity-60"
                  value={pathDraft}
                  onChange={(event) => {
                    setPathDraft(event.target.value);
                    setError(null);
                    setPathError(null);
                  }}
                  onFocus={(event) => event.currentTarget.select()}
                  placeholder="Paste an absolute folder path"
                  disabled={loading || createBusy}
                  aria-invalid={Boolean(pathError)}
                  aria-describedby={pathError ? `${pathHintId} ${pathErrorId}` : pathHintId}
                  autoCapitalize="none"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                />
                <Button
                  type="submit"
                  variant="ghost"
                  size="xs"
                  disabled={!pathDraft.trim() || loading || createBusy}
                  className="h-7 flex-none rounded-[var(--radius-control)] px-2.5 text-[length:var(--text-sm)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  Go
                </Button>
              </form>
              <p id={pathHintId} className="sr-only">
                Paste an absolute path, then press Enter.
              </p>
              {pathError ? (
                <p
                  id={pathErrorId}
                  role="alert"
                  className="mt-1 px-1 text-[length:var(--text-xs)] text-[var(--color-danger)]"
                >
                  {pathError}
                </p>
              ) : null}
            </div>

            <div className="directory-picker-search flex items-center gap-2 px-3 pb-2">
              <label className="flex h-[34px] min-w-0 flex-1 items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-sunken)] px-2.5 transition-colors focus-within:border-[color-mix(in_oklch,var(--accent-presence)_50%,transparent)]">
                <Icon name="ph:magnifying-glass" width={15} height={15} className="shrink-0 text-[var(--text-muted)]" aria-hidden />
                <input
                  className="h-full w-full min-w-0 bg-transparent text-[length:var(--text-sm)] text-[var(--foreground)] outline-none placeholder:text-[var(--text-muted)]"
                  ref={folderFilterRef}
                  placeholder="Filter folders…"
                  value={filter}
                  onChange={(event) => {
                    setFilter(event.target.value);
                    setSelectedPath(null);
                  }}
                  disabled={createBusy}
                  aria-label="Filter folders"
                />
              </label>
              {/*
                The accessible name stays "Show hidden folders" in both states
                and aria-pressed carries the state, rather than the name
                flipping to "Hide…" — a toggle whose label changes under the
                cursor is the classic way to make a pressed control ambiguous
                to a screen reader. The count varies, the verb never does.

                The visible label reads "Hidden folders" rather than "Hidden"
                so that it stays a substring of that accessible name (WCAG
                2.5.3): speech input activates a control by its visible words,
                and "Hidden (3)" appears nowhere in "Show hidden folders (3)".
              */}
              <Button
                variant="ghost"
                size="sm"
                aria-pressed={showHidden}
                aria-label={
                  hiddenCount > 0 ? `Show hidden folders (${hiddenCount})` : "Show hidden folders"
                }
                title="Dot-prefixed folders are hidden by default"
                disabled={createBusy}
                onClick={toggleShowHidden}
                leadingIcon={showHidden ? "ph:eye" : "ph:eye-slash"}
                className={`h-[34px] flex-none rounded-[var(--radius-control)] px-2.5 text-[length:var(--text-sm)] disabled:opacity-40 ${
                  showHidden
                    ? "text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                Hidden folders{!showHidden && hiddenCount > 0 ? ` (${hiddenCount})` : ""}
              </Button>
            </div>

            <div className="h-px flex-none bg-[var(--border-hairline)]" />

            <div className="directory-picker-list min-h-0 flex-1 overflow-y-auto px-2 py-1">
              {creatingFolder ? (
                <div
                  className="mb-1 rounded-[var(--radius-card)] border border-dashed border-[var(--border-strong)] p-2 [background:color-mix(in_oklch,var(--accent-presence)_6%,transparent)]"
                  onKeyDown={onCreateRowKeyDown}
                >
                  <div className="flex items-center gap-2.5">
                    <span className="flex flex-none text-[var(--accent-presence)]" aria-hidden>
                      <Icon name="ph:folder" width={18} height={18} />
                    </span>
                    <input
                      id="directory-picker-new-folder-name"
                      ref={newFolderInputRef}
                      value={newFolderName}
                      disabled={createBusy}
                      onChange={(event) => {
                        setNewFolderName(event.target.value);
                        setNewFolderError(null);
                      }}
                      placeholder="Folder name"
                      aria-label="New folder name"
                      aria-invalid={Boolean(newFolderError)}
                      aria-describedby={newFolderError ? `${newFolderHintId} ${newFolderErrorId}` : newFolderHintId}
                      className="ui-text-input h-8 min-w-0 flex-1 disabled:opacity-60"
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      loading={createBusy}
                      disabled={!newFolderName.trim()}
                      onClick={() => void createFolder()}
                      className="h-[30px] rounded-[var(--radius-control)] px-3"
                    >
                      Create
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={createBusy}
                      onClick={cancelCreatingFolder}
                      className="h-[30px] rounded-[var(--radius-control)] px-2.5 text-[var(--text-secondary)]"
                    >
                      Cancel
                    </Button>
                  </div>
                  <p id={newFolderHintId} className="sr-only">
                    Create a subfolder in the folder you&apos;re browsing now.
                  </p>
                  {newFolderError ? (
                    <p id={newFolderErrorId} role="alert" className="mt-1.5 px-[30px] text-[length:var(--text-xs)] text-[var(--color-danger)]">
                      {newFolderError}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {error && !pathError ? (
                <p role="alert" className="px-2 py-4 text-[length:var(--text-sm)] text-[var(--color-danger)]">{error}</p>
              ) : loading && entries.length === 0 ? (
                <p className="px-2 py-4 text-[length:var(--text-sm)] text-[var(--text-muted)]">Loading folders…</p>
              ) : visibleEntries.length === 0 && !creatingFolder ? (
                <div className="flex flex-col items-center gap-1.5 px-5 py-8 text-center">
                  <p className="text-[length:var(--text-base)] text-[var(--text-secondary)]">
                    {query
                      ? `No folders match \u201C${filter.trim()}\u201D`
                      : withheldHidden > 0
                        ? "Only hidden folders here"
                        : "This folder is empty"}
                  </p>
                  <p className="text-[length:var(--text-sm)] text-[var(--text-muted)]">
                    {withheldHidden > 0
                      ? `${withheldHidden} hidden folder${withheldHidden === 1 ? " is" : "s are"} not shown.`
                      : "Try a different name, or create one above."}
                  </p>
                </div>
              ) : (
                visibleEntries.map((entry) => {
                  const isSelected = selected?.path === entry.path;
                  const pinned = isPinned(pins, entry.path);
                  return (
                    <div key={entry.path} className="directory-picker-row reveal-scope relative">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          atDrivesList
                            ? navigateTo(entry.path)
                            : setSelectedPath((prev) => (prev === entry.path ? null : entry.path))
                        }
                        onDoubleClick={() => navigateTo(entry.path)}
                        disabled={createBusy}
                        aria-pressed={isSelected}
                        className={`h-auto w-full justify-start gap-2 rounded-[var(--radius-control)] px-2 py-2 pr-[68px] text-left font-normal ${
                          isSelected
                            ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                            : ""
                        }`}
                      >
                        <span
                          className={`flex flex-none ${entry.workspace ? "text-[var(--accent-presence)]" : "text-[var(--text-muted)]"}`}
                          aria-hidden
                        >
                          <Icon name={atDrivesList ? "ph:hard-drives" : "ph:folder"} width={18} height={18} />
                        </span>
                        <span className="min-w-0 flex-1 truncate text-[length:var(--text-base)] text-[var(--text-primary)]">
                          {entry.name}
                        </span>
                        {entry.workspace ? (
                          <span
                            title="Inside a Cave workspace"
                            className="directory-picker-workspace-badge flex flex-none items-center gap-1 text-[length:var(--text-xs)] text-[var(--text-secondary)]"
                          >
                            <span
                              className="h-1.5 w-1.5 rounded-full bg-[var(--accent-presence)]"
                              aria-hidden
                            />
                            workspace
                          </span>
                        ) : null}
                      </Button>
                      {atDrivesList ? null : (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onTogglePin(entry)}
                          disabled={createBusy}
                          aria-pressed={pinned}
                          aria-label={pinned ? `Unpin ${entry.name}` : `Pin ${entry.name}`}
                          title={pinned ? "Remove from Favorites" : "Pin to Favorites"}
                          className={`${pinned ? "" : "reveal-on-hover"} absolute right-[35px] top-1/2 h-[26px] w-[26px] -translate-y-1/2 rounded-[7px] p-0 ${
                            pinned
                              ? "text-[var(--accent-presence)]"
                              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          <Icon name={pinned ? "ph:push-pin-fill" : "ph:push-pin"} width={15} height={15} aria-hidden />
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => navigateTo(entry.path)}
                        disabled={createBusy}
                        aria-label={`Open ${entry.name}`}
                        className="absolute right-[7px] top-1/2 h-[26px] w-[26px] -translate-y-1/2 rounded-[7px] p-0 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        <Icon name="ph:caret-right" width={16} height={16} aria-hidden />
                      </Button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        <div className="directory-picker-footer flex items-center justify-between gap-4 border-t border-[var(--border-hairline)] bg-[var(--bg-panel)] px-5 py-3.5">
          <div className="flex min-w-0 flex-col gap-[3px]">
            <span className="text-[length:var(--text-xs)] uppercase tracking-[0.06em] text-[var(--text-muted)]">{selectDisabled ? "Choose a project folder" : "Selected folder"}</span>
            <span
              className="max-w-[260px] truncate font-mono text-[length:var(--text-sm)] text-[var(--text-secondary)]"
              title={pendingPath ?? undefined}
            >
              {pendingPath && (pendingPath === home || isVolumeRootPath(pendingPath)) ? "Select a subfolder to continue." : pendingPath ? collapseHome(pendingPath) : "Open a location to continue."}
            </span>
          </div>
          <div className="flex flex-none items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={onClose}
              className="h-9 rounded-[var(--radius-control)] px-3.5 text-[length:var(--text-sm)] text-[var(--text-secondary)]"
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={selectDisabled}
              onClick={() => {
                if (pendingPath) onSelect(pendingPath);
              }}
              className="h-9 rounded-[var(--radius-control)] px-[18px] text-[length:var(--text-sm)] disabled:opacity-50"
            >
              {selectLabel}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
