"use client";

import "@/styles/cave-composer.css";

// ComposerAddMenu — the shared hierarchical "+" menu body for
// Chat. Mirrors the reference design's cascade: attach on top, then
// "Add to project ›", "Add from GitHub", and Skills/Connectors flyouts, with
// the relocated legacy utilities (dictation, call, snippets, Model & tuning,
// enhance) grouped below. The host owns the trigger, Popover shell,
// and chained picker anchors. This component renders the menu content.
//
// Skills and connectors load lazily on first open (useComposerSkills /
// useConnectedServers); picking a skill inserts `/skill <id> ` into the
// composer for argument editing (the host wires onPickSkill → setText/focus).

import { type ReactNode } from "react";
import { Icon, type IconName } from "@/lib/icon";
import { PopoverLabel, PopoverSeparator, PopoverSubmenu } from "@/components/ui/popover";
import { ENHANCE_INTENTS, type EnhanceIntent } from "@/lib/prompt-enhancer";
import { useComposerSkills } from "@/lib/composer-add-menu-data";
import { useConnectedServers } from "@/lib/connected-servers";
import { openFamiliarConnectors } from "@/lib/familiar-connectors-events";
import { resolveMarketplaceLogo } from "@/lib/marketplace-logo";
import type { SkillOption } from "@/lib/slash-skill";
import { CHAT_OPEN_SKILLS_EVENT, markSkillsTabPending } from "@/lib/chat-tab-events";
import {
  projectAccessLabel,
  type ProjectAccessLevel,
} from "@/lib/project-access-levels";

/** Route "Browse the Marketplace" to the Marketplace surface. */
function openMarketplace() {
  window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "marketplace" } }));
}

/** Keep the destination pending while the Familiar page mounts. */
function openSkillsTab() {
  markSkillsTabPending();
  window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "familiar" } }));
  window.setTimeout(() => window.dispatchEvent(new CustomEvent(CHAT_OPEN_SKILLS_EVENT)), 0);
}

/** Menu row with an icon, label, and optional shortcut or hint. */
export function AddMenuRow({
  icon,
  label,
  hint,
  shortcut,
  description,
  disabled,
  onSelect,
  ariaLabel,
  ariaPressed,
  role = "menuitem",
  checked,
  live,
  title,
}: {
  icon: IconName;
  label: ReactNode;
  /** Trailing shortcut hint, monospace muted (e.g. "⌘⇧A" or "/"). */
  hint?: string;
  shortcut?: string;
  description?: string | null;
  disabled?: boolean;
  onSelect: () => void;
  ariaLabel?: string;
  /** Toggle items (dictation) keep their pressed state for AT parity. */
  ariaPressed?: boolean;
  role?: "menuitem" | "menuitemcheckbox" | "menuitemradio";
  checked?: boolean;
  /** Accent-pulses the icon (live dictation / enhancing). */
  live?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      className="ui-popover-item composer-plus__item"
      role={role}
      aria-checked={role === "menuitem" ? undefined : checked}
      aria-pressed={ariaPressed}
      aria-label={ariaLabel}
      disabled={disabled}
      title={title}
      onClick={onSelect}
    >
      <Icon
        name={icon}
        width={14}
        aria-hidden
        className={live ? "composer-plus__icon--live" : undefined}
      />
      <span className="composer-plus__item-label">{label}{description && <small className="composer-plus__description">{description}</small>}</span>
      {shortcut && <kbd className="composer-plus__shortcut" aria-hidden>{shortcut}</kbd>}
      {hint ? (
        <span className="composer-plus__hint" aria-hidden>
          {hint}
        </span>
      ) : null}
      {role !== "menuitem" && checked ? (
        <Icon name="ph:check" width={12} aria-hidden />
      ) : null}
    </button>
  );
}

function MenuNote({ children }: { children: ReactNode }) {
  return <div className="composer-add__note">{children}</div>;
}

export type AddMenuProjectsSection = {
  /** Pre-sorted list (hosts own ordering). */
  projects: Array<{ id: string; name: string; access?: ProjectAccessLevel }>;
  /** Currently selected project id (or the no-project id / null). */
  selectedId: string | null;
  onPick: (id: string) => void;
  /** When set, renders a "No project" choice bound to this id. */
  noProjectId?: string;
  onStartNewProject?: () => void;
};

