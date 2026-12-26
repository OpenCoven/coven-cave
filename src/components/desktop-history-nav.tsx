"use client";

import { useSyncExternalStore } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { canMoveSurfaceHistory, moveSurfaceHistory, subscribeSurfaceHistory } from "@/lib/surface-history";

const cannotMove = () => false;

/** Back and Forward for every page. Each is enabled only when it leads somewhere. */
export function DesktopHistoryNav() {
  const canGoBack = useSyncExternalStore(subscribeSurfaceHistory, () => canMoveSurfaceHistory(-1), cannotMove);
  const canGoForward = useSyncExternalStore(subscribeSurfaceHistory, () => canMoveSurfaceHistory(1), cannotMove);

  return (
    <div className="shell-top-history" role="group" aria-label="History">
      <IconButton
        icon="ph:caret-left"
        className="shell-top-toggle focus-ring"
        aria-label="Go back"
        title={canGoBack ? "Back" : "No previous destination"}
        disabled={!canGoBack}
        onClick={() => moveSurfaceHistory(-1)}
      />
      <IconButton
        icon="ph:caret-right"
        className="shell-top-toggle focus-ring"
        aria-label="Go forward"
        title={canGoForward ? "Forward" : "No next destination"}
        disabled={!canGoForward}
        onClick={() => moveSurfaceHistory(1)}
      />
    </div>
  );
}
