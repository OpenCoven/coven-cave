"use client";

import { useCallback } from "react";
import { useAutomationOverview } from "./use-automation-overview.ts";
import { inFlightView, parseInFlightOverview, type InFlightCache, type InFlightOverview, type InFlightView } from "./in-flight.ts";

const sessionCache: { current: InFlightCache } = { current: { lastGood: null, latest: null } };

async function readInFlight(signal: AbortSignal): Promise<InFlightOverview> {
  try {
    const res = await fetch("/api/coven-automation-occurrences", { cache: "no-store", signal });
    return parseInFlightOverview(await res.json().catch(() => null));
  } catch {
    return { kind: "unavailable" };
  }
}

export type AutomationInFlightHandle = {
  view: (id: string) => InFlightView;
  cache: InFlightCache;
  now: number;
  refresh: () => Promise<void>;
};

/** What every automation is doing right now, read only while `enabled` and the surface is visible. */
export function useAutomationInFlight(enabled: boolean): AutomationInFlightHandle {
  const { cache, now, refresh } = useAutomationOverview(enabled ? readInFlight : null, sessionCache);
  const view = useCallback((id: string) => inFlightView(cache, id, now), [cache, now]);
  return { view, cache, now, refresh };
}
