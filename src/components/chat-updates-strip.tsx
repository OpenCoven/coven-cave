"use client";

import { useEffect, useRef, useState } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { isSafeHttpUrl } from "@/lib/url-safety";
import type { FeedItem } from "@/lib/rss";

export function ChatUpdatesStrip() {
  const [items, setItems] = useState<FeedItem[]>([]);
  const [paused, setPaused] = useState(false);
  const track = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      try {
        const response = await fetch("/api/rss", { signal: controller.signal });
        if (!response.ok) return;
        const feed = await response.json();
        if (feed.ok && Array.isArray(feed.items) && !controller.signal.aborted) {
          setItems(feed.items.filter((item: FeedItem) => item?.title && isSafeHttpUrl(item.link)).slice(0, 20));
        }
      } catch { /* Keep the last available headlines when the feed is offline. */ }
    }
    void refresh();
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 600_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, []);

  useEffect(() => {
    const node = track.current;
    if (!node || paused || items.length < 2) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const timer = window.setInterval(() => {
      if (document.hidden || reducedMotion.matches || node.matches(":hover, :focus-within") || node.scrollWidth <= node.clientWidth) return;
      const next = Array.from(node.children).find(child => child.getBoundingClientRect().left > node.getBoundingClientRect().left + 2);
      const atEnd = node.scrollLeft + node.clientWidth >= node.scrollWidth - 2;
      node.scrollTo({ left: next && !atEnd ? node.scrollLeft + next.getBoundingClientRect().left - node.getBoundingClientRect().left : 0, behavior: "smooth" });
    }, 8000);
    return () => window.clearInterval(timer);
  }, [items, paused]);

  if (!items.length) return null;
  return <aside className="chat-updates" aria-label="RSS updates">
    <strong>Updates</strong>
    <div className="chat-updates__track" ref={track}>
      {items.map(item => <a className="focus-ring" key={item.id} href={item.link} target="_blank" rel="noopener noreferrer">
        <span>{item.source}</span>{item.title}
      </a>)}
    </div>
    {items.length > 1 && <IconButton className="chat-updates__pause" icon={paused ? "ph:play" : "ph:pause"} aria-label={paused ? "Resume headline scrolling" : "Pause headline scrolling"} onClick={() => setPaused(value => !value)} />}
  </aside>;
}
