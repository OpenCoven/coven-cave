"use client";

import "@/styles/page-tabs.css";

import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { Tabs as CovenTabs, TabsList, TabsTrigger } from "@opencoven/ui/components/ui/tabs";
import { Icon, type IconName } from "@/lib/icon";

/**
 * Shared Vercel-style tabs — one coherent tab visual language for the whole app.
 *
 * Horizontal (default): a row of chromeless text (optionally icon) labels sitting
 * on a hairline divider. The active tab gets a 2px underline bar flush with the
 * divider; inactive tabs are muted and brighten on hover with a faint underline
 * preview. NO pill backgrounds, NO per-tab borders.
 *
 * Vertical: a column of labels with a 2px accent left-border on the active tab
 * (Vercel's vertical-nav variant) — used where a left tab rail is wanted.
 *
 * The canonical inline pattern this generalises lives in chat-surface.tsx and
 * inspector-pane.tsx; both now delegate here. Accessibility (role=tablist/tab,
 * aria-selected) plus a roving tabindex (arrow-key navigation per WAI-ARIA APG)
 * are built in.
 */

export type TabItem<T extends string = string> = {
  /** Stable id; passed back to onChange and used for aria wiring. */
  id: T;
  /** Visible label. */
  label: ReactNode;
  /** Optional leading icon. */
  icon?: IconName;
  /** Optional trailing count badge. */
  count?: number;
  /** Optional accessible title (tooltip). */
  title?: string;
  /** Override the controlled panel id when multiple tabs update one shared panel. */
  controlsId?: string;
  /** Disable selection of this tab. */
  disabled?: boolean;
  /** Override the underline/indicator colour for this tab (e.g. a surface accent). */
  accent?: string;
};

type TabsProps<T extends string> = {
  items: ReadonlyArray<TabItem<T>>;
  value: T;
  onChange: (id: T) => void;
  /** "horizontal" (underline, default) or "vertical" (left-border indicator). */
  orientation?: "horizontal" | "vertical";
  /** Select immediately as keyboard focus moves between locally rendered panels. */
  activateOnFocus?: boolean;
  /** Stretch tabs to fill the track (equal-width). Horizontal and segment. */
  fill?: boolean;
  /** aria-label for the tablist. */
  ariaLabel?: string;
  /** Extra classes on the tablist container. */
  className?: string;
  /** Compact density (smaller padding/text), used by tight surfaces. */
  size?: "md" | "sm";
  /** Prefix for tab/panel ids so callers can wire aria-controls/labelledby. */
  idPrefix?: string;
  /**
   * Draw the hairline divider under the tablist. Default true. Set false when
   * the parent container already provides the divider the underline sits on
   * (e.g. a header row that spans tabs + actions).
   */
  bordered?: boolean;
  /** "underline" (default) or "segment" (rounded pill container, raised active bg). */
  variant?: "underline" | "segment";
  /**
   * Horizontal only. "slide" draws one marker that glides to the selected tab
   * instead of each tab drawing its own: an underline, or the raised pill of a
   * segment. Reduced motion moves it without the glide. Default "static".
   */
  indicator?: "static" | "slide";
};

export function Tabs<T extends string>({
  items,
  value,
  onChange,
  orientation = "horizontal",
  activateOnFocus = false,
  fill = false,
  ariaLabel,
  className,
  size = "md",
  idPrefix,
  bordered = true,
  variant = "underline",
  indicator = "static",
}: TabsProps<T>) {
  const vertical = orientation === "vertical";
  const sm = size === "sm";
  const segment = variant === "segment";
  const slide = indicator === "slide" && !vertical;
  const sliderRef = useRef<HTMLSpanElement>(null);
  const labelKey = items.map((item) => `${item.id}:${item.label}:${item.count ?? ""}`).join("|");

  // The sliding underline follows the selected tab's box. It is measured, so
  // it lives in a layout effect and a resize observer; until the first
  // measure the selected tab keeps its own underline.
  useLayoutEffect(() => {
    const slider = sliderRef.current;
    const list = slider?.parentElement;
    if (!slider || !list) return;
    const place = () => {
      const tab = list.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
      if (!tab) {
        delete list.dataset.sliderReady;
        return;
      }
      // The underline is inset by the tab's padding; the pill is the whole tab.
      const inset = segment ? 0 : 12;
      slider.style.setProperty("--cv-slider-x", `${tab.offsetLeft + inset}px`);
      slider.style.setProperty("--cv-slider-w", `${Math.max(0, tab.offsetWidth - inset * 2)}px`);
      if (!list.dataset.sliderReady) {
        // Show it in place first; the glide starts from the next change.
        list.dataset.sliderReady = "";
        requestAnimationFrame(() => slider.setAttribute("data-glide", ""));
      }
    };
    place();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(place);
    observer.observe(list);
    // A narrow list can resize its tabs without changing its own width.
    for (const tab of list.querySelectorAll('[role="tab"]')) observer.observe(tab);
    return () => observer.disconnect();
  }, [slide, segment, value, labelKey]);

  const listClass = [
    "flex justify-start",
    segment
      ? "items-center gap-1 rounded-lg border border-[var(--border-hairline)] p-1"
      : vertical
        ? "flex-col gap-1"
        : bordered
          ? "items-end gap-1 border-b border-[var(--border-hairline)]"
          : "items-end gap-1",
    slide ? `cv-tabs--slide relative${segment ? " cv-tabs--thumb" : ""}` : "",
    className ?? "",
  ].join(" ");

  return (
    <CovenTabs className="contents" value={value} orientation={orientation} onValueChange={next => {
      const item = items.find(item => item.id === next);
      if (item && !item.disabled) onChange(item.id);
    }}>
      <TabsList aria-label={ariaLabel} activateOnFocus={activateOnFocus} loopFocus={activateOnFocus} variant={segment ? "default" : "line"} density={sm ? "compact" : "default"} className={listClass}>
      {items.map((t) => {
        const isActive = t.id === value;
        const tabId = idPrefix ? `${idPrefix}-tab-${t.id}` : undefined;
        const panelId = t.controlsId ?? (idPrefix ? `${idPrefix}-panel-${t.id}` : undefined);

        const className = segment
          ? segmentTabClass(isActive, fill, sm)
          : vertical
            ? verticalTabClass(isActive, t.disabled, sm)
            : horizontalTabClass(isActive, fill, sm);

        return (
          <TabsTrigger
            key={t.id}
            value={t.id}
            id={tabId}
            aria-controls={panelId}
            aria-disabled={t.disabled ? true : undefined}
            disabled={t.disabled}
            title={t.title}
            className={className}
            style={
              isActive && t.accent
                ? ({ ["--cv-tab-accent" as string]: t.accent } as CSSProperties)
                : undefined
            }
          >
            {t.icon ? <Icon name={t.icon} width={sm ? 12 : 13} aria-hidden /> : null}
            <span className="cv-tab-label truncate">{t.label}</span>
            {typeof t.count === "number" ? (
              <span className="cv-tab-count text-[length:var(--text-2xs)] tabular-nums opacity-70">
                {t.count}
              </span>
            ) : null}
          </TabsTrigger>
        );
      })}
      {slide ? <span ref={sliderRef} className="cv-tab-slider" aria-hidden /> : null}
      </TabsList>
    </CovenTabs>
  );
}

