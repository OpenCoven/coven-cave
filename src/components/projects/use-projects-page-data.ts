"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { Card } from "@/lib/cave-board-types";
import type { ConsoleAccessGroup, ConsoleGrant } from "@/lib/permissions-console";
import { privateStateProjectIdsFrom } from "@/lib/private-state-access";
import { PROJECT_ACCESS_CHANGED_EVENT } from "@/lib/project-access-events";
import { invalidateSurfaceResources, readSurfaceResource } from "@/lib/surface-warmup-registry";
import { usePausablePoll } from "@/lib/use-pausable-poll";

export type GrantsSnapshot = {
  grants: ConsoleGrant[];
  groups: ConsoleAccessGroup[];
  /** Projects whose folder holds Cave's private state: never Full (#6451). */
  privateStateProjectIds: ReadonlySet<string>;
};

export type ProjectGrantsState = {
  data: GrantsSnapshot | null;
  loading: boolean;
  /** True when the last read failed. Earlier data, if any, stays in `data`. */
  failed: boolean;
  reload: () => Promise<void>;
};

/** Every direct grant and access group, from GET /api/project-grants. */
export function useProjectGrants(): ProjectGrantsState {
  const [data, setData] = useState<GrantsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const sequenceRef = useRef(0);

  const reload = useCallback(async () => {
    const sequence = ++sequenceRef.current;
    try {
      const res = await fetch("/api/project-grants", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const body: unknown = await res.json();
      if (sequence !== sequenceRef.current) return;
      const record = (body ?? {}) as { grants?: unknown; accessGroups?: unknown };
      setData({
        grants: Array.isArray(record.grants) ? (record.grants as ConsoleGrant[]) : [],
        groups: Array.isArray(record.accessGroups) ? (record.accessGroups as ConsoleAccessGroup[]) : [],
        privateStateProjectIds: privateStateProjectIdsFrom(body),
      });
      setFailed(false);
    } catch {
      if (sequence === sequenceRef.current) setFailed(true);
    } finally {
      if (sequence === sequenceRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Another surface changed a grant: Familiar → Projects, a refused chat's fix.
  useEffect(() => {
    const onChanged = () => void reload();
    window.addEventListener(PROJECT_ACCESS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(PROJECT_ACCESS_CHANGED_EVENT, onChanged);
  }, [reload]);

  return { data, loading, failed, reload };
}

export type BoardCardsState = {
  cards: Card[];
  loading: boolean;
  /** True when no read has succeeded yet and the last one failed. */
  failed: boolean;
  reload: (opts?: { force?: boolean }) => Promise<void>;
};

/**
 * Board cards for the per-project task counts. Reads the same shared snapshot
 * as Tasks and the sidebar badge, so opening this page costs no extra request
 * when one of them has just loaded.
 */
export function useBoardCards(): BoardCardsState {
  const [cards, setCards] = useState<Card[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const sequenceRef = useRef(0);
  const loadedRef = useRef(false);

  const reload = useCallback(async (opts?: { force?: boolean }) => {
    const sequence = ++sequenceRef.current;
    try {
      const { data } = await readSurfaceResource<{ ok?: boolean; cards?: Card[] }>("board:cards", opts?.force === true);
      if (sequence !== sequenceRef.current) return;
      if (!data.ok || !Array.isArray(data.cards)) throw new Error("board unavailable");
      loadedRef.current = true;
      setCards(data.cards);
      setFailed(false);
    } catch {
      // Keep the last good cards on a later failure; only a first read that
      // fails leaves the page without task counts.
      if (sequence === sequenceRef.current && !loadedRef.current) setFailed(true);
    } finally {
      if (sequence === sequenceRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    const onReload = () => {
      invalidateSurfaceResources("board:cards");
      void reload();
    };
    window.addEventListener("cave:board:reload", onReload);
    return () => window.removeEventListener("cave:board:reload", onReload);
  }, [reload]);

  // A familiar can finish or fail a task while this page is open.
  usePausablePoll(() => void reload({ force: true }), 30_000);

  return { cards, loading, failed, reload };
}
