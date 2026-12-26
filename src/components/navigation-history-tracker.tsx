"use client";

import { useLayoutEffect } from "react";
import { usePathname } from "next/navigation";
import { navigationHistory } from "@/lib/surface-history";

/**
 * Tells this window's history which page the document is on.
 *
 * It runs in layout effects on purpose: the page being left unregisters its
 * tabs in passive effects, which come later, so by then the history has moved
 * on and keeps them for the way back.
 */
export function NavigationHistoryTracker() {
  const pathname = usePathname();
  useLayoutEffect(() => {
    const popped = () => navigationHistory().popped();
    // A page kept alive by the browser wakes up with an old copy of the list.
    const shown = (event: PageTransitionEvent) => {
      if (event.persisted) navigationHistory().start();
    };
    navigationHistory().start();
    window.addEventListener("popstate", popped);
    window.addEventListener("pageshow", shown);
    return () => {
      window.removeEventListener("popstate", popped);
      window.removeEventListener("pageshow", shown);
    };
  }, []);
  useLayoutEffect(() => {
    navigationHistory().routeChanged(pathname);
  }, [pathname]);
  return null;
}
