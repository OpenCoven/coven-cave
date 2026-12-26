"use client";

// Display-only perf HUD gate. Hidden by default; enable with `?perf=1` in the
// URL or `localStorage.setItem("cave:perf-overlay", "1")`. The panel itself is
// dynamically loaded only when enabled so normal sessions pay zero HUD JS.

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { perfOverlayEnabled } from "@/components/perf/web-vitals-reporter";

const PerfOverlayPanel = dynamic(
  () => import("@/components/perf/perf-overlay-panel").then((mod) => mod.PerfOverlayPanel),
  { ssr: false, loading: () => null },
);

export function PerfOverlay() {
  const [enabled, setEnabled] = useState(false);

  // Gate read happens post-mount so SSR markup stays empty (no hydration drift).
  useEffect(() => {
    // One switch with the vitals reporter (#5795), which now runs only with it.
    setEnabled(perfOverlayEnabled());
  }, []);

  if (!enabled) return null;
  return <PerfOverlayPanel />;
}
