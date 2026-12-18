"use client";

import { lazy, Suspense, useSyncExternalStore } from "react";
import { readAppPreferences, subscribeAppPreferences } from "@/lib/app-preferences";

const ThemedSplashCursor = lazy(() => import("./ui/themed-splash-cursor"));

function subscribeMotion(change: () => void) {
  const query = window.matchMedia("(prefers-reduced-motion: reduce)");
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
}

export function SplashCursorController() {
  const enabled = useSyncExternalStore(subscribeAppPreferences, () => readAppPreferences().appearance.splashCursor, () => false);
  const motionAllowed = useSyncExternalStore(subscribeMotion, () => !window.matchMedia("(prefers-reduced-motion: reduce)").matches, () => false);
  return enabled && motionAllowed ? <Suspense fallback={null}><ThemedSplashCursor /></Suspense> : null;
}
