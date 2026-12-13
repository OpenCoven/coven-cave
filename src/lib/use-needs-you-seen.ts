"use client";

import { useEffect, useState } from "react";
import { NEEDS_YOU_SEEN_EVENT, readNeedsYouSeen } from "@/lib/needs-you-seen";

/** The dismissed asks, kept in step across every control that counts them. */
export function useNeedsYouSeen(): ReadonlySet<string> {
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => readNeedsYouSeen());
  useEffect(() => {
    const onSeen = (event: Event) =>
      setSeen(new Set((event as CustomEvent<string[]>).detail));
    window.addEventListener(NEEDS_YOU_SEEN_EVENT, onSeen);
    return () => window.removeEventListener(NEEDS_YOU_SEEN_EVENT, onSeen);
  }, []);
  return seen;
}