export type AddMenuLegacySection = {
  /** Omit when no ears engine exists — mirrors the old mic's render gate. */
  dictation?: {
    listening: boolean;
    toggle: () => void;
    disabled?: boolean;
  };
  /** Voice call — omit when the surface has no call affordance. */
  call?: {
    onSelect: () => void;
    disabled?: boolean;
  };
  promptSnippets?: {
    onSelect: () => void;
    disabled?: boolean;
  };
  /** Opens the existing composer options panel ("Model & tuning…"). */
  onOpenModelTuning?: () => void;
  /** One-click smart enhance + an intents flyout (the old split control). */
  enhance?: {
    onEnhance: (intent: EnhanceIntent) => void;
    disabled?: boolean;
    loading?: boolean;
    /** Why Enhance can't run (e.g. no familiar): disables it and shows the reason. */
    unavailableReason?: string | null;
  };
};

/** The phone chat action strip's actions (#5529). At rest on a phone the
 *  strip is folded away, so Auto, Retry, Summarize and the call live here;
 *  Attach is already the first row and Stop stays on the composer's own
 *  busy button. */
export type AddMenuPhoneActions = {
  auto: { selected: boolean; running: boolean; disabled?: boolean; onSelect: () => void };
  retry: { disabled?: boolean; onSelect: () => void };
  summarize: { disabled?: boolean; onSelect: () => void };
  call: { disabled?: boolean; onSelect: () => void };
  guidance?: { label: string; onSelect: () => void };
};

