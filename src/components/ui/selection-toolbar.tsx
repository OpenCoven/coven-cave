import type { ReactNode } from "react";

/**
 * Toolbar shown above a list when it's in multi-select mode: a Select all /
 * Clear toggle, an "N selected" count, caller-supplied bulk-action buttons, and
 * a Cancel button. Pairs with `useMultiSelect`. Styling mirrors the chat-list /
 * projects bulk-delete toolbar (#1602) so every surface reads the same.
 */
export function SelectionToolbar({
  allSelected,
  count,
  onToggleSelectAll,
  onCancel,
  selectAllLabel = "Select all",
  children,
}: {
  allSelected: boolean;
  count: number;
  onToggleSelectAll: () => void;
  onCancel?: () => void;
  /** Custom select-all copy (e.g. "Select all 12 matches" under a search). */
  selectAllLabel?: string;
  /** Bulk-action buttons (e.g. Pause, Resume, Delete) shown before Cancel. */
  children?: ReactNode;
}) {
  return (
    <div
      role="toolbar"
      aria-label="Bulk actions"
      className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 py-1.5"
    >
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onToggleSelectAll}
          className="focus-ring rounded px-1.5 py-0.5 text-[length:var(--text-xs)] font-medium text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
        >
          {allSelected ? "Clear" : selectAllLabel}
        </button>
        <span aria-live="polite" className="text-[length:var(--text-xs)] text-[var(--text-muted)]">{count} selected</span>
      </div>
      <div className="flex items-center gap-1">
        {children}
        {onCancel ? <button
          type="button"
          onClick={onCancel}
          className="focus-ring rounded px-1.5 py-0.5 text-[length:var(--text-xs)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
        >
          Cancel
        </button> : null}
      </div>
    </div>
  );
}
