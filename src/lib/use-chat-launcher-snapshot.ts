"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { whenStartupSettled } from "./startup-gate.ts";
import { useRefreshOnFocus } from "./use-refresh-on-focus.ts";

type Snapshot<Entry, Context> = { items: Entry[]; context: Context };

/** Read a launcher snapshot after startup and refresh it when focus returns. */
export function useChatLauncherSnapshot<Entry, Context>(
  read: (signal: AbortSignal, force: boolean) => Promise<Snapshot<Entry, Context>>,
  emptyContext: Context,
  enabled: boolean,
): Snapshot<Entry, Context> & { loading: boolean } {
  const [snapshot, setSnapshot] = useState<Snapshot<Entry, Context> & { loading: boolean }>({
    items: [], context: emptyContext, loading: enabled,
  });
  const active = useRef<AbortController | null>(null);

  const load = useCallback(async (force = false) => {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    setSnapshot((previous) => ({ ...previous, loading: true }));
    try {
      await whenStartupSettled();
      if (signal.aborted) return;
      const next = await read(signal, force);
      if (!signal.aborted) setSnapshot({ ...next, loading: false });
    } catch {
      if (!signal.aborted) setSnapshot({ items: [], context: emptyContext, loading: false });
    }
  }, [emptyContext, read]);

  useEffect(() => {
    if (!enabled) {
      active.current?.abort();
      active.current = null;
      setSnapshot((previous) => ({ ...previous, items: [], loading: false }));
      return;
    }
    void load();
    return () => active.current?.abort();
  }, [enabled, load]);

  useRefreshOnFocus(() => load(true), { enabled });
  return snapshot;
}
