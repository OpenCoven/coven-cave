"use client";

import { Icon } from "@/lib/icon";

import { useLayoutEffect, useRef, useState } from "react";

/* ─────────────────────────────────────────────────────────
 * SIDEBAR NAV
 * Workspace navigation with direct selection and search.
 * ───────────────────────────────────────────────────────── */

const ITEMS = [
  { key: "activity", icon: "ph:pulse" as const, label: "Home", section: "Workspace" },
  { key: "tasks", icon: "ph:check-square" as const, label: "Agent tasks", section: "Workspace", count: true },
  { key: "dashboard", icon: "ph:squares-four" as const, label: "Inbox", section: "Workspace" },
  { key: "spaces", icon: "ph:stack" as const, label: "Suppliers", section: "Objects", plus: true },
  { key: "analytics", icon: "ph:chart-bar" as const, label: "Inventory", section: "Objects" },
];


export function SidebarNav() {
  const [active, setActive] = useState("tasks");
  const [hovered, setHovered] = useState<string | null>(null);
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);
  const [query, setQuery] = useState("");
  const [badge, setBadge] = useState(4);
  const sections = ["Workspace", "Objects"];
  const navRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useLayoutEffect(() => {
    const container = navRef.current;
    const target = itemRefs.current[hovered ?? active];
    if (!container || !target) return;

    const containerRect = container.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    setBox({
      top: targetRect.top - containerRect.top,
      height: targetRect.height,
    });
  }, [hovered, active]);

  return (
    <div className="w-60 rounded-bui-card bg-bui-surface p-2 shadow-bui-raised">
      {/* workspace row */}
      <button
        type="button"
        className="mb-2 flex w-full items-center gap-2.5 rounded-bui-control p-1.5 text-left
          transition-[background-color,transform] duration-100 hover:bg-bui-hover active:scale-[0.96]"
      >
        <span className="flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-control)] bg-bui-ink text-[length:var(--text-base)] font-semibold text-bui-surface">
          C
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[length:var(--text-base)] font-medium leading-tight text-bui-ink">Creamery Ops</span>
          <span className="block truncate text-[length:var(--text-xs)] leading-tight text-bui-ink-3">Production Workspace</span>
        </span>
        <Icon name="ph:caret-up-down" width={12} height={12} />
      </button>

      {/* quick search */}
      <label className="mb-1 flex h-8 items-center gap-2 rounded-bui-control bg-bui-inset px-2.5 shadow-bui-hairline">
        <Icon name="ph:magnifying-glass" width={12} height={12} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Quick search"
          className="min-w-0 flex-1 bg-transparent text-[length:var(--text-base)] text-bui-ink outline-none placeholder:text-bui-ink-3"
        />
        <kbd className="flex size-4.5 items-center justify-center rounded-[5px] bg-bui-surface text-[length:var(--text-2xs)] text-bui-ink-3 shadow-bui-hairline">
          /
        </kbd>
      </label>

      {/* accent action */}
      <button
        type="button"
        onClick={() => {
          setBadge((current) => current + 1);
          setActive("tasks");
        }}
        className="mb-2 flex w-full items-center gap-2 rounded-bui-control px-2 py-1.5 text-[length:var(--text-base)]
          font-medium text-bui-accent-ink transition-[background-color,transform] duration-100 hover:bg-bui-accent-tint active:scale-[0.96]"
      >
        <span className="min-w-0 flex-1 truncate text-left">New task</span>
        <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-bui-accent text-bui-accent-on">
          <Icon name="ph:plus" width={9} height={9} />
        </span>
      </button>

      {/* items */}
      <div
        ref={navRef}
        onMouseLeave={() => setHovered(null)}
        className="relative flex flex-col gap-2"
      >
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 rounded-[7px] bg-bui-hover"
          style={{
            top: box?.top ?? 0,
            height: box?.height ?? 0,
            opacity: box ? 1 : 0,
            transition:
              "top 220ms cubic-bezier(0.23,1,0.32,1), height 220ms cubic-bezier(0.23,1,0.32,1), opacity 150ms ease",
          }}
        />
        {sections.map((section) => (
          <div key={section}>
            <div className="px-2 pb-1 pt-1 text-[length:var(--text-xs)] font-medium uppercase tracking-[0.08em] text-bui-ink-3">
              {section}
            </div>
            <div className="flex flex-col gap-px">
              {ITEMS.filter((item) => item.section === section).map((item) => {
                const isActive = item.key === active;
                return (
                  <button
                    key={item.key}
                    ref={(el) => {
                      itemRefs.current[item.key] = el;
                    }}
                    type="button"
                    onMouseEnter={() => setHovered(item.key)}
                    onFocus={() => setHovered(item.key)}
                    onBlur={() => setHovered(null)}
                    onClick={() => setActive(item.key)}
                    aria-current={isActive ? "page" : undefined}
                    className="group relative z-10 flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left
                      transition-[color,transform] duration-150 active:scale-[0.96]"
                  >
                    <span className={isActive ? "text-bui-ink" : "text-bui-ink-3"}>
                      <Icon name={item.icon} width={13} height={13} />
                    </span>
                    <span
                      className={`min-w-0 flex-1 truncate text-[length:var(--text-base)] transition-colors duration-150
                        ${isActive ? "font-medium text-bui-ink" : "text-bui-ink-2"}`}
                    >
                      {item.label}
                    </span>
                    {item.count && (
                      <span
                        key={badge}
                        className={[(`flex h-4.5 min-w-4.5 items-center justify-center rounded-full px-1 text-[length:var(--text-xs)] font-semibold tabular-nums ${
                          isActive ? "bg-bui-surface text-bui-ink-2 shadow-bui-hairline" : "bg-bui-accent-tint text-bui-accent-ink"
                        }`), "[animation:bui-pop-in_250ms_cubic-bezier(0.23,1,0.32,1)_both]!"].filter(Boolean).join(" ")}
                      >
                        {badge}
                      </span>
                    )}
                    {item.plus && (
                      <span
                        className="flex size-4.5 items-center justify-center rounded-[5px] text-bui-ink-3 opacity-0
                          transition-[background-color,color,opacity] duration-100 group-hover:opacity-100 hover:bg-bui-line/70 hover:text-bui-ink-2"
                        style={isActive ? { opacity: 1 } : undefined}
                      >
                        <Icon name="ph:plus" width={10} height={10} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