function horizontalTabClass(isActive: boolean, fill: boolean, sm: boolean): string {
  return [
    "relative inline-flex items-center gap-1.5 outline-none",
    sm ? "px-2.5 py-1.5 text-[length:var(--text-xs)]" : "px-3 py-2.5 text-[length:var(--text-sm)]",
    "font-medium transition-colors",
    fill ? "flex-1 justify-center min-w-0" : "flex-none",
    // 2px underline bar that sits flush on the tablist divider; faint preview
    // on hover so the affordance reads before click.
    "after:absolute after:bottom-0 after:left-3 after:right-3 after:h-[2px] after:rounded-full after:transition-colors",
    isActive
      ? "text-[var(--text-primary)] after:bg-[var(--cv-tab-accent,var(--text-primary))]"
      : "text-[var(--text-muted)] hover:text-[var(--text-secondary)] after:bg-transparent hover:after:bg-[color-mix(in_oklch,var(--text-muted)_45%,transparent)]",
    "focus-visible:ring-2 focus-visible:ring-[var(--ring-focus)] focus-visible:ring-offset-0 rounded-t-sm",
  ].join(" ");
}

function verticalTabClass(isActive: boolean, disabled: boolean | undefined, sm: boolean): string {
  return [
    "relative inline-flex items-center gap-2 text-left outline-none",
    sm ? "px-2 py-1.5 text-[length:var(--text-xs)]" : "px-3 py-2 text-[length:var(--text-sm)]",
    "font-medium transition-colors border-l-2",
    isActive
      ? "text-[var(--text-primary)] border-[var(--cv-tab-accent,var(--accent-presence))]"
      : "text-[var(--text-muted)] border-transparent hover:text-[var(--text-secondary)] hover:border-[color-mix(in_oklch,var(--text-muted)_35%,transparent)]",
    disabled ? "opacity-40 cursor-not-allowed" : "",
    "focus-visible:ring-2 focus-visible:ring-[var(--ring-focus)] focus-visible:ring-offset-0 rounded-r-sm",
  ].join(" ");
}

function segmentTabClass(isActive: boolean, fill: boolean, sm: boolean): string {
  return [
    "relative inline-flex items-center gap-1.5 outline-none rounded-md",
    sm ? "px-2.5 py-1 text-[length:var(--text-xs)]" : "px-3 py-1.5 text-[length:var(--text-sm)]",
    fill ? "flex-1 justify-center min-w-0" : "flex-none",
    // Every tab carries a transparent border so selecting one (which colours
    // the border) never shifts layout.
    "font-medium transition-colors border border-transparent",
    isActive
      ? "bg-[var(--cv-tab-accent,var(--bg-raised))] text-[var(--text-primary)] border-[var(--border-strong)]"
      : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]",
    "focus-visible:ring-2 focus-visible:ring-[var(--ring-focus)] focus-visible:ring-offset-0",
  ].join(" ");
}


/** Workspace page navigation shares Chat's compact underline and type scale. */
export function PageTabs<T extends string>({ className = "", ...props }: Omit<TabsProps<T>, "orientation" | "size" | "variant" | "bordered">) {
  return <Tabs {...props} size="sm" bordered={false} className={`cave-page-tabs ${className}`} />;
}
