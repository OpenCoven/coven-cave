"use client";

// Board snapshot for the Home dashboard's "Open work" board (launcher 3a).
// One /api/board GET, mapped to the lean fields the board rows and filter tabs
// need: title, familiar ownership, column status (→ row kind + chip), priority,
// and — for running cards — the timeout badge inputs (runningSince/timeoutMs).
// A failed fetch keeps the last list, or the empty one, and never errors.
//
// This is a dedicated dashboard fetch for suggestion and pending-task
// helper) because the dashboard needs the richer per-card lifecycle fields
// that helper deliberately drops.

import { useEffect, useState } from "react";
import type { CardLifecycle, CardPriority, CardStatus } from "@/lib/cave-board-types";

export type DashboardCard = {
  id: string;
  title: string;
  familiarId: string | null;
  status: CardStatus;
  priority: CardPriority;
  lifecycle: CardLifecycle;
  updatedAt: string;
  runningSince?: string;
  timeoutMs?: number;
  needsHuman?: boolean;
};

/** The last board read, so the next new chat shows its tasks at once instead of
 *  pushing the page around when they arrive (#7309). Every mount still reads. */
let lastCards: DashboardCard[] = [];

export function useDashboardBoard(): DashboardCard[] {
  const [cards, setCards] = useState<DashboardCard[]>(lastCards);
  useEffect(() => {
    let alive = true;
    fetch("/api/board", { cache: "no-store" })
      .then((r) => {
        // Refused: what was read before is no longer this window's to show.
        if (r.status === 401 || r.status === 403) return { ok: true, cards: [] };
        return r.json();
      })
      .then((j) => {
        if (!j?.ok || !Array.isArray(j.cards)) return;
        lastCards = j.cards.map(
          (c: DashboardCard): DashboardCard => ({
            id: c.id,
            title: c.title,
            familiarId: c.familiarId ?? null,
            status: c.status,
            priority: c.priority,
            lifecycle: c.lifecycle,
            updatedAt: c.updatedAt,
            runningSince: c.runningSince,
            timeoutMs: c.timeoutMs,
            needsHuman: c.needsHuman,
          }),
        );
        if (alive) setCards(lastCards);
      })
      .catch(() => {
        /* board unreachable — keep the last read, or the empty state */
      });
    return () => {
      alive = false;
    };
  }, []);
  return cards;
}
