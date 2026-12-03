"use client";

import { Icon } from "@/lib/icon";

import { useState } from "react";

/* ─────────────────────────────────────────────────────────
 * SEARCH — command search with live filtering.
 * The field, clear action, and results are directly usable.
 * ───────────────────────────────────────────────────────── */

const ITEMS = [
  "Forecast summer demand",
  "Find waffle cone suppliers",
  "Compare seasonal flavors",
  "Draft flavor launch plan",
  "Check cold-chain status",
  "Audit sugar costs",
  "Retire low sellers",
];

export function SearchList() {
  const [query, setQuery] = useState("");
  const results = query
    ? ITEMS.filter((i) => i.toLowerCase().includes(query.toLowerCase()))
    : ITEMS.slice(0, 5);
  const empty = query.length > 2 && results.length === 0;

  return (
    <div className="flex min-h-[248px] w-full max-w-72 flex-col items-stretch">
      <div className="w-full self-start overflow-hidden rounded-bui-card bg-bui-surface shadow-bui-raised">
        {/* input row */}
        <div className="flex h-10 items-center gap-2 border-b border-bui-line px-3 transition-colors duration-100 hover:bg-bui-hover">
          <Icon name="ph:magnifying-glass" width={14} height={14} className="shrink-0" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search flavors…"
            aria-label="Search flavors"
            className="min-w-0 flex-1 bg-transparent text-[length:var(--text-base)] text-bui-ink outline-none placeholder:text-bui-ink-3"
          />
          {query && (
            <button
              aria-label="Clear search"
              type="button"
              onClick={() => setQuery("")}
              className="flex size-5.5 items-center justify-center rounded-full text-bui-ink-3
                transition-colors duration-100 hover:bg-bui-line/70 hover:text-bui-ink [animation:bui-fade-in_150ms_ease-out_both]!"
            >
              <Icon name="ph:x" width={11} height={11} />
            </button>
          )}
        </div>

        {/* results / empty state */}
        {empty ? (
          <div className="flex flex-col items-center justify-center gap-1 px-4 py-8 [animation:bui-fade-in_250ms_ease-out_both]!">
            <span className="mb-1.5 flex size-8 items-center justify-center rounded-bui-control bg-bui-inset text-bui-ink-3 shadow-bui-hairline">
              <Icon name="ph:magnifying-glass" width={15} height={15} />
            </span>
            <span className="text-[length:var(--text-base)] font-medium text-bui-ink">No results found</span>
            <span className="text-[length:var(--text-sm)] text-bui-ink-3">Adjust your search to try again</span>
          </div>
        ) : (
          <div className="p-1">
            {results.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setQuery(item)}
                className="flex h-8 w-full items-center rounded-[6px] px-2 text-left text-[length:var(--text-base)]
                  text-bui-ink transition-colors duration-100 hover:bg-bui-hover [animation:bui-fade-in_200ms_ease-out_both]!"
              >
                {item}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
