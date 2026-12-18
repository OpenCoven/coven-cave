"use client";

import { IconButton } from "@/components/ui/icon-button";
import { moveSurfaceHistory } from "@/lib/surface-history";

export type WorkspaceHistoryNavigation = {
  canGoBack: boolean;
  canGoForward: boolean;
  goBack: () => void;
  goForward: () => void;
};

// Standalone pages traverse their own sections before leaving the page.
function goBack() {
  if (!moveSurfaceHistory(-1)) window.history.back();
}

function goForward() {
  if (!moveSurfaceHistory(1)) window.history.forward();
}

export function DesktopHistoryNav({ navigation }: { navigation?: WorkspaceHistoryNavigation }) {
  const backDisabled = navigation?.canGoBack === false;
  const forwardDisabled = navigation?.canGoForward === false;

  return (
    <div className="shell-top-history" role="group" aria-label="History">
      <IconButton
        icon="ph:caret-left"
        className="shell-top-toggle focus-ring"
        aria-label="Go back"
        title={backDisabled ? "No previous destination" : "Back"}
        disabled={backDisabled}
        onClick={navigation?.goBack ?? goBack}
      />
      <IconButton
        icon="ph:caret-right"
        className="shell-top-toggle focus-ring"
        aria-label="Go forward"
        title={forwardDisabled ? "No next destination" : "Forward"}
        disabled={forwardDisabled}
        onClick={navigation?.goForward ?? goForward}
      />
    </div>
  );
}
