"use client";

import { Fragment, useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { CaveProject } from "@/lib/cave-projects";
import { chatProjectById } from "@/lib/chat-projects";
import { archiveAction, sessionMenuSections, voiceAction, type SessionMenuItemId } from "@/lib/chat-session-menu-model";
import { Icon } from "@/lib/icon";
import { useShowThinking } from "@/lib/reasoning-visibility";
import type { Familiar, SessionRow } from "@/lib/types";
import { FamiliarIcon } from "@/components/familiar-icon";
import { ProjectPickerPopover } from "@/components/project-picker";
import { Popover, PopoverBody, PopoverItem, PopoverLabel, PopoverSeparator, PopoverSubmenu } from "@/components/ui/popover";
import { SearchInput } from "@/components/ui/search-input";
import { useMenuKeyboard } from "@/components/ui/use-menu-keyboard";

/** Slim overflow kebab (cave-zolo): secondary tools, plus Delete in its own
 *  danger section (#5953). Archive and the voice call are direct header
 *  buttons beside this menu, and rename rides the title's pencil — none of
 *  them are duplicated here. Delete keeps its confirm step: choosing it arms a
 *  small popover on the kebab. Item lists come from the pure
 *  chat-session-menu-model so the contents are testable without React. */
export function SessionOverflowMenu({
  familiarId,
  projects,
  projectId,
  onProjectChange,
  onAddProject,
  registerCurrentRoot,
  onRegisterCurrentRoot,
  sessionId,
  hasTurns,
  onOpenDebug,
  onOpenInNewWindow,
  onOpenGuidance,
  guidanceLabel = "Working with familiars",
  promotableFamiliars,
  onPromoteToCoven,
  reflecting,
  onReflect,
  deleting = false,
  onDelete,
}: {
  familiarId: string;
  projects: CaveProject[];
  projectId: string | null;
  onProjectChange: (value: string) => void;
  /** Opens the shared add-project flow (register + grant) — proactive, not 403-recovery-only. */
  onAddProject?: () => void;
  /** Ad-hoc root the chat runs in — enables the picker's in-place
   *  "Register this folder" row (spec 2026-07-24). */
  registerCurrentRoot?: string;
  onRegisterCurrentRoot?: () => void;
  /** Active conversation id — powers "Continue on phone" (cave-i74f). */
  sessionId?: string | null;
  /** Gates the Show-thinking toggle — pointless on an empty transcript. */
  hasTurns: boolean;
  onOpenDebug: () => void;
  onOpenInNewWindow?: () => void;
  onOpenGuidance?: () => void;
  guidanceLabel?: string;
  promotableFamiliars: Familiar[];
  onPromoteToCoven: (familiarId: string) => void;
  /** Reflect-on-thread (absent when the familiar has no id). */
  reflecting: boolean;
  onReflect?: () => void;
  /** Delete this chat (absent when it can't be deleted, e.g. offline). */
  deleting?: boolean;
  onDelete?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [projectPickerOpen, setProjectPickerOpen] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [showThinking, setShowThinking] = useShowThinking();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const activeProject =
    (projectId ? chatProjectById(projectId, projects) : projects[0]) ?? null;

  const sections = sessionMenuSections({
    sessionId: sessionId ?? null,
    openInNewWindowAvailable: Boolean(onOpenInNewWindow),
    projectPickerAvailable: projects.length > 0 || Boolean(onAddProject),
    projectName: activeProject?.name ?? null,
    projectRoot: activeProject?.root ?? null,
    hasTurns,
    showThinking,
    reflectAvailable: Boolean(onReflect),
    reflecting,
    deleteAvailable: Boolean(onDelete),
    deleting,
  });

  const close = () => setOpen(false);
  const setSessionMenuOpen = useCallback((next: boolean) => {
    if (next) setProjectPickerOpen(false);
    setOpen(next);
  }, []);

  const { menuRef, onTriggerKeyDown, onTriggerPointerDown, onBodyKeyDown } = useMenuKeyboard(open, setSessionMenuOpen);

  const handlers: Record<SessionMenuItemId, () => void> = {
    "continue-on-phone": () => {
      close();
      // Golden path 5: hand off the MOMENT — the pairing modal's QR
      // carries #chat-<id> so one scan opens this conversation.
      window.dispatchEvent(
        new CustomEvent("cave:continue-on-phone", { detail: { chatId: sessionId } }),
      );
    },
    "open-in-new-window": () => {
      close();
      onOpenInNewWindow?.();
    },
    project: () => {
      // Chain popovers: the kebab closes on this click; the picker
      // mounts after it, so its outside-click listener misses the
      // same mousedown and it stays open on the shared anchor.
      close();
      setProjectPickerOpen(true);
    },
    thinking: () => {
      setShowThinking(!showThinking);
      close();
    },
    reflect: () => {
      close();
      onReflect?.();
    },
    debug: () => {
      onOpenDebug();
      close();
    },
    // Chained like the project picker: the menu closes on this click and the
    // confirm popover opens on the same kebab anchor.
    delete: () => {
      close();
      setConfirmingDelete(true);
    },
  };

  const leadingSections = sections.filter((section) => !section.some((item) => item.danger));
  const dangerSections = sections.filter((section) => section.some((item) => item.danger));
  const renderItem = (item: (typeof sections)[number][number]) => (
    <PopoverItem
      key={item.id}
      icon={item.icon}
      checked={item.checked}
      // Only `thinking` carries `checked` here, and it is an
      // independent on/off toggle, not one of a set.
      checkedRole="checkbox"
      disabled={item.disabled}
      danger={item.danger}
      title={item.title}
      onSelect={handlers[item.id]}
    >
      {item.label}
    </PopoverItem>
  );

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="focus-ring cave-chat-actions-kebab"
        aria-label="Session options"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Session options"
        onPointerDown={onTriggerPointerDown}
        onKeyDown={onTriggerKeyDown}
        onClick={() => {
          setSessionMenuOpen(!open);
        }}
      >
        <Icon name="ph:dots-three-vertical" width={15} aria-hidden />
      </button>
      <Popover
        open={open}
        onOpenChange={setSessionMenuOpen}
        anchorRef={triggerRef}
        placement="bottom-end"
        minWidth={216}
        ariaLabel="Chat options"
      >
        <div ref={menuRef} onKeyDown={onBodyKeyDown}>
          <PopoverBody role="menu" ariaLabel="Chat options">
            {leadingSections.map((section, si) => (
              <Fragment key={si}>
                {si > 0 ? <PopoverSeparator /> : null}
                {section.map(renderItem)}
              </Fragment>
            ))}
            {open && sessionId && <ReplyRetentionItem key={sessionId} sessionId={sessionId} />}
            {onOpenGuidance ? <><PopoverSeparator /><PopoverItem onSelect={() => { close(); onOpenGuidance(); }}>{guidanceLabel}</PopoverItem></> : null}
            {promotableFamiliars.length > 0 ? (
              <>
                <PopoverSeparator />
                <CovenSubmenu
                  familiars={promotableFamiliars}
                  onPick={(id) => {
                    close();
                    onPromoteToCoven(id);
                  }}
                />
              </>
            ) : null}
            {/* Delete is always last and alone (#6927). The guidance row and
                the coven list used to render after it, leaving the only
                destructive item mid-menu. */}
            {dangerSections.map((section, si) => (
              <Fragment key={`danger-${si}`}>
                <PopoverSeparator />
                {section.map(renderItem)}
              </Fragment>
            ))}
          </PopoverBody>
        </div>
      </Popover>
      <Popover
        open={confirmingDelete}
        onOpenChange={setConfirmingDelete}
        anchorRef={triggerRef}
        placement="bottom-end"
        minWidth={216}
        ariaLabel="Confirm delete chat"
      >
        <PopoverBody>
          <PopoverLabel>Delete this chat permanently?</PopoverLabel>
          <PopoverItem icon="ph:x" onSelect={() => setConfirmingDelete(false)}>
            Cancel
          </PopoverItem>
          <PopoverItem icon="ph:trash" danger disabled={deleting} onSelect={() => onDelete?.()}>
            {deleting ? "Deleting…" : "Delete chat"}
          </PopoverItem>
        </PopoverBody>
      </Popover>
      <ProjectPickerPopover
        open={projectPickerOpen}
        preferenceFamiliarId={familiarId}
        onOpenChange={setProjectPickerOpen}
        anchorRef={triggerRef}
        projects={projects}
        value={projectId}
        onChange={onProjectChange}
        onAddProject={onAddProject}
        registerCurrentRoot={registerCurrentRoot}
        onRegisterCurrentRoot={onRegisterCurrentRoot}
        placement="bottom-end"
        ariaLabel="Project for this chat"
      />
    </>
  );
}


/** Direct session-lifecycle action (cave-zolo): archive on live sessions,
 *  unarchive on archived ones — the same reversible verb pair the kebab used
 *  to hide. Reversible, so no confirm step (unlike Delete): an archived chat
 *  leaves every rail but stays reachable from the chat list's "Show archived"
 *  toggle. */
export function ArchiveChatButton({
  archived,
  archiving,
  onSetArchived,
}: {
  archived: boolean;
  archiving: boolean;
  onSetArchived: (archived: boolean) => void;
}) {
  const action = archiveAction({ archived, archiving });
  return (
    <button
      type="button"
      className="cave-chat-archive-btn focus-ring"
      onClick={() => onSetArchived(!archived)}
      disabled={archiving}
      aria-label={action.label}
      aria-busy={archiving}
      title={action.title}
    >
      <Icon name={action.icon} width={14} aria-hidden />
    </button>
  );
}

/** Direct voice-call action (cave-zolo): rings the session's familiar without
 *  opening the kebab. Same gating the kebab item had — needs a configured
 *  voice provider, and one call at a time. */
export function VoiceCallButton({
  familiar,
  voiceActive,
  onOpenVoice,
}: {
  familiar: Familiar;
  voiceActive: boolean;
  onOpenVoice: () => void;
}) {
  const action = voiceAction({
    voiceConfigured: Boolean(familiar.voiceProvider),
    voiceActive,
    familiarName: familiar.display_name,
  });
  return (
    <button
      type="button"
      className="focus-ring voice-call-button"
      onClick={onOpenVoice}
      disabled={action.disabled}
      aria-label={action.label}
      title={action.label}
    >
      <Icon name="ph:phone" width={14} aria-hidden />
    </button>
  );
}


export function ChatTitleEditable({
  session,
  displayTitleOverride,
  onSessionsChanged,
  headline = false,
  generateTitle,
  readOnly = false,
}: {
  session: SessionRow;
  /** When set, displayed in place of session.title (e.g. to hide a raw
   *  "Task context: …" seed prompt that leaked through as the title). The
   *  edit input still pre-fills with the override so accepting it patches
   *  the canonical title in the daemon/state. */
  displayTitleOverride?: string | null;
  onSessionsChanged?: () => void | Promise<void>;
  /** Render as a full-width all-caps headline row above the context chips
   *  instead of an inline title inside the session chip. */
  headline?: boolean;
  /** Derives a fresh title from the live transcript (cave-quiva). Supplied by
   *  the surface that actually holds the turns; when omitted the sparkle is
   *  not rendered, so title rows without a transcript in scope degrade to the
   *  manual pencil rather than shipping a control that can only no-op. */
  generateTitle?: () => string | null;
  readOnly?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const baseTitle = displayTitleOverride ?? session.title ?? "";
  const [value, setValue] = useState(baseTitle);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const submittedRef = useRef(false);
  const mountedRef = useRef(true);
  const onSessionsChangedRef = useRef(onSessionsChanged);
  onSessionsChangedRef.current = onSessionsChanged;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!editing) setValue(baseTitle);
  }, [baseTitle, editing]);

  useEffect(() => {
    if (readOnly) {
      submittedRef.current = true;
      setEditing(false);
    }
  }, [readOnly]);

  useEffect(() => {
    if (!editing) return;
    submittedRef.current = false;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);

  const refreshSessions = () => {
    if (mountedRef.current) void onSessionsChangedRef.current?.();
  };

  // Rename has two entry points into the same edit mode: the pencil button
  // beside the title and clicking the title text. (The overflow menu's Rename
  // item and its window-event bridge died in cave-zolo — the pencil is the
  // one affordance.)

  const display = baseTitle || session.id;

  // A resolved fetch is not necessarily successful. Only a genuine success or
  // the title CAS conflict contract has authoritative state worth refreshing.
  const patchTitle = async (title: string, ownership: "manual" | "auto" = "manual", replaceManual = false) => {
    try {
      const body = ownership === "auto"
        ? {
            title,
            titleOwnership: "auto" as const,
            autoDefaults: session.title ? [session.title] : [],
            ...(replaceManual && {
              replaceManualTitle: true,
              observedTitle: session.title,
              observedTitleRevision: session.titleRevision ?? 0,
            }),
          }
        : { title };
      const res = await fetch(`/api/sessions/${encodeURIComponent(session.id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({ ok: res.ok }));
      const titleOwnershipConflict =
        ownership === "auto" &&
        replaceManual &&
        res.status === 409 &&
        json?.ok === false &&
        json?.conflict === true &&
        (json?.title === null || typeof json?.title === "string") &&
        Number.isSafeInteger(json?.titleRevision) &&
        json.titleRevision >= 0;
      if (titleOwnershipConflict) {
        refreshSessions();
        return;
      }
      if (!res.ok || json?.ok === false) return;
      refreshSessions();
    } catch {
      /* transient — next sessions poll will reconcile */
    }
  };

  const submit = async () => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    const trimmed = value.trim();
    setEditing(false);
    if (trimmed === (session.title ?? "").trim()) return;
    await patchTitle(trimmed);
  };

  // Regenerate the name from the transcript. The derivation is pure and
  // synchronous (chat-title-generation.ts) — the visible "generating" state
  // covers the PATCH, not the naming. A null derivation means the thread has
  // nothing to name itself after yet, so the current title is left alone
  // rather than blanked.
  const generate = async () => {
    if (generating) return;
    const next = generateTitle?.()?.trim();
    if (!next) return;
    setGenerating(true);
    try {
      if (next !== (session.title ?? "").trim()) await patchTitle(next, "auto", true);
    } finally {
      if (mountedRef.current) setGenerating(false);
    }
  };

  const cancel = () => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    setValue(baseTitle);
    setEditing(false);
  };

  const inputClassName = headline
    ? "cave-chat-title-input min-w-0 flex-1 rounded-sm bg-transparent text-[length:var(--text-base)] font-semibold uppercase tracking-[0.12em] leading-tight text-[var(--text-primary)] outline-none"
    : "cave-chat-title-input min-w-0 flex-1 rounded-sm bg-transparent text-[length:var(--text-md)] font-semibold leading-tight text-[var(--text-primary)] outline-none";

  // No flex-1 on the title button itself — the wrapper carries the stretch so
  // the pencil sits flush against the title text instead of drifting to the
  // far edge of the free space.
  const buttonClassName = headline
    ? "min-w-0 flex-1 truncate text-left text-[length:var(--text-base)] font-semibold uppercase tracking-[0.12em] leading-tight text-[var(--text-primary)] transition-colors hover:text-[color-mix(in_oklch,var(--accent-presence)_70%,var(--text-primary))]"
    : "min-w-0 truncate text-left text-[length:var(--text-md)] font-semibold leading-tight text-[var(--text-primary)] transition-colors hover:text-[color-mix(in_oklch,var(--accent-presence)_70%,var(--text-primary))]";
  const readOnlyTitleClassName = headline
    ? "min-w-0 flex-1 truncate text-left text-[length:var(--text-base)] font-semibold uppercase tracking-[0.12em] leading-tight text-[var(--text-primary)]"
    : "min-w-0 truncate text-left text-[length:var(--text-md)] font-semibold leading-tight text-[var(--text-primary)]";

  if (editing && !readOnly) {
    return (
      <input
        ref={inputRef}
        type="text"
        className={inputClassName}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            void submit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            cancel();
          }
        }}
        onBlur={() => void submit()}
        aria-label="Chat title"
        maxLength={200}
      />
    );
  }

  return (
    <span className={headline ? "cave-chat-title flex w-full min-w-0 items-center gap-1.5" : "cave-chat-title flex min-w-0 flex-1 items-center gap-1"}>
      {/* cave-quiva: name-this-chat leads the title row. The glyph stays hidden
          until hover/focus so a settled header reads title-first; the control
          is only rendered when a transcript is actually in scope.
          aria-disabled rather than disabled: a disabled button loses focus the
          instant it flips, dropping a keyboard user who pressed Enter back to
          the body. Re-entry is already blocked in the handler, so the native
          disable buys nothing and costs the focus ring. */}
      {generateTitle && !readOnly ? (
        <button
          type="button"
          className="cave-chat-title-spark focus-ring"
          data-generating={generating ? "true" : undefined}
          title={generating ? "Generating name" : "Generate name"}
          aria-label={generating ? "Generating name" : "Generate name"}
          aria-busy={generating || undefined}
          aria-disabled={generating || undefined}
          onClick={(e) => {
            e.stopPropagation();
            void generate();
          }}
        >
          <Icon name="ph:sparkle" width={11} aria-hidden />
        </button>
      ) : null}
      {readOnly ? (
        <span className={readOnlyTitleClassName} title={display}>
          {display}
        </span>
      ) : (
        <button
          type="button"
          className={buttonClassName}
          data-generating={generating ? "true" : undefined}
          title={`${display} — click to rename`}
          onClick={(e) => {
            e.stopPropagation();
            setEditing(true);
          }}
        >
          {display}
        </button>
      )}
      {/* Explicit rename affordance — click-to-rename on the title alone is
          invisible; the pencil makes renaming discoverable without opening
          the overflow menu. */}
      {!readOnly ? (
        <button
          type="button"
          title="Rename chat"
          aria-label="Rename chat"
          onClick={(e) => {
            e.stopPropagation();
            setEditing(true);
          }}
          className="focus-ring grid h-5 w-5 shrink-0 place-items-center rounded text-[var(--text-muted)] opacity-60 transition-all hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)] hover:opacity-100"
        >
          <Icon name="ph:pencil-simple" width={11} aria-hidden />
        </button>
      ) : null}
    </span>
  );
}

/** Above this many candidates the coven submenu gains a search field. */
const COVEN_SEARCH_THRESHOLD = 8;

const COVEN_ITEM_SELECTOR = '[role="menuitem"]:not(:disabled)';

/**
 * "Start a coven with…" as one submenu row (#6927 item 2, D1). The flat list
 * of every familiar made Session options about 600px tall. The current
 * familiar is already excluded by `addableFamiliars`.
 *
 * The list handles its own arrow keys: the panel is portaled, and React would
 * otherwise bubble them to the root menu's handler, which only knows the root
 * menu's items.
 */
function CovenSubmenu({ familiars, onPick }: { familiars: Familiar[]; onPick: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const searchable = familiars.length > COVEN_SEARCH_THRESHOLD;
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? familiars.filter((candidate) => candidate.display_name.toLowerCase().includes(needle) || candidate.id.toLowerCase().includes(needle))
    : familiars;
  const items = () => Array.from(listRef.current?.querySelectorAll<HTMLElement>(COVEN_ITEM_SELECTOR) ?? []);

  const onListKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const rows = items();
    if (rows.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    const current = rows.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowUp" && current === 0 && searchable) {
      searchRef.current?.focus();
      return;
    }
    const next = e.key === "Home" ? 0
      : e.key === "End" ? rows.length - 1
        : e.key === "ArrowDown" ? (current + 1) % rows.length
          : current <= 0 ? rows.length - 1 : current - 1;
    rows[next]?.focus();
  };

  const rows = shown.map((candidate) => (
    <PopoverItem
      key={candidate.id}
      leading={<span aria-hidden><FamiliarIcon familiar={candidate} size="sm" /></span>}
      title={`Continue this chat in a coven with ${candidate.display_name}`}
      onSelect={() => onPick(candidate.id)}
    >
      {candidate.display_name}
    </PopoverItem>
  ));

  return (
    <PopoverSubmenu
      icon="ph:users-three"
      label="Start a coven with…"
      hint={familiars.length}
      minWidth={220}
      panelRole={searchable ? "dialog" : "menu"}
    >
      {searchable ? (
        <SearchInput
          ref={searchRef}
          value={query}
          onValueChange={setQuery}
          placeholder="Search familiars"
          aria-label="Search familiars"
          // The flyout focuses its first [tabindex] on keyboard open, so the
          // field is where typing starts.
          tabIndex={0}
          containerClassName="cave-coven-submenu__search"
          onKeyDown={(e) => {
            // Left/Right move the caret here; the flyout would close on them.
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") e.stopPropagation();
            if (e.key === "ArrowDown") {
              e.preventDefault();
              e.stopPropagation();
              items()[0]?.focus();
            }
          }}
        />
      ) : null}
      <div
        ref={listRef}
        role={searchable ? "menu" : "presentation"}
        aria-label={searchable ? "Familiars" : undefined}
        onKeyDown={onListKeyDown}
      >
        {rows}
        {shown.length === 0 ? (
          <p className="cave-coven-submenu__empty" role="status">No familiar matches “{query.trim()}”.</p>
        ) : null}
      </div>
    </PopoverSubmenu>
  );
}

function ReplyRetentionItem({ sessionId }: { sessionId: string }) {
  const url = "/api/chat/conversation/" + encodeURIComponent(sessionId) + "/attribution";
  const [enabled, setEnabled] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(url, { cache: "no-store", signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(value => {
        if (!controller.signal.aborted && typeof value?.enabled === "boolean") setEnabled(value.enabled);
      }).catch(() => {});
    return () => controller.abort();
  }, [url]);
  if (enabled === undefined) return null;
  async function toggle() {
    if (busy || failed) return;
    setBusy(true);
    try {
      const response = await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !enabled }) });
      if (!response.ok || (await response.json()).enabled !== !enabled) setFailed(true);
      else setEnabled(!enabled);
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  return (
    <PopoverItem checked={enabled} checkedRole="checkbox" disabled={busy || failed} onSelect={() => void toggle()}
      title="For this chat only. Supported local Coven runs store the final redacted assistant reply for verification. Turning this off affects future runs.">
      <span className="inline-block max-w-36 whitespace-normal text-left">
        {failed ? "Reopen to check saving status" : "Save redacted replies in Coven"}
      </span>
    </PopoverItem>
  );
}
