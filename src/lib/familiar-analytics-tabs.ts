/**
 * The familiar analytics page's address: which tab a link opens, and how the
 * address follows the tab. Pure, so both directions are tested together.
 */

export type AnalyticsTab = "overview" | "signals" | "runtime";
/** The tabs of the evidence card on Overview. */
export type EvidenceTab = "reports" | "sessions" | "requests";

export const ANALYTICS_TAB_PARAM = "tab";

export type AnalyticsLanding = {
  tab: AnalyticsTab;
  evidence: EvidenceTab | null;
  /** The panel to bring into view, when the link named one. */
  anchor: string | null;
};

const isTab = (value: string | null): value is AnalyticsTab =>
  value === "overview" || value === "signals" || value === "runtime";

/** Where a link lands. An unknown tab is the overview; a panel's anchor wins, because the panel is on it. */
export function analyticsLanding(search: string, hash: string): AnalyticsLanding {
  const anchor = hash.replace(/^#/, "");
  if (anchor === "fa-sessions") return { tab: "overview", evidence: "sessions", anchor };
  if (anchor === "fa-confidence") return { tab: "overview", evidence: null, anchor };
  const requested = new URLSearchParams(search).get(ANALYTICS_TAB_PARAM);
  return { tab: isTab(requested) ? requested : "overview", evidence: null, anchor: null };
}

/** The address for a tab. Overview is the bare page; other parameters are kept, and a panel's anchor only on Overview. */
export function analyticsTabUrl(pathname: string, search: string, hash: string, tab: AnalyticsTab): string {
  const params = new URLSearchParams(search);
  if (tab === "overview") params.delete(ANALYTICS_TAB_PARAM);
  else params.set(ANALYTICS_TAB_PARAM, tab);
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ""}${tab === "overview" ? hash : ""}`;
}
