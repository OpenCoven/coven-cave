import { useCallback, useEffect, useRef, useState } from "react";
import { usePausablePoll } from "@/lib/use-pausable-poll";

const REFRESH_MS = 30_000;
const CLOCK_MS = 15_000;

type OverviewResult = { kind: "available" | "invalid" | "unsupported" | "unavailable" };
type Available<Overview> = Extract<Overview, { kind: "available" }>;
type OverviewCache<Overview extends OverviewResult> = {
  lastGood: Available<Overview> | null;
  latest: Overview["kind"] | null;
};

function isAvailable<Overview extends OverviewResult>(result: Overview): result is Available<Overview> {
  return result.kind === "available";
}

/** Retain the latest successful overview through failed reads and remounts. */
export function useAutomationOverview<Overview extends OverviewResult>(
  read: ((signal: AbortSignal) => Promise<Overview>) | null,
  sessionCache: NoInfer<{ current: OverviewCache<Overview> }>,
) {
  const [cache, setCache] = useState(sessionCache.current);
  const [now, setNow] = useState(Date.now);
  const activeRequest = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    if (!read) return;
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    const result = await read(controller.signal);
    if (controller.signal.aborted) return;
    setCache((previous) => {
      const next = {
        lastGood: isAvailable(result) ? result : previous.lastGood,
        latest: result.kind,
      };
      sessionCache.current = next;
      return next;
    });
    setNow(Date.now());
  }, [read, sessionCache]);

  useEffect(() => {
    void refresh();
    return () => activeRequest.current?.abort();
  }, [refresh]);
  usePausablePoll(refresh, REFRESH_MS, { enabled: read !== null, serialize: true });
  usePausablePoll(() => setNow(Date.now()), CLOCK_MS);

  return { cache, now, refresh };
}
