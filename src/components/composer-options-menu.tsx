"use client";

import "@/styles/cave-composer.css";

// Shared inline response controls used by the Chat options submenu.
import { useEffect, useId, useRef } from "react";
import { SegmentedRadioGroup } from "@opencoven/ui/components/ui/segmented-control";
import { Icon } from "@/lib/icon";
import { ComposerHostChoices, useComposerHosts } from "@/components/composer-host-chip";
import type { ChatHostOption } from "@/lib/chat-hosts";

export type ComposerOptionChoice = {
  value: string;
  label: string;
  /** Shown but not choosable (aria-disabled); the section's `note` says why. */
  disabled?: boolean;
};

export type ComposerOptionSection = {
  /** Stable id (React key) — accessible name comes from `label`. */
  id: string;
  label: string;
  value: string;
  options: ComposerOptionChoice[];
  /** Keep a persisted model visible while scoped discovery is loading/degraded. */
  showUnlistedValue?: boolean;
  /** One line under the choices, such as why a choice is unavailable. */
  note?: string;
  onChange: (value: string) => void;
};

/** One labeled single-select rendered as a proper radiogroup: roving tabindex
 *  plus arrow-key navigation, so keyboard users move between options with one
 *  Tab stop per group rather than tabbing through every pill. */
export function ComposerOptionRadioGroup({
  label,
  value,
  options,
  showUnlistedValue = false,
  note,
  onChange,
}: ComposerOptionSection) {
  const noteId = useId();
  const visibleOptions =
    showUnlistedValue && value && !options.some((option) => option.value === value)
      ? [{ value, label: `Current selection · ${value} (not in current inventory)` }, ...options]
      : options;

  return (
    <div className="composer-options__section">
      <span className="composer-options__label">{label}</span>
      <SegmentedRadioGroup
        aria-label={label}
        value={value}
        options={visibleOptions}
        onValueChange={onChange}
        aria-describedby={note ? noteId : undefined}
        density="compact"
      />
      {note ? (
        <p id={noteId} className="mt-1.5 text-[length:var(--text-2xs)] leading-snug text-[var(--text-secondary)]">
          {note}
        </p>
      ) : null}
    </div>
  );
}

export function useComposerResponseHosts(hostValue: string, open: boolean) {
  const { options: hostOptions, load, removeHost } = useComposerHosts(hostValue);
  const hostRefreshPending = useRef(false);
  const hostsLoaded = useRef(false);

  useEffect(() => {
    if (!open) return;
    const force = hostRefreshPending.current;
    if (hostsLoaded.current && !force) return;
    hostRefreshPending.current = false;
    if (force) hostsLoaded.current = false;
    let cancelled = false;
    void load(force).then((loaded) => {
      if (!cancelled && loaded) hostsLoaded.current = true;
    });
    return () => {
      cancelled = true;
    };
  }, [load, open]);

  function refreshOnNextOpen() {
    hostRefreshPending.current = true;
  }

  return { hostOptions, removeHost, refreshOnNextOpen };
}

export function ComposerResponseSections({
  hostValue,
  hostOptions,
  onHostPick,
  onRemoveHost,
  sections,
  onConnectNew,
  onSaveAsTemplate,
  saveAsTemplateDisabled,
}: {
  hostValue: string;
  hostOptions: ChatHostOption[];
  onHostPick: (id: string) => void;
  onRemoveHost?: (host: string) => void;
  sections: ComposerOptionSection[];
  onConnectNew: () => void;
  onSaveAsTemplate?: () => void;
  saveAsTemplateDisabled?: boolean;
}) {
  return (
    <>
      {onSaveAsTemplate ? (
        <button
          type="button"
          className="composer-options__action composer-actions__inline-action focus-ring disabled:opacity-40"
          disabled={saveAsTemplateDisabled}
          onClick={onSaveAsTemplate}
        >
          <Icon name="ph:floppy-disk-bold" width={14} aria-hidden />
          Save draft as template…
        </button>
      ) : null}
      <div className="composer-options__section">
        <span className="composer-options__label">Host</span>
        <ComposerHostChoices
          options={hostOptions}
          value={hostValue}
          onRemoveHost={onRemoveHost}
          onPick={onHostPick}
          onConnectNew={onConnectNew}
        />
      </div>
      {sections.map((section) => (
        <ComposerOptionRadioGroup key={section.id} {...section} />
      ))}
    </>
  );
}
