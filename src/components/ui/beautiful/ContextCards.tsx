"use client";

import { Icon } from "@/lib/icon";

import { useEffect, useState } from "react";

/* ─────────────────────────────────────────────────────────
 * CONTEXT CARDS
 * Retrieved chunks enter once, then remain available.
 * ───────────────────────────────────────────────────────── */

const CHUNKS = [
  {
    title: "Vendor onboarding rule",
    chars: "290 characters",
    body: "Cold-chain certification must be verified before a new dairy can be added to the reorder workflow.",
    source: "Dairy Onboarding SOP.pdf",
    badge: "PDF",
    tone: "bg-bui-red text-bui-red-ink",
  },
  {
    title: "Seasonal demand row",
    chars: "1,250 characters",
    body: "Q4 velocity table: pistachio +18%, vanilla +6%, rocky road -11%; retire flavors below 40 scoops weekly.",
    source: "Sales Velocity Export.csv",
    badge: "CSV",
    tone: "bg-bui-green text-bui-green-ink",
  },
];

export function ContextCards() {
  const [chipsShown, setChipsShown] = useState(false);

  useEffect(() => {
    const chips = setTimeout(() => setChipsShown(true), 700);
    return () => clearTimeout(chips);
  }, []);

  return (
    <div className="flex w-full max-w-95 flex-col gap-2">
      <div
        className="flex items-center gap-2 px-0.5 [animation:bui-fade-in_400ms_ease-out_both]!"
      >
        <span className="text-[length:var(--text-base)] font-semibold text-bui-ink">All chunks</span>
        <span className="inline-flex h-5 items-center rounded-md bg-bui-inset px-1.5 text-[length:var(--text-sm)] font-medium text-bui-ink-2 shadow-bui-hairline tabular-nums">
          32
        </span>
      </div>

      {CHUNKS.map((chunk, i) => (
        <div
          key={chunk.title}
          className="overflow-hidden rounded-bui-card bg-bui-surface shadow-bui-card"
          style={{
            animation: `bui-fade-up 400ms cubic-bezier(0.23,1,0.32,1) ${i * 100}ms both`,
          }}
        >
          <div className="primitive-card-bar flex items-center gap-2.5 border-b border-bui-line">
            <span className="flex min-w-0 items-center gap-1.5 text-[length:var(--text-base)] font-medium text-bui-ink">
              <Icon name="ph:text-align-left" width={11} height={11} />
              <span className="truncate">{chunk.title}</span>
            </span>
            <span className="ml-auto shrink-0 text-[length:var(--text-sm)] text-bui-ink-3 tabular-nums">{chunk.chars}</span>
          </div>
          <p className="px-3 pt-2 pb-1 text-[length:var(--text-base)] leading-relaxed text-bui-ink-2">
            {chunk.body}
          </p>
          <div className="px-3 pb-3">
            <span
              className="inline-flex h-6 items-center gap-1.5 rounded-full bg-bui-inset px-2
                text-[length:var(--text-sm)] font-medium text-bui-ink-2 shadow-bui-btn
                transition-[opacity,transform,background-color] duration-300 hover:bg-bui-hover"
              style={{
                opacity: chipsShown ? 1 : 0,
                transform: chipsShown ? "scale(1)" : "scale(0.95)",
                transitionTimingFunction: "cubic-bezier(0.23, 1, 0.32, 1)",
                transitionDelay: `${i * 80}ms`,
              }}
            >
              <span className={`flex size-3.5 items-center justify-center rounded-[4px] ${chunk.tone} text-[length:var(--text-2xs)] font-bold`}>
                {chunk.badge}
              </span>
              {chunk.source}
              <Icon name="ph:arrow-up-right" width={9} height={9} />
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}
