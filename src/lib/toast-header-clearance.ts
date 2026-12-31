/**
 * Where the inbox toast stack may start so it never covers a surface header's
 * controls (#5531).
 *
 * The stack is pinned top-right under the shell's own top band. Surface
 * headers sit right below that band and carry their actions on the right —
 * Tasks' Filter / New task / Select tasks / ⋯ — which is exactly the column
 * the stack occupies. Header bands wrap on narrow widths, so no static offset
 * clears them; the stack measures the shared header primitives instead.
 */

/** Surface header and toolbar bands that keep their controls clear of toasts.
 *  Other surfaces keep the stack's default position under the shell band. */
export const TOAST_CLEARANCE_HEADER_SELECTOR = [
  // The app update bar carries its actions on the right, above every header.
  ".shell-update-bar",
  ".ui-surface-toolbar",
  ".ui-view-header",
  ".surface-compact-header",
  ".gh-compact-header",
  ".chat-scope-tabs",
  // Relations has its own toolbar below the Memories surface header.
  ".grimoire-graph-toolbar",
].join(", ");

/** Space between a header's bottom edge and the first toast. */
export const TOAST_HEADER_GAP_PX = 8;

export type ClearanceRect = {
  left: number; right: number; top: number; bottom: number;
  /** Primary toolbars may follow a wrapping surface header on phones. */
  primaryToolbar?: boolean;
};

/**
 * The lowest bottom edge (plus the gap) of any header band that shares the
 * stack's column, or null when none does. Only bands in the top third of the
 * viewport count: a header deep in a scrolled pane or a lower split is not the
 * chrome the stack is stacked against, and following it would push toasts off
 * screen. An explicitly identified primary toolbar may extend to the top
 * half. When an offline banner pushes that toolbar lower, clear it if the
 * stack would cover it and there is room for its first card below it.
 */
export function toastHeaderClearance(
  column: Pick<ClearanceRect, "left" | "right"> & { height?: number },
  headers: readonly ClearanceRect[],
  viewportHeight: number,
  firstToastHeight = 0,
): number | null {
  const overlapping = headers.filter(header =>
    header.bottom > header.top && header.right > column.left && header.left < column.right,
  );
  let lowest: number | null = null;
  for (const header of overlapping) {
    if (header.top >= viewportHeight / (header.primaryToolbar ? 2 : 3)) continue;
    lowest = Math.max(lowest ?? header.bottom, header.bottom);
  }
  if (lowest !== null && firstToastHeight > 0) {
    const toastTop = lowest + TOAST_HEADER_GAP_PX;
    const toastBottom = toastTop + (column.height ?? firstToastHeight);
    for (const header of overlapping) {
      const coversToolbar = header.top < toastBottom && header.bottom > toastTop;
      const fitsBelow = header.bottom + TOAST_HEADER_GAP_PX + firstToastHeight <= viewportHeight;
      if (header.primaryToolbar && coversToolbar && fitsBelow) {
        lowest = Math.max(lowest, header.bottom);
      }
    }
  }
  return lowest === null ? null : Math.ceil(lowest + TOAST_HEADER_GAP_PX);
}
