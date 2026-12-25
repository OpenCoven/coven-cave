"use client";

// Marketplace hub — owned inventory and local
// authoring in one surface. Crafts remains an explicitly flag-gated section.
// Legacy roles/capabilities deep links land on Yours; Skills opens its Skills filter.

// The surface sheet rides with this mode-gated component instead of the root
// globals.css so the home first-load stays inside the CSS bundle budget
// (#3264 pattern; cave-ii7xi). MarketplaceView is only reached through
// lazy-surfaces.tsx's next/dynamic wrapper, so the CSS lands in that chunk.
import "@/styles/globals/surface-marketplace.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon, type IconName } from "@/lib/icon";
import { SearchInput } from "@/components/ui/search-input";
import { SurfaceToolbar } from "@/components/ui/surface-toolbar";
import { disclosureCount, Disclosure, DisclosureSection } from "@/components/ui/disclosure";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { SkeletonRows } from "@/components/ui/skeleton";
import { SegmentedControl } from "@opencoven/ui/components/ui/segmented-control";
import { PageTabs, type TabItem } from "@/components/ui/tabs";
import { StandardSelect } from "@/components/ui/select";
import { useAnnouncer } from "@/components/ui/live-region";
import { MarketplaceCard } from "@/components/marketplace/marketplace-card";
import { MarketplaceDetail } from "@/components/marketplace/marketplace-detail";
import type { CraftActionError } from "@/components/marketplace/craft-detail";
import { CraftCreateDrawer, type CraftDrawerSeed } from "@/components/marketplace/craft-create-drawer";
import {
  clearCraftArrivalWatch,
  findArrivedDraftId,
  readCraftArrivalWatch,
  type CraftArrivalWatch,
} from "@/lib/craft-arrival";
import { usePausablePoll } from "@/lib/use-pausable-poll";
import { MarketplaceConfigure } from "@/components/marketplace/marketplace-configure";
import { SkillBuilder } from "@/components/marketplace/skill-builder";
import { type SkillBrowserEntry } from "@/lib/skill-directory";
import { SkillExploreCard } from "@/components/marketplace/skill-explore-card";
import { SkillExploreDrawer } from "@/components/marketplace/skill-explore-drawer";
import {
  categoriesFrom,
  filterPlugins,
  sortPlugins,
  pluginBadgeState,
  visibleMarketplacePlugins,
  type KindFilter,
  type SortKey,
  type MarketplacePlugin,
} from "@/lib/marketplace-catalog";
import {
  MARKETPLACE_SEARCH_LABEL as SEARCH_LABEL,
  MARKETPLACE_SECTION_HINT as SECTION_HINT,
  MARKETPLACE_SECTIONS as SECTIONS,
  MARKETPLACE_SORT_OPTIONS as SORT_OPTIONS,
  MARKETPLACE_TYPE_RAIL as TYPE_RAIL,
  MARKETPLACE_STATUS_FILTERS as STATUS_FILTERS,
  type MarketplaceStatusFilter,
  type MarketplaceSection,
} from "@/components/marketplace/marketplace-view-model";
import { useSurfacePreference } from "@/lib/surface-preferences";
import { surfacePreferenceSpecs } from "@/lib/surface-preference-specs";
import { useSurfaceHistory, useTrackedSurfaceValue } from "@/lib/use-surface-history";
import { invalidateSurfaceResources, readSurfaceResource } from "@/lib/surface-warmup-registry";
import { caveCrafts } from "@/lib/feature-flags";

export type { MarketplaceSection } from "@/components/marketplace/marketplace-view-model";

// Roles and Capabilities are hidden from the hub (kept in the
// MarketplaceSection type so `mode === "roles"` / `mode === "capabilities"`
// deep links keep type-checking — they land on Browse). The RolesSection
// component, its CSS, and the addons.roles config flag were removed as dead
// code (cave-vp4h); the Capabilities surface, its normalize helper, and their
// CSS followed (cave-4n7j — git history keeps them). /api/roles and
// /api/capabilities stay intact: they serve live role definitions and the
// familiar-studio Brain tab / inspector capability chips.

type Props = {
  /** Which section to land on — deep links from the roles/capabilities modes. */
  initialSection?: MarketplaceSection;
  /** The familiar the user is working as. Threaded to the Skill Builder's
   *  Enhance, which runs an LLM call through it — that is the user's choice to
   *  make, not the roster's sort order. */
  activeFamiliarId?: string | null;
  /** Opens a chat with the familiar that owns a role. Unused while the Roles
   *  section is hidden; kept so re-enabling Roles is a UI-only change. */
  onOpenChat?: (familiarId: string) => void;
};

