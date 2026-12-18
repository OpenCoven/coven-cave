"use client";

import { useEffect } from "react";
import revisions from "@/app/linked-style-revisions.json";

export function LinkedStyleRefresh() {
  const assets: Record<string, string> = revisions;
  useEffect(() => {
    if (process.env.NODE_ENV !== "development") return;
    function refresh() {
      for (const link of document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')) {
        const url = new URL(link.href);
        if (url.origin !== location.origin) continue;
        const version = assets[url.pathname];
        if (!version || url.searchParams.get("coven-ui") === version) continue;
        url.searchParams.set("coven-ui", version);
        link.href = url.pathname + url.search + url.hash;
      }
    }
    // Next can replace a link after the manifest arrives. Apply the same
    // revision to its replacement while keeping the original cascade order.
    refresh();
    const observer = new MutationObserver(refresh);
    observer.observe(document.head, { childList: true });
    return () => observer.disconnect();
  }, [assets]);
  return null;
}
