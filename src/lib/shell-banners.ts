"use client";

import { createElement, createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

export type BannerSeverity = "error" | "warning" | "info";

export type ShellBanner = {
  id: string;
  severity: BannerSeverity;
  title: string;
  /** Diagnostic text (e.g. an OS error string) shown behind a "Details"
   *  disclosure, so the headline stays plain. */
  detail?: string;
  /** Optional release text, preserved as plain text inside the disclosure. */
  releaseNotes?: string;
  /** `quiet` keeps a secondary action, such as Cancel, from reading as the
   *  thing to do next in the app update bar. */
  cta?: { label: string; onClick: () => void; quiet?: boolean };
  /** Called when the user dismisses the banner (before it's removed). Lets a
   *  pusher persist the dismissal (e.g. "don't show this version again"). */
  onDismiss?: () => void;
};

type Ctx = {
  banners: ShellBanner[];
  pushBanner: (b: ShellBanner) => void;
  dismissBanner: (id: string) => void;
};

const ShellBannersContext = createContext<Ctx | null>(null);

const SEVERITY_RANK: Record<BannerSeverity, number> = { error: 0, warning: 1, info: 2 };

export function ShellBannersProvider({ children }: { children: ReactNode }) {
  const [banners, setBanners] = useState<ShellBanner[]>([]);

  const pushBanner = useCallback((b: ShellBanner) => {
    setBanners((prev) => {
      const index = prev.findIndex((current) => current.id === b.id);
      if (index < 0) return [...prev, b];
      const updated = prev.slice();
      updated[index] = b;
      return updated;
    });
  }, []);

  const dismissBanner = useCallback((id: string) => {
    setBanners((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const sortedBanners = useMemo(
    () => [...banners].sort(
      (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity],
    ),
    [banners],
  );

  const value = useMemo<Ctx>(
    () => ({ banners: sortedBanners, pushBanner, dismissBanner }),
    [sortedBanners, pushBanner, dismissBanner],
  );

  return createElement(ShellBannersContext.Provider, { value }, children);
}

export function useShellBanners(): Ctx {
  const ctx = useContext(ShellBannersContext);
  if (!ctx) throw new Error("useShellBanners must be used inside ShellBannersProvider");
  return ctx;
}

/** Shell banners that already report the daemon itself as unreachable or
 *  offline. A surface whose own load failed for that reason should not stack
 *  a second warning under them (#5530). */
export const DAEMON_SHELL_BANNER_IDS: readonly string[] = ["daemon-status-unavailable", "daemon-offline"];

/** Every step of an app update, from "available" to a failed install. The shell
 *  shows these in the bar across the top of the window, not with the other
 *  notices (#7245). What went wrong comes before the offer to update. */
export const APP_UPDATE_BANNER_IDS: readonly string[] = [
  "update-browser-handoff-banner",
  "update-install-outcome",
  "update-available",
];

/** The one update notice to show. The next appears once this is dismissed. */
export function currentAppUpdateBanner<Banner extends Pick<ShellBanner, "id">>(banners: readonly Banner[]): Banner | undefined {
  for (const id of APP_UPDATE_BANNER_IDS) {
    const banner = banners.find((candidate) => candidate.id === id);
    if (banner) return banner;
  }
  return undefined;
}

export function hasDaemonShellBanner(banners: readonly Pick<ShellBanner, "id">[]): boolean {
  return banners.some((banner) => DAEMON_SHELL_BANNER_IDS.includes(banner.id));
}

/** Whether a daemon banner is showing. Unlike useShellBanners() this is safe
 *  outside ShellBannersProvider (isolated renders and tests), where it is false. */
export function useDaemonShellBannerVisible(): boolean {
  const ctx = useContext(ShellBannersContext);
  return ctx ? hasDaemonShellBanner(ctx.banners) : false;
}