export function MarketplaceViewSurface({
  initialSection = "browse",
  activeFamiliarId = null,
}: Props = {}) {
  const craftsEnabled = caveCrafts();
  // Roles and Capabilities are hidden: their deep links land on Browse.
  const [storedSection, setStoredSection] = useSurfacePreference(surfacePreferenceSpecs.marketplace.section);
  // Alias links are a one-visit destination, not a replacement for a normal
  // return preference.
  const initialDestination = initialSection === "roles" || initialSection === "capabilities"
    ? "browse"
    : initialSection === "crafts" ? craftsEnabled ? "crafts" : "browse" : initialSection;
  const [deepLinkSection, setDeepLinkSection] = useState<MarketplaceSection | null>(
    initialSection === "roles" || initialSection === "capabilities"
      ? "browse"
      : initialDestination === "browse" ? null : initialDestination,
  );
  const requestedSection = deepLinkSection ?? storedSection;
  const section = requestedSection === "skills" || (!craftsEnabled && requestedSection === "crafts")
    ? "browse"
    : requestedSection;
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement | null>(null);

  // Owned Marketplace inventory.
  const [plugins, setPlugins] = useState<MarketplacePlugin[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useSurfacePreference(surfacePreferenceSpecs.marketplace.category);
  const [kind, setKind] = useSurfacePreference(surfacePreferenceSpecs.marketplace.kind);
  useEffect(() => {
    if (!craftsEnabled && kind === "craft") setKind("all");
  }, [craftsEnabled, kind, setKind]);
  // Yours' setup filter and card/list layout remain durable.
  const [status, setStatus] = useSurfacePreference(surfacePreferenceSpecs.marketplace.status);
  const [viewMode, setViewMode] = useSurfacePreference(surfacePreferenceSpecs.marketplace.view);
  const [sort, setSort] = useSurfacePreference(surfacePreferenceSpecs.marketplace.sort);
  useEffect(() => {
    if (status === "installed") setStatus("all");
  }, [status, setStatus]);
  // Opening a catalog entry is a drill-down, so Back returns to the list.
  const {
    value: selected,
    select: selectEntry,
    show: setSelected,
  } = useSurfaceHistory<string | null>({
    id: "marketplace:item",
    initial: null,
    exists: (id) => id === null || plugins.length === 0 || plugins.some((plugin) => plugin.id === id),
  });
  const [creatingCraft, setCreatingCraft] = useState(false);
  // Editing an existing draft reopens the create drawer pre-seeded (F5).
  const [craftSeed, setCraftSeed] = useState<CraftDrawerSeed | null>(null);
  // Tab-level arrival watch (F2): a dispatched describe-build outlives the
  // drawer, so the hub resumes the wait, shows an in-flight row on Crafts,
  // and opens the draft when it lands.
  const [craftWatch, setCraftWatch] = useState<CraftArrivalWatch | null>(null);
  useEffect(() => {
    setCraftWatch(readCraftArrivalWatch());
  }, [creatingCraft, section]);
  const [craftErrors, setCraftErrors] = useState<Record<string, CraftActionError | undefined>>({});
  // Ids with an install/uninstall in flight. A Set (not a scalar) so two
  // concurrent installs each keep their own busy state — with a scalar, the
  // second click overwrote the first and whichever settled first cleared the
  // other's spinner. The ref mirror lets load() read the in-flight set without
  // re-creating the loader.
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());
  const busyIdsRef = useRef<ReadonlySet<string>>(busyIds);
  const [configuringId, setConfiguringId] = useState<string | null>(null);
  const markBusy = useCallback((id: string, busy: boolean) => {
    const next = new Set(busyIdsRef.current);
    if (busy) next.add(id);
    else next.delete(id);
    busyIdsRef.current = next;
    setBusyIds(next);
  }, []);

  // Locally scanned skills join the owned inventory and its detail drawer.
  const [skills, setSkills] = useState<SkillBrowserEntry[]>([]);
  const [skillsLoaded, setSkillsLoaded] = useState(false);
  const [skillsError, setSkillsError] = useState<string | null>(null);
  // The skill opened in the Yours detail drawer.
  const [exploreSkill, setExploreSkill] = useState<SkillBrowserEntry | null>(null);
  // Each loader keeps its in-flight controller so a newer load (or unmount)
  // aborts the previous one — a slow response can't land after a fresher one
  // and clobber the list (the useProjects hygiene pattern). A superseded load
  // bails before touching state; only the winning load flips its loaded flag.
  const loadCtl = useRef<AbortController | null>(null);
  const skillsCtl = useRef<AbortController | null>(null);
  // Install / remove / role-toggle / configure surface their outcome as
  // visual-only <p> banners (not toasts), so mirror success + errors to the
  // shared live region — otherwise these core actions are silent to AT.
  const { announce } = useAnnouncer();

  const load = useCallback(async (force = false) => {
    loadCtl.current?.abort();
    const ctl = new AbortController();
    loadCtl.current = ctl;
    setLoaded(false);
    try {
      const { data: json } = await readSurfaceResource<{ ok?: boolean; plugins?: MarketplacePlugin[]; error?: string }>("marketplace:catalog", force);
      if (ctl.signal.aborted) return;
      if (!json.ok) throw new Error(json.error ?? "marketplace unavailable");
      // A reload can land while an install/uninstall is still writing (e.g.
      // the configure dialog fires onChanged → load()). For those ids, keep
      // the optimistic `installed` — the response was snapshotted before the
      // write finished and would silently revert the button.
      setPlugins((prev) => {
        const next = json.plugins ?? [];
        if (busyIdsRef.current.size === 0) return next;
        const prevById = new Map(prev.map((p) => [p.id, p]));
        return next.map((p) => {
          const pending = busyIdsRef.current.has(p.id) ? prevById.get(p.id) : undefined;
          return pending ? { ...p, installed: pending.installed } : p;
        });
      });
      setCatalogError(null);
    } catch (err) {
      if (ctl.signal.aborted) return;
      setPlugins([]);
      setCatalogError(err instanceof Error ? err.message : "marketplace unavailable");
    } finally {
      if (!ctl.signal.aborted) setLoaded(true);
    }
  }, []);

  // Resume the arrival wait at the hub level (F2): while a describe-build is
  // in flight, poll the drafts store even with the drawer closed; when the
  // familiar's draft lands, clear the watch, announce, and open it.
  const checkCraftArrival = useCallback(async () => {
    const watch = readCraftArrivalWatch();
    if (!watch) {
      setCraftWatch(null);
      return;
    }
    try {
      const res = await fetch("/api/marketplace/crafts/drafts", { cache: "no-store" });
      const json = (await res.json()) as { ok?: boolean; drafts?: Array<{ id?: string }> };
      if (!json.ok || !Array.isArray(json.drafts)) return;
      const arrived = findArrivedDraftId(watch, json.drafts.map((draft) => draft.id));
      if (arrived) {
        clearCraftArrivalWatch();
        setCraftWatch(null);
        announce("Your familiar's Craft draft arrived", "polite");
        invalidateSurfaceResources("marketplace:catalog");
        void load(true).then(() => setSelected(arrived));
      }
    } catch {
      // Local API — the next tick retries.
    }
  }, [announce, load]);
  usePausablePoll(() => void checkCraftArrival(), 5000, {
    enabled: craftWatch !== null && !creatingCraft,
  });

  const loadSkills = useCallback(async (force = false) => {
    skillsCtl.current?.abort();
    const ctl = new AbortController();
    skillsCtl.current = ctl;
    setSkillsLoaded(false);
    try {
      const { data: json } = await readSurfaceResource<{
        ok?: boolean;
        entries?: SkillBrowserEntry[];
        error?: string;
      }>("marketplace:skills", force);
      if (ctl.signal.aborted) return;
      if (!json.ok) throw new Error(json.error ?? "skills unavailable");
      setSkills(json.entries ?? []);
      setSkillsError(null);
    } catch (err) {
      if (ctl.signal.aborted) return;
      setSkills([]);
      setSkillsError(err instanceof Error ? err.message : "skills unavailable");
    } finally {
      if (!ctl.signal.aborted) setSkillsLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
    void loadSkills();
    return () => {
      loadCtl.current?.abort();
      skillsCtl.current?.abort();
    };
  }, [load, loadSkills]);

  // "/" focuses the hub search from anywhere on the surface (unless typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/") return;
      const target = e.target as HTMLElement | null;
      if (target?.isContentEditable) return;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Switch sections and clear the per-section search.
  const selectSection = useCallback((next: MarketplaceSection) => {
    setDeepLinkSection(null);
    setStoredSection(next === "roles" || next === "capabilities" ? "browse" : next);
    setQuery("");
  }, [setStoredSection]);

  // Sections are destinations — the `roles` and `capabilities` aliases land
  // straight on one, so Back has to have somewhere to return to.
  const selectSectionTracked = useTrackedSurfaceValue<MarketplaceSection>({
    id: "marketplace:section",
    value: section,
    onRestore: selectSection,
  });

  const viewOwnedSkills = useCallback(() => {
    setDeepLinkSection(null);
    setStoredSection("browse");
    setKind("skill");
    setStatus("all");
    setCategory("All");
    setQuery("");
  }, [setCategory, setKind, setStatus, setStoredSection]);

  // Retired Skills preview links reach the actual owned inventory. Migrate a
  // saved preview destination, but preserve another saved section for alias visits.
  useEffect(() => {
    if (requestedSection !== "skills") return;
    setDeepLinkSection("browse");
    if (storedSection === "skills") setStoredSection("browse");
    setKind("skill");
    setStatus("all");
    setCategory("All");
    setQuery("");
  }, [requestedSection, storedSection, setStoredSection, setKind, setStatus, setCategory]);

  const visiblePlugins = useMemo(
    () => visibleMarketplacePlugins(plugins, craftsEnabled),
    [plugins, craftsEnabled],
  );
  const categories = useMemo(() => categoriesFrom(visiblePlugins), [visiblePlugins]);
  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of visiblePlugins) counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
    return counts;
  }, [visiblePlugins]);

  // The slim header's tab items — label plus a live count per section. Counts
  // appear once their loader settles so the header never flashes a stale 0;
  // the old hero subtitle survives as the tab tooltip.
  const sectionTabs = useMemo<ReadonlyArray<TabItem<MarketplaceSection>>>(
    () =>
      SECTIONS.map((s) => ({
        id: s.id,
        label: s.label,
        icon: s.icon,
        count:
          s.id === "browse" && loaded && skillsLoaded && !catalogError && !skillsError ? visiblePlugins.length + skills.length
          : s.id === "crafts" && loaded && !catalogError ? visiblePlugins.filter((plugin) => plugin.kind === "craft").length
          : undefined,
        title: SECTION_HINT[s.id],
      })),
    [loaded, visiblePlugins, skillsLoaded, skills.length, catalogError, skillsError],
  );

  // Catalog categories are data-driven. Reset a retired category after the
  // owned inventory has established the current options.
  useEffect(() => {
    if (!loaded || catalogError) return;
    if (!categories.includes(category)) setCategory("All");
  }, [loaded, catalogError, categories, category, setCategory]);

  const showSkillType = kind === "all" || kind === "skill";
  const statusOkPlugin = useCallback(
    (plugin: MarketplacePlugin) =>
      status !== "needs-setup" || pluginBadgeState(plugin) === "needs-setup",
    [status],
  );

  const filteredPlugins = useMemo(() => {
    const typeSafePlugins = kind === "skill"
      ? visiblePlugins.filter((plugin) => !plugin.unlisted)
      : visiblePlugins;
    const matched = filterPlugins(typeSafePlugins, {
      query,
      category: kind === "skill" ? "All" : category,
      kind,
    }).filter(statusOkPlugin);
    return sortPlugins(matched, "name");
  }, [visiblePlugins, query, category, kind, statusOkPlugin]);

  const q = query.trim().toLowerCase();
  const filteredSkills = useMemo(() => {
    if (!showSkillType || status === "needs-setup") return [] as SkillBrowserEntry[];
    if (kind === "all" && category !== "All") return [] as SkillBrowserEntry[];
    return skills.filter((skill) => {
      if (!q) return true;
      return [
        skill.name,
        skill.description ?? "",
        skill.owner ?? "",
        (skill.topics ?? skill.tags ?? []).join(" "),
      ].join(" ").toLowerCase().includes(q);
    });
  }, [skills, showSkillType, status, kind, category, q]);

  const exploreGroups = useMemo(() => {
    const connectors = filteredPlugins.filter((p) => p.kind === "mcp" || p.kind === "api");
    const pluginSkills = filteredPlugins.filter((p) => p.kind === "skill" && !p.unlisted);
    const otherPlugins = filteredPlugins.filter((p) => (
      p.unlisted || (p.kind !== "mcp" && p.kind !== "api" && p.kind !== "skill")
    ));
    const grouped = kind === "all" && category === "All" && !q && status === "all";
    if (grouped) {
      return [
        { key: "tools", name: "Tools & connectors", sub: "Installed services and local integrations.", plugins: connectors, skills: [] as SkillBrowserEntry[] },
        { key: "skills", name: "Your skills", sub: "Installed and authored SKILL.md procedures.", plugins: pluginSkills, skills: filteredSkills },
        { key: "other", name: "Other items", sub: "Installed prompts, packs, and preserved local records.", plugins: otherPlugins, skills: [] as SkillBrowserEntry[] },
      ].filter((g) => g.plugins.length + g.skills.length > 0);
    }
    return [{ key: "all", name: "", sub: "", plugins: [...connectors, ...pluginSkills, ...otherPlugins], skills: filteredSkills }]
      .filter((g) => g.plugins.length + g.skills.length > 0);
  }, [filteredPlugins, filteredSkills, kind, category, q, status]);
  const exploreCount = useMemo(
    () => exploreGroups.reduce((n, g) => n + g.plugins.length + g.skills.length, 0),
    [exploreGroups],
  );

  // Rail counts (mock parity): Type spans the whole catalog; Status is global.
  const typeCount = useCallback(
    (id: KindFilter) => {
      if (id === "all") return visiblePlugins.length + skills.length;
      if (id === "skill") return visiblePlugins.filter((p) => p.kind === "skill" && !p.unlisted).length + skills.length;
      return visiblePlugins.filter((p) => p.kind === id).length;
    },
    [visiblePlugins, skills],
  );
  const statusCount = useCallback(
    (id: MarketplaceStatusFilter) =>
      id === "needs-setup"
        ? visiblePlugins.filter((plugin) => pluginBadgeState(plugin) === "needs-setup").length
        : visiblePlugins.length + skills.length,
    [visiblePlugins, skills],
  );

  const craftPlugins = useMemo(
    () => sortPlugins(filterPlugins(plugins, { query, kind: "craft" }), sort),
    [plugins, query, sort],
  );
  // Lifecycle grouping (docs/craft-ux.md F11): local drafts surface as their
  // own strip above the published catalog instead of interleaving with it.
  const draftCrafts = useMemo(() => craftPlugins.filter((plugin) => plugin.draft), [craftPlugins]);
  const publishedCrafts = useMemo(() => craftPlugins.filter((plugin) => !plugin.draft), [craftPlugins]);

  const selectedPlugin = useMemo(() => plugins.find((p) => p.id === selected) ?? null, [plugins, selected]);
  const configuringPlugin = useMemo(() => plugins.find((p) => p.id === configuringId) ?? null, [plugins, configuringId]);

  const selectCategory = useCallback((cat: string) => {
    setCategory(cat);
  }, [setCategory]);

  const setInstalled = useCallback((id: string, installed: boolean) => {
    setPlugins((prev) => prev.map((p) => (p.id === id ? { ...p, installed } : p)));
  }, []);

  const add = useCallback(async (id: string) => {
    const plugin = plugins.find((entry) => entry.id === id);
    if (!plugin) return;
    const isCraft = plugin.kind === "craft";
    // Installing an entry that is already installed records its current version.
    const updating = plugin.installed && !isCraft;
    markBusy(id, true);
    if (!isCraft) setInstalled(id, true);
    setError(null); // a fresh attempt clears any prior failure banner (it's only
                    // set on error and was otherwise never cleared without a reload)
    setCraftErrors((current) => ({ ...current, [id]: undefined }));
    try {
      const endpoint = plugin.kind === "craft"
        ? "/api/marketplace/crafts/install"
        : "/api/marketplace/install";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        code?: string;
        installedAt?: string;
        verifiedAt?: string;
        runtime?: string;
        craftVersion?: string;
        diagnostic?: CraftActionError;
      };
      if (!json.ok) {
        const message = json.error ?? "install failed";
        if (isCraft) {
          setCraftErrors((current) => ({
            ...current,
            [id]: {
              message,
              code: json.code,
              affectedRoles: json.diagnostic?.affectedRoles,
              affectedRoleCount: json.diagnostic?.affectedRoleCount,
              affectedRolesTruncated: json.diagnostic?.affectedRolesTruncated,
            },
          }));
        } else {
          // A failed update leaves the older version installed.
          if (!updating) setInstalled(id, false);
          setError(message);
        }
        announce(message, "assertive");
        return;
      }
      if (isCraft) {
        setPlugins((current) => current.map((entry) => entry.id === id ? {
          ...entry,
          installed: true,
          updateAvailable: false,
          installation: {
            version: json.craftVersion ?? entry.version,
            source: "catalog",
            installedAt: json.installedAt ?? new Date().toISOString(),
            runtime: json.runtime,
            verifiedAt: json.verifiedAt,
            craftVersion: json.craftVersion ?? entry.version,
          },
        } : entry));
        announce("Craft installed and verified", "polite");
      } else {
        if (updating) announce(`Updated ${plugin.displayName} to ${plugin.version}`, "polite");
        else announce("Added to your setup", "polite");
      }
      invalidateSurfaceResources("marketplace:catalog");
      // Craft state is already updated above. Avoid replacing the visible
      // card while its detail dialog owns focus; the next surface load reads
      // the invalidated owned inventory.
      if (!isCraft) void load(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "install failed";
      if (isCraft) setCraftErrors((current) => ({ ...current, [id]: { message: msg } }));
      else {
        if (!updating) setInstalled(id, false);
        setError(msg);
      }
      announce(msg, "assertive");
    } finally {
      markBusy(id, false);
    }
  }, [announce, load, markBusy, plugins, setInstalled]);

  const remove = useCallback(async (id: string) => {
    const plugin = plugins.find((entry) => entry.id === id);
    if (!plugin) return;
    const isCraft = plugin.kind === "craft";
    markBusy(id, true);
    if (!isCraft) setInstalled(id, false);
    setError(null); // clear any prior failure banner on a fresh attempt
    setCraftErrors((current) => ({ ...current, [id]: undefined }));
    try {
      const endpoint = plugin.kind === "craft"
        ? "/api/marketplace/crafts/uninstall"
        : "/api/marketplace/uninstall";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        code?: string;
        diagnostic?: CraftActionError;
      };
      if (!json.ok) {
        const message = json.error ?? "uninstall failed";
        if (isCraft) {
          setCraftErrors((current) => ({
            ...current,
            [id]: {
              message,
              code: json.code,
              affectedRoles: json.diagnostic?.affectedRoles,
              affectedRoleCount: json.diagnostic?.affectedRoleCount,
              affectedRolesTruncated: json.diagnostic?.affectedRolesTruncated,
            },
          }));
        } else {
          setInstalled(id, true);
          setError(message);
        }
        announce(message, "assertive");
        return;
      }
      if (isCraft) {
        setPlugins((current) => current.map((entry) => {
          if (entry.id !== id) return entry;
          const { installation: _installation, ...withoutInstallation } = entry;
          return { ...withoutInstallation, installed: false, updateAvailable: false };
        }));
        announce("Craft removed", "polite");
      } else {
        setInstalled(id, false);
        announce("Removed from your setup", "polite");
      }
      invalidateSurfaceResources("marketplace:catalog");
      if (!isCraft) void load(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "uninstall failed";
      if (isCraft) setCraftErrors((current) => ({ ...current, [id]: { message: msg } }));
      else {
        setInstalled(id, true);
        setError(msg);
      }
      announce(msg, "assertive");
    } finally {
      markBusy(id, false);
    }
  }, [announce, load, markBusy, plugins, setInstalled]);

  const activeError = section === "browse" ? error : null;
  const loadingInventory = !loaded || !skillsLoaded;
  const inventoryError = Boolean(catalogError || skillsError);
  const inventoryComplete = !loadingInventory && !inventoryError;
  const hasInventory = visiblePlugins.length + skills.length > 0;
  const trustedConnectionRequired = [catalogError, skillsError].some(message => message && /forbidden peer|missing trusted local peer/i.test(message));
  const retryInventory = () => {
    if (catalogError) void load(true);
    if (skillsError) void loadSkills(true);
  };
  const clearFilters = () => { setCategory("All"); setKind("all"); setStatus("all"); setQuery(""); };

  const scopeLabel = query.trim()
    ? "Search results"
    : category !== "All"
      ? category
      : null;
  const hasFilters = Boolean(query || category !== "All" || kind !== "all" || status !== "all");
  const searchLabel =
    section === "browse" ? SEARCH_LABEL.browse
    : section === "crafts" ? SEARCH_LABEL.crafts
    : null;

  return (
    // @container/marketplace — layout responds to the PANE width, not the
    // viewport, so the surface also adapts inside a narrow drag-to-split pane
    // on a wide screen (same pattern as chat's chatlist/composer containers).
    <section className="marketplace-view @container/marketplace flex min-h-0 flex-1 flex-col bg-[var(--bg-base)]">
      {/* Compact header — one slim topmost band (shared .surface-compact
          chrome with Routines and the GitHub surface): small title, size-sm
          segment section tabs (live counts, subtitle as tooltip), scoped
          search on the right. The shared Tabs primitive supplies
          role=tablist/tab, roving tabindex, and the marketplace-tab / panel
          aria wiring via idPrefix. */}
      <SurfaceToolbar
        title={(
          <span className="surface-compact-title" role="heading" aria-level={1}>
            Marketplace
          </span>
        )}
        className="surface-compact-header"
        filters={(
          <PageTabs
            items={sectionTabs}
            value={section}
            onChange={selectSectionTracked}
            ariaLabel="Marketplace sections"
            idPrefix="marketplace"
            className="surface-compact-tabs"
          />
        )}
        search={searchLabel ? (
          <SearchInput
            ref={searchRef}
            value={query}
            onValueChange={setQuery}
            onClear={() => setQuery("")}
            placeholder={searchLabel}
            containerClassName="surface-compact-search"
            aria-label={searchLabel}
          />
        ) : undefined}
      />
      {activeError ? (
        <p role="alert" className="mx-4 mt-3 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-[length:var(--text-sm)] text-[var(--danger-text)]">
          {activeError}
        </p>
      ) : null}

      {section === "browse" ? (
        <div
          role="tabpanel"
          id="marketplace-panel-browse"
          aria-labelledby="marketplace-tab-browse"
          className="flex min-h-0 flex-1"
        >
          {/* Yours rail — Type · Status · Categories. */}
          {hasInventory && <aside className="mk-rail hidden shrink-0 @min-[840px]/marketplace:block" aria-label="Filter your items">
            <p className="mk-rail__label">Type</p>
            <nav className="mk-rail__group" aria-label="Filter by type">
              {TYPE_RAIL.map((t) => (
                <ExploreRailRow
                  key={t.id}
                  icon={t.icon}
                  label={t.label}
                  count={inventoryComplete ? typeCount(t.id) : undefined}
                  active={kind === t.id}
                  onClick={() => { setKind(t.id); setSelected(null); }}
                />
              ))}
            </nav>
            <p className="mk-rail__label">Status</p>
            <nav className="mk-rail__group" aria-label="Filter by install status">
              {STATUS_FILTERS.map((s) => (
                <ExploreRailRow
                  key={s.id}
                  icon={s.icon}
                  label={s.label}
                  count={inventoryComplete ? statusCount(s.id) : undefined}
                  active={status === s.id}
                  onClick={() => setStatus(s.id)}
                />
              ))}
            </nav>
            {categories.length > 1 && <>
            <p className="mk-rail__label">Categories</p>
            <nav className="mk-rail__group" aria-label="Filter by category">
              {categories.map((cat) => (
                <ExploreRailRow
                  key={cat}
                  label={cat}
                  count={cat === "All" ? visiblePlugins.length : categoryCounts.get(cat) ?? 0}
                  active={category === cat}
                  onClick={() => selectCategory(cat)}
                />
              ))}
            </nav>
            </>}
          </aside>}

          <div className="mk-inventory-scroll">
            <div className="mk-inventory" data-sparse={!hasInventory || undefined}>
              {/* Type chips — the rail's stand-in in narrow panes/screens. */}
              {hasInventory && <div className="mk-mobile-filters @min-[840px]/marketplace:hidden">
                {TYPE_RAIL.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={kind === t.id}
                    onClick={() => setKind(t.id)}
                    className={`focus-ring inline-flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-[length:var(--text-sm)] transition-colors ${
                      kind === t.id
                        ? "bg-[var(--text-primary)] text-[var(--bg-base)]"
                        : "text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Icon name={t.icon} width={14} aria-hidden />
                    {t.label}
                    <span className="text-[length:var(--text-xs)] tabular-nums opacity-70">{inventoryComplete ? typeCount(t.id) : ""}</span>
                  </button>
                ))}
                <StandardSelect label="Install status" value={status} onChange={value => setStatus(value as MarketplaceStatusFilter)} options={STATUS_FILTERS.map(item => ({ value: item.id, label: item.id === "all" ? "Any status" : item.label }))} />
                {categories.length > 1 && <StandardSelect label="Category" value={category} onChange={selectCategory} options={categories.map(value => ({ value, label: value === "All" ? "All categories" : value }))} />}
              </div>}

              {/* Yours toolbar — result context and card layout. */}
              <div className="marketplace-browse-summary mb-4">
                <div className="mk-inventory__title">
                  <h2>{scopeLabel || "Your collection"}</h2>
                  {inventoryComplete && hasInventory && <p>{exploreCount} {exploreCount === 1 ? "item" : "items"}{kind !== "all" ? ` · ${TYPE_RAIL.find(t => t.id === kind)?.label ?? ""}` : ""}</p>}
                </div>
                <div className="mk-inventory__controls">
                  {hasFilters && hasInventory && (exploreCount > 0 || inventoryError) && <Button size="xs" variant="ghost" onClick={clearFilters}>Clear filters</Button>}
                  {exploreCount > 0 && (
                    <SegmentedControl<"grid" | "rows">
                      aria-label="Card layout"
                      density="compact"
                      value={viewMode}
                      onValueChange={setViewMode}
                      options={[
                        { value: "grid", label: <Icon name="ph:squares-four" aria-hidden />, accessibleLabel: "Grid view", title: "Grid view" },
                        { value: "rows", label: <Icon name="ph:rows" aria-hidden />, accessibleLabel: "List view", title: "List view" },
                      ]}
                    />
                  )}
                </div>
              </div>

              {inventoryError && <section className="mk-recovery" aria-label="Collection availability">
                <Icon name="ph:warning-circle" width={20} aria-hidden />
                <div>
                  <h3>{hasInventory ? "Some items are unavailable" : "Couldn’t load your collection"}</h3>
                  <p>{trustedConnectionRequired ? "Open Cave using its trusted local or verified remote connection, then retry." : "Cave couldn’t retrieve every source. Retry to refresh the collection."}</p>
                  <Disclosure summary="Connection details" preview={disclosureCount(new Set([catalogError, skillsError].filter(Boolean)).size, "error")}><DisclosureSection>
                    {catalogError && <p><strong>{skillsError === catalogError ? "Tools and skills" : "Tools and connectors"}</strong> · {catalogError}</p>}
                    {skillsError && skillsError !== catalogError && <p><strong>Local skills</strong> · {skillsError}</p>}
                  </DisclosureSection></Disclosure>
                </div>
                <Button size="sm" variant="secondary" disabled={loadingInventory} onClick={retryInventory}>Retry</Button>
              </section>}
              {loadingInventory && !hasInventory ? (
                <div role="status" aria-label="Loading collection"><SkeletonRows count={3} /></div>
              ) : exploreCount === 0 && !inventoryComplete ? null : exploreCount === 0 ? (
                <EmptyState
                  icon={hasFilters ? "ph:magnifying-glass-bold" : "ph:squares-four"}
                  headline={hasFilters ? "No matching items" : "Build your first skill"}
                  subtitle={hasFilters
                    ? "Nothing matches these filters. Try another type or clear your search."
                    : "Your installed tools and local skills appear here. Start with a skill you can use in Chat."}
                  actions={hasFilters ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={clearFilters}
                    >
                      Clear filters
                    </Button>
                  ) : (
                    <Button variant="primary" size="sm" leadingIcon="ph:hammer" onClick={() => selectSection("build")}>
                      Build a skill
                    </Button>
                  )}
                />
              ) : (
                <div className="marketplace-category-stack">
                  {exploreGroups.map((group) => (
                    <section
                      key={group.key}
                      className="marketplace-category-group"
                      aria-labelledby={group.name ? `marketplace-explore-${group.key}` : undefined}
                      aria-label={group.name ? undefined : "Listings"}
                    >
                      {group.name ? (
                        <div className="marketplace-category-group__head">
                          <div className="min-w-0">
                            <h2 id={`marketplace-explore-${group.key}`}>{group.name}</h2>
                            <p>{group.sub}</p>
                          </div>
                        </div>
                      ) : null}
                      <div className={`marketplace-category-grid ${viewMode === "rows" ? "marketplace-category-grid--rows" : ""}`}>
                        {group.plugins.map((plugin) => (
                          <MarketplaceCard
                            key={plugin.id}
                            plugin={plugin}
                            busy={busyIds.has(plugin.id)}
                            onOpen={selectEntry}
                            onAdd={add}
                            onRemove={remove}
                            onConfigure={setConfiguringId}
                          />
                        ))}
                        {group.skills.map((skill) => (
                          <SkillExploreCard
                            key={`skill:${skill.local?.path ?? skill.path ?? skill.slug ?? skill.id}:${skill.id}`}
                            skill={skill}
                            onOpen={setExploreSkill}
                          />
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

      ) : craftsEnabled && section === "crafts" ? (
        <div
          role="tabpanel"
          id="marketplace-panel-crafts"
          aria-labelledby="marketplace-tab-crafts"
          className="min-h-0 flex-1 overflow-y-auto px-4 py-5 @min-[640px]/marketplace:px-7"
        >
          <section className="craft-loadout-intro" aria-labelledby="craft-loadout-heading">
            <div>
              <p className="craft-loadout-intro__eyebrow">Role loadouts</p>
              <h2 id="craft-loadout-heading">Equip a way of working</h2>
              <p>A Craft is a versioned bundle of skills, prompts, workflows, and runtime capabilities that a Role equips as one unit.</p>
              <div className="mt-3">
                <Button
                  variant="primary"
                  size="sm"
                  leadingIcon="ph:package-bold"
                  onClick={() => {
                    setCraftSeed(null);
                    setCreatingCraft(true);
                  }}
                >
                  Create Craft
                </Button>
              </div>
            </div>
            <div className="craft-loadout-path" role="list" aria-label="Craft capability hierarchy">
              {[
                ["Familiar", "Who acts"],
                ["Role", "How they show up"],
                ["Craft", "What they equip"],
                ["Capabilities", "What becomes effective"],
              ].map(([label, detail], index) => (
                <span key={label} role="listitem">
                  <small>{String(index + 1).padStart(2, "0")}</small>
                  <strong>{label}</strong>
                  <em>{detail}</em>
                  {index < 3 ? <Icon name="ph:arrow-right-bold" width={12} aria-hidden /> : null}
                </span>
              ))}
            </div>
          </section>

          <div className="craft-loadout-toolbar">
            <p>{craftPlugins.length} {craftPlugins.length === 1 ? "Craft" : "Crafts"}</p>
            <StandardSelect
              label="Sort Crafts"
              value={sort}
              onChange={(next) => setSort(next as SortKey)}
              className="focus-ring cursor-pointer rounded-md border border-[var(--border-hairline)] bg-[var(--bg-panel)] px-2 py-1 text-[length:var(--text-sm)] text-[var(--text-primary)]"
              options={SORT_OPTIONS.map((option) => ({ value: option.id, label: option.label }))}
            />
          </div>

          {craftWatch && !creatingCraft ? (
            <div role="status" className="craft-arrival-banner workspace-notice-surface">
              <Icon
                name="ph:circle-notch-bold"
                width={14}
                aria-hidden
                className="animate-spin motion-reduce:animate-none"
              />
              <span>
                A familiar is drafting a Craft from your description — it opens here when it lands.
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  clearCraftArrivalWatch();
                  setCraftWatch(null);
                }}
              >
                Stop waiting
              </Button>
            </div>
          ) : null}

          {!loaded ? <SkeletonRows count={3} /> : craftPlugins.length === 0 ? (
            <EmptyState
              icon="ph:package-bold"
              headline={query ? "No matching Crafts" : "No Crafts in your Marketplace yet"}
              subtitle={query ? "Try a different Craft name or capability." : "Local drafts and installed Crafts appear here."}
            />
          ) : (
            <>
              {draftCrafts.length > 0 ? (
                <section className="craft-grid-group" aria-labelledby="craft-drafts-heading">
                  <div className="craft-grid-group__head">
                    <h3 id="craft-drafts-heading">Your drafts</h3>
                    <p>Local and reversible — review, refine, and publish when ready.</p>
                  </div>
                  <div className="marketplace-category-grid" aria-label="Draft Crafts">
                    {draftCrafts.map((plugin) => (
                      <MarketplaceCard
                        key={plugin.id}
                        plugin={plugin}
                        busy={busyIds.has(plugin.id)}
                        onOpen={selectEntry}
                        onAdd={add}
                        onRemove={remove}
                        onConfigure={setConfiguringId}
                      />
                    ))}
                  </div>
                </section>
              ) : null}
              {publishedCrafts.length > 0 ? (
                <section className="craft-grid-group" aria-labelledby="craft-published-heading">
                  {draftCrafts.length > 0 ? (
                    <div className="craft-grid-group__head">
                      <h3 id="craft-published-heading">Published</h3>
                      <p>Versioned Crafts installed from the audited catalog.</p>
                    </div>
                  ) : null}
                  <div className="marketplace-category-grid" aria-label="Installed Crafts">
                    {publishedCrafts.map((plugin) => (
                      <MarketplaceCard
                        key={plugin.id}
                        plugin={plugin}
                        busy={busyIds.has(plugin.id)}
                        onOpen={selectEntry}
                        onAdd={add}
                        onRemove={remove}
                        onConfigure={setConfiguringId}
                      />
                    ))}
                  </div>
                </section>
              ) : null}
            </>
          )}
        </div>
      ) : (
        // Authoring surface: form + live SKILL.md preview, own scroll.
        <div
          role="tabpanel"
          id="marketplace-panel-build"
          aria-labelledby="marketplace-tab-build"
          className="flex min-h-0 flex-1 flex-col"
        >
          <SkillBuilder
            activeFamiliarId={activeFamiliarId}
            onSaved={() => {
              invalidateSurfaceResources("marketplace:skills");
              void loadSkills(true);
            }}
            onViewSkills={viewOwnedSkills}
          />
        </div>
      )}

      {selectedPlugin ? (
        <MarketplaceDetail
          // Keyed so switching plugins remounts the drawer — otherwise the
          // previous plugin's connection-test result lingers under the new
          // plugin's header.
          key={selectedPlugin.id}
          plugin={selectedPlugin}
          busy={busyIds.has(selectedPlugin.id)}
          actionError={craftErrors[selectedPlugin.id]}
          onActionCleared={() => setCraftErrors((current) => ({ ...current, [selectedPlugin.id]: undefined }))}
          onClose={() => setSelected(null)}
          onAdd={() => void add(selectedPlugin.id)}
          onRemove={() => void remove(selectedPlugin.id)}
          onDraftDeleted={() => {
            setSelected(null);
            invalidateSurfaceResources("marketplace:catalog");
            void load(true);
          }}
          onAdjustRoles={(seed) => {
            setSelected(null);
            setCraftSeed(seed);
            setCreatingCraft(true);
          }}
        />
      ) : null}

      {configuringPlugin ? (
        <MarketplaceConfigure
          pluginId={configuringPlugin.id}
          displayName={configuringPlugin.displayName}
          open={true}
          onClose={() => setConfiguringId(null)}
          onChanged={() => { invalidateSurfaceResources("marketplace:catalog"); void load(true); }}
        />
      ) : null}

      {craftsEnabled ? <CraftCreateDrawer
        open={creatingCraft}
        seed={craftSeed}
        onClose={() => {
          setCreatingCraft(false);
          setCraftSeed(null);
        }}
        onCreated={(id) => {
          setCreatingCraft(false);
          setCraftSeed(null);
          invalidateSurfaceResources("marketplace:catalog");
          void load(true).then(() => setSelected(id));
          announce("Craft draft saved", "polite");
        }}
      /> : null}

      <SkillExploreDrawer
        key={exploreSkill?.local?.path ?? exploreSkill?.path ?? exploreSkill?.id ?? "none"}
        skill={exploreSkill}
        onClose={() => setExploreSkill(null)}
        onChanged={() => {
          invalidateSurfaceResources("marketplace:skills");
          void loadSkills(true);
        }}
      />
    </section>
  );
}

// One Explore-rail row: icon (optional — Categories/Topics rows are plain
// text like Browse's), label, and a right-aligned count. The active row
// raises to bg-elevated with an inset accent bar, matching the mock.
function ExploreRailRow({
  icon,
  label,
  count,
  active,
  onClick,
}: {
  icon?: IconName;
  label: string;
  count?: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "true" : undefined}
      className={`focus-ring flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left transition-colors ${
        active
          ? "bg-[var(--bg-elevated)] shadow-[inset_2px_0_0_var(--accent-presence)]"
          : "hover:bg-[var(--bg-raised)]"
      }`}
    >
      {icon ? (
        <Icon
          name={icon}
          width={15}
          aria-hidden
          className={active ? "text-[var(--accent-presence)]" : "text-[var(--text-muted)]"}
        />
      ) : null}
      <span className={`min-w-0 flex-1 truncate text-[length:var(--text-sm)] ${active ? "font-semibold text-[var(--text-primary)]" : "text-[var(--text-secondary)]"}`}>
        {label}
      </span>
      {count !== undefined ? (
        <span className={`shrink-0 text-[length:var(--text-xs)] tabular-nums ${active ? "text-[var(--text-secondary)]" : "text-[var(--text-muted)]"}`}>
          {count}
        </span>
      ) : null}
    </button>
  );
}