export function ComposerAddMenu({
  open,
  onClose,
  attach,
  phoneActions,
  projects,
  github,
  skills,
  connectors,
  legacy,
  footer,
}: {
  /** Host popover's open state — gates the lazy skills/connectors fetches. */
  open: boolean;
  /** Close the host popover (called before every leaf action). */
  onClose: () => void;
  attach: {
    onSelect: () => void;
    disabled?: boolean;
    /** Platform-aware shortcut hint (e.g. "⌘⇧A"). */
    hint?: string;
  };
  /** Phone only: the folded action strip's actions, listed first. */
  phoneActions?: AddMenuPhoneActions;
  projects?: AddMenuProjectsSection;
  /** "Add from GitHub" — either a plain row (onSelect) or a flyout hosting
   *  the chat's linked-work rows (submenu). */
  github?:
    | {
        onSelect: () => void;
        disabled?: boolean;
      }
    | { submenu: ReactNode };
  skills?: {
    /** Insert `/skill <id> ` into the composer for argument editing. */
    onPickSkill: (skill: SkillOption) => void;
    /** Search for a skill to add or use, over the chat. */
    onFindSkill: () => void;
  };
  /** The connectors this chat's runtime has. */
  connectors?: {
    harnessId: string;
    /** Start a message with this connector's name. */
    onUse: (title: string) => void;
    /** Find, connect or sign in, over the chat. */
    onFind: () => void;
  };
  legacy?: AddMenuLegacySection;
  /** Surface-specific rows appended below the legacy group (chat: Model &
   *  tuning, Branch, Response options). */
  footer?: ReactNode;
}) {
  const skillData = useComposerSkills(open && Boolean(skills));
  const connectorData = useConnectedServers(connectors?.harnessId, open);
  const enhanceUnavailable = legacy?.enhance?.loading ? null : legacy?.enhance?.unavailableReason ?? null;
  const enhanceDisabled = Boolean(legacy?.enhance && (legacy.enhance.loading || legacy.enhance.disabled || enhanceUnavailable));

  return (
    <>
      {phoneActions ? (
        <>
          <AddMenuRow
            icon="ph:magic-wand-fill"
            label={phoneActions.auto.running ? "Auto mission status" : "Auto mode"}
            role={phoneActions.auto.running ? "menuitem" : "menuitemcheckbox"}
            checked={phoneActions.auto.running ? undefined : phoneActions.auto.selected}
            ariaLabel={
              phoneActions.auto.running
                ? "Check Auto mission status"
                : phoneActions.auto.selected
                  ? "Leave Auto mode"
                  : "Select Auto mode"
            }
            disabled={phoneActions.auto.disabled}
            onSelect={() => {
              onClose();
              phoneActions.auto.onSelect();
            }}
          />
          <AddMenuRow
            icon="ph:arrow-clockwise"
            label="Retry last message"
            disabled={phoneActions.retry.disabled}
            onSelect={() => {
              onClose();
              phoneActions.retry.onSelect();
            }}
          />
          <AddMenuRow
            icon="ph:magnifying-glass"
            label="Summarize session"
            disabled={phoneActions.summarize.disabled}
            onSelect={() => {
              onClose();
              phoneActions.summarize.onSelect();
            }}
          />
          <AddMenuRow
            icon="ph:phone"
            label="Start a call"
            ariaLabel="Start voice call"
            disabled={phoneActions.call.disabled}
            onSelect={() => {
              onClose();
              phoneActions.call.onSelect();
            }}
          />
          {phoneActions.guidance ? <AddMenuRow icon="ph:info" label={phoneActions.guidance.label} onSelect={() => { onClose(); phoneActions.guidance!.onSelect(); }} /> : null}
          <PopoverSeparator />
        </>
      ) : null}
      <AddMenuRow
        icon="ph:paperclip"
        label="Add files or photos"
        shortcut={attach.hint}
        ariaLabel="Attach images, videos, or files"
        disabled={attach.disabled}
        onSelect={() => {
          onClose();
          attach.onSelect();
        }}
      />
      {projects ? (
        <PopoverSubmenu icon="ph:archive" label="Add to project" minWidth={220}>
          {projects.projects.length === 0 ? (
            <MenuNote>No projects yet.</MenuNote>
          ) : (
            projects.projects.map((p) => {
              const access = p.access ? projectAccessLabel(p.access) : null;
              return (
                <AddMenuRow
                  key={p.id}
                  icon="ph:folder"
                  label={p.name}
                  hint={access ?? undefined}
                  ariaLabel={access ? `${p.name}, ${access} access` : p.name}
                  role="menuitemradio"
                  checked={projects.selectedId === p.id}
                  onSelect={() => {
                    onClose();
                    projects.onPick(p.id);
                  }}
                />
              );
            })
          )}
          {projects.noProjectId ? (
            <AddMenuRow
              icon="ph:folder-simple-dashed"
              label="No project"
              role="menuitemradio"
              checked={projects.selectedId === projects.noProjectId}
              onSelect={() => {
                onClose();
                projects.onPick(projects.noProjectId!);
              }}
            />
          ) : null}
          {projects.onStartNewProject ? (
            <>
              <PopoverSeparator />
              <AddMenuRow
                icon="ph:plus"
                label="Start a new project"
                onSelect={() => {
                  onClose();
                  projects.onStartNewProject!();
                }}
              />
            </>
          ) : null}
        </PopoverSubmenu>
      ) : null}
      {github ? (
        "submenu" in github ? (
          <PopoverSubmenu icon="ph:github-logo" label="Add from GitHub" minWidth={260}>
            {github.submenu}
          </PopoverSubmenu>
        ) : (
          <AddMenuRow
            icon="ph:github-logo"
            label="Add from GitHub"
            disabled={github.disabled}
            onSelect={() => {
              onClose();
              github.onSelect();
            }}
          />
        )
      ) : null}
      {skills ? (
        <PopoverSubmenu icon="ph:puzzle-piece" label="Skills" minWidth={230}>
          {skillData.loading ? <MenuNote>Loading skills…</MenuNote> : null}
          {skillData.failed && !skillData.loading ? (
            <>
              <MenuNote>Your skills couldn’t be loaded.</MenuNote>
              <AddMenuRow icon="ph:arrow-clockwise" label="Try again" onSelect={skillData.retry} />
            </>
          ) : null}
          {skillData.loaded && !skillData.failed && skillData.skills.length === 0 ? (
            <MenuNote>No skills installed yet.</MenuNote>
          ) : null}
          {skillData.skills.map((s) => (
            <AddMenuRow
              key={s.id}
              icon="ph:puzzle-piece"
              label={s.name || s.id}
              title={s.description}
              onSelect={() => {
                onClose();
                skills.onPickSkill(s);
              }}
            />
          ))}
          <PopoverSeparator />
          <AddMenuRow
            icon="ph:magnifying-glass"
            label="Find a skill…"
            onSelect={() => {
              onClose();
              skills.onFindSkill();
            }}
          />
          <AddMenuRow
            icon="ph:wrench"
            label="Manage skills"
            onSelect={() => {
              onClose();
              openSkillsTab();
            }}
          />
          <AddMenuRow
            icon="ph:storefront"
            label="Browse the Marketplace"
            onSelect={() => {
              onClose();
              openMarketplace();
            }}
          />
        </PopoverSubmenu>
      ) : null}
      {connectors ? (
        <PopoverSubmenu icon="ph:plugs" label="Connectors" minWidth={230}>
          {connectorData.data?.servers.map((server) => (
            <AddMenuRow
              key={server.name}
              icon="ph:plug"
              label={resolveMarketplaceLogo(server.name, server.name).title}
              hint={!server.enabled ? "Off" : server.signIn === "needed" ? "Sign in" : undefined}
              onSelect={() => {
                onClose();
                // One that can't be used yet opens where it can be fixed.
                if (server.enabled && server.signIn !== "needed") connectors.onUse(resolveMarketplaceLogo(server.name, server.name).title);
                else connectors.onFind();
              }}
            />
          ))}
          {connectorData.data?.servers.length ? null : (
            <MenuNote>
              {connectorData.error
                ?? (!connectorData.data
                  ? "Loading connectors…"
                  : connectorData.data.runtimeName ? "Nothing connected yet." : "Cave can’t list this runtime’s connectors.")}
            </MenuNote>
          )}
          <PopoverSeparator />
          <AddMenuRow
            icon="ph:magnifying-glass"
            label="Find a connector…"
            onSelect={() => {
              onClose();
              connectors.onFind();
            }}
          />
          <AddMenuRow
            icon="ph:wrench"
            label="Manage connectors"
            onSelect={() => {
              onClose();
              openFamiliarConnectors();
            }}
          />
        </PopoverSubmenu>
      ) : null}
      {legacy ? (
        <>
          {(legacy.dictation || legacy.call) && <PopoverLabel>Voice</PopoverLabel>}
          {legacy.dictation ? (
            <AddMenuRow
              icon="ph:microphone"
              label={legacy.dictation.listening ? "Stop dictation" : "Dictate message"}
              role="menuitemcheckbox"
              checked={legacy.dictation.listening}
              ariaLabel={legacy.dictation.listening ? "Stop dictation" : "Dictate your message"}
              ariaPressed={legacy.dictation.listening}
              live={legacy.dictation.listening}
              disabled={legacy.dictation.disabled}
              onSelect={() => {
                onClose();
                legacy.dictation!.toggle();
              }}
            />
          ) : null}
          {legacy.call ? (
            <AddMenuRow
              icon="ph:phone"
              label="Start a call"
              ariaLabel="Voice call"
              disabled={legacy.call.disabled}
              onSelect={() => {
                onClose();
                legacy.call!.onSelect();
              }}
            />
          ) : null}
          {(legacy.promptSnippets || legacy.enhance || legacy.onOpenModelTuning) && <PopoverLabel>Writing</PopoverLabel>}
          {legacy.promptSnippets ? (
            <AddMenuRow
              icon="ph:chat-centered-text"
              label="Prompt snippets"
              shortcut="/"
              disabled={legacy.promptSnippets.disabled}
              onSelect={() => {
                onClose();
                legacy.promptSnippets!.onSelect();
              }}
            />
          ) : null}
          {legacy.onOpenModelTuning ? (
            <AddMenuRow
              icon="ph:sliders-horizontal"
              label="Model & tuning…"
              onSelect={() => {
                onClose();
                legacy.onOpenModelTuning!();
              }}
            />
          ) : null}
          {legacy.enhance ? (
            <>
              {/* Same split semantics the old sparkle control had: the main
                  item is one-click smart enhance; the flyout carries the
                  intent list (Clarify, Expand, …) — a true submenu now
                  instead of the old in-place view swap. */}
              <AddMenuRow
                icon="ph:sparkle"
                label={legacy.enhance.loading ? "Enhancing…" : "Enhance prompt"}
                live={legacy.enhance.loading}
                disabled={enhanceDisabled}
                description={enhanceUnavailable}
                onSelect={() => {
                  onClose();
                  legacy.enhance!.onEnhance("auto");
                }}
              />
              {!enhanceDisabled && !legacy.enhance.loading && <PopoverSubmenu
                icon="ph:sparkle-bold"
                label="Enhance options"
                disabled={enhanceDisabled}
                minWidth={200}
              >
                {ENHANCE_INTENTS.map((intent) => (
                  <AddMenuRow
                    key={intent.id}
                    icon="ph:sparkle"
                    label={intent.label}
                    disabled={enhanceDisabled}
                    onSelect={() => {
                      onClose();
                      legacy.enhance!.onEnhance(intent.id);
                    }}
                  />
                ))}
              </PopoverSubmenu>}
            </>
          ) : null}
        </>
      ) : null}
      {footer}
    </>
  );
}
