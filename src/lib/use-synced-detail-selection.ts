import { useEffect, type Dispatch, type SetStateAction } from "react";

/** Reconcile an open detail with live rows without resetting an identical form. */
export function useSyncedDetailSelection<T extends { id: string }>(
  rows: readonly T[],
  selectedId: string | undefined,
  setSelected: Dispatch<SetStateAction<T | null>>,
): void {
  useEffect(() => {
    if (selectedId === undefined) return;
    const fresh = rows.find((row) => row.id === selectedId) ?? null;
    setSelected((current) => {
      if (current?.id !== selectedId || current === fresh) return current;
      return JSON.stringify(current) === JSON.stringify(fresh) ? current : fresh;
    });
  }, [rows, selectedId, setSelected]);
}
