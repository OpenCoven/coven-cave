"use client";

import { useServerInsertedHTML } from "next/navigation";
import { useRef, type ReactNode } from "react";

/** Emit the parser-time scripts once, even when Next streams several HTML chunks. */
export function DocumentBootScripts({ children }: { children: ReactNode }) {
  const flushed = useRef(false);
  useServerInsertedHTML(() => {
    if (flushed.current) return null;
    flushed.current = true;
    return children;
  });
  return null;
}
