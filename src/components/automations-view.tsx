"use client";

import "@/styles/automations-rituals.css";

import { SurfaceFocusButton } from "@/components/ui/surface-focus";

import { pendingIntentSession } from "@/lib/automations/pending-intent-store";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { Familiar } from "@/lib/types";
import { arrayContentEqual } from "@/lib/array-content-equal";
import { usePausablePoll } from "@/lib/use-pausable-poll";
import { useSyncedDetailSelection } from "@/lib/use-synced-detail-selection";
import { useAnnouncer } from "@/components/ui/live-region";
import type { InboxItem, LinkRef } from "@/lib/cave-inbox";
import {
  buildInboxGroups,
  groupInboxFeed,
  INBOX_GROUP_BY_OPTIONS,
  splitFinishedNeeds,
  type InboxGroupBy,
} from "@/lib/inbox-feed";
import { GithubSubscriptionsModal } from "@/components/github-subscriptions-modal";
import type {
  CodexAutomation,
  CodexAutomationPatch,
} from "@/lib/codex-automations-types";
import type { AutomationRunRecord } from "@/lib/automation-runs";
import { Icon } from "@/lib/icon";
import { useDaemonShellBannerVisible } from "@/lib/shell-banners";
import { formatTimestamp, readDateTimePrefs, useDateTimePrefs } from "@/lib/datetime-format";
import { SavedWorkflows } from "./workflow-builder/saved-workflows";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { UndoToast } from "@/components/ui/undo-toast";
import { useUndoDelete } from "@/lib/use-undo-delete";
import { SearchInput } from "@/components/ui/search-input";
import { PageTabs, type TabItem } from "@/components/ui/tabs";
import { SelectionToolbar } from "@/components/ui/selection-toolbar";
import { Popover, PopoverBody, PopoverItem } from "@/components/ui/popover";
import { useMultiSelect } from "@/lib/use-multi-select";
import { useResolvedFamiliars } from "@/lib/familiar-resolve";
import { automationMatchesFilter } from "@/lib/familiar-multiselect";
import { buildRitualWeek, ritualAgendaItems, ritualLogItems, type RitualDay } from "@/lib/rituals-overview";
import { failingCronIds } from "@/lib/automations/cron-health";
import { lifecycleCommandMessage, lifecycleControl } from "@/lib/automations/lifecycle";
import { useAutomationLifecycle } from "@/lib/automations/use-automation-lifecycle";
import { useAutomationInFlight } from "@/lib/automations/use-automation-in-flight";
import { inFlightNote } from "@/lib/automations/in-flight";
import { readCurrentDefinition, saveWithRevisionCheck, type RevisionRebase, type RevisionSaveSession } from "@/lib/automations/revision-rebase";
import { createWithStableIntent, type AutomationCreateSession } from "@/lib/automations/create-intent";
import { liveRunView, newestRunFor } from "@/lib/automations/live-run";
import { LiveRunCard } from "@/components/automations/live-run-card";
import { FamiliarCarousel } from "@/components/automations/familiar-carousel";
import { AutomationCreateDialog, type AutomationCreateInput } from "@/components/automation-create-dialog";
import { CodexDetailPanel } from "@/components/automations/cron-detail-panel";
import { DetailPanel } from "@/components/automations/reminder-detail-panel";
import { AutomationsPanel, ScheduleActionsContext } from "@/components/automations/schedule-list";
import { InboxFeedList } from "@/components/automations/inbox-feed-list";
import {
  RitualAgendaThread,
  RitualItemRow,
  RitualNeedsRow,
  RitualFinishedGroup,
  ritualWeekLabel,
  type RitualOverviewPane,
  useRitualNow,
} from "@/components/automations/ritual-overview";
import { useSurfacePreference } from "@/lib/surface-preferences";
import { surfacePreferenceSpecs } from "@/lib/surface-preference-specs";
import { useTrackedSurfaceValue } from "@/lib/use-surface-history";
import { invalidateSurfaceResources, readSurfaceResource } from "@/lib/surface-warmup-registry";
import { useWorkflowBuilderEnabled } from "@/lib/workflow-builder-pref";
import { useMediaQuery } from "@/lib/use-viewport";
import { useOwnPageHeading } from "@/components/page-heading";
// Component-imported, not added to the globals.css facade: this sheet then
// ships with the dynamically-imported AutomationsView chunk instead of the
// root bundle every route downloads (#3264 pattern). On the facade it put the
// home first-load CSS 15 KB over BUNDLE_MAX_HOME_CSS_KB.
import "@/styles/rituals-crons.css";

// AutomationsView — Schedules surface, redesigned June 2026
// Clean list layout matching the sleek/professional reference design:
//   • Reminders and Automations split into tabs with dedicated row/section components
//   • Minimal rows: name · workspace badge · schedule string, action icons on hover
//   • Click any row → dedicated detail panel slides in
//   • "Create via chat" CTA top-right

type Props = {
  familiars: Familiar[];
  onNewReminder?: () => void;
  /** Opens the workflow builder studio (#6821); listed only while its preference is on. */
  onBuildWorkflow?: (flow?: import("@/lib/flow/flow-doc").FlowDoc) => void;
  onEdit?: (item: InboxItem) => void;
  onOpenLink?: (link: LinkRef) => void;
  routineTarget?: { id?: string } | null;
  onRoutineTargetHandled?: () => void;
  initialTab?: AutomationTab;
  /** An inbox item to open, from the bell (#6483). Its detail opens on the
   *  Overview tab once the item has loaded; a new nonce opens it again. */
  focusItem?: { id: string; nonce: number } | null;
  /** Called once focusItem has been opened, or found not to exist. */
  onFocusItemConsumed?: () => void;
  /** The notification bell, at the end of the header (desktop). */
  notifications?: React.ReactNode;
};

// The active Routines surface: Inbox (the full feed, mostly reminders) plus
// Calendar and Crons. The broader Automations/Flow experience lives on
// feature/automations-flow.
type AutomationTab = "overview" | "crons";

const RITUAL_TABS = [
  { id: "overview", label: "Overview" },
  { id: "crons", label: "Scheduled jobs" },
] satisfies ReadonlyArray<TabItem<AutomationTab>>;

// Fire a cross-surface navigation from the GitHub subscriptions manager.
function navigateToMode(mode: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode } }));
}

// ── Routine overview ──────────────────────────────────────────────────────────

// ── Root ──────────────────────────────────────────────────────────────────────
export function AutomationsView({ familiars, onNewReminder, onBuildWorkflow, onEdit, onOpenLink, routineTarget, onRoutineTargetHandled, initialTab, focusItem, onFocusItemConsumed, notifications }: Props) {
  useDateTimePrefs(); // subscribe: re-render when the date/time density pref changes
  const ritualNow = useRitualNow();
  const confirm = useConfirm(); // still used by "Run now" (a non-delete action)
  // Deferred + undoable deletes (reminders, automations, bulk): rows hide at
  // once, the DELETEs fire only after the undo window, and Undo restores them.
  const { pending: deletePending, scheduleDelete, undo: undoDelete, commit: commitDelete } = useUndoDelete<string[]>();
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<InboxItem[]>([]);
  const [codexAutos, setCodexAutos] = useState<CodexAutomation[]>([]);
  const [error, setError] = useState<string | null>(null);
  // A failed Schedules load is kept apart from action errors: when the shell
  // already shows a daemon banner, the load failure is the same outage and
  // stacking a second warning under it only repeats it (#5530). Action errors
  // (save, delete, run) are always shown.
  const [loadError, setLoadError] = useState<string | null>(null);
  const daemonBannerVisible = useDaemonShellBannerVisible();
  const visibleError = error ?? (daemonBannerVisible ? null : loadError);
  const [initialLoadDone, setInitialLoadDone] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  // Async CRUD results are announced for AT — errors already hit the
  // role="alert" banner and deletes are voiced by UndoToast; everything else
  // (pause/resume/run/create/save/restore) was silent.
  const { announce } = useAnnouncer();
  // Focus lands here after a delete unmounts the detail panel that held it —
  // otherwise it falls to <body> and keyboard users lose their place. The
  // overview "New" button and the crons "New scheduled job" button are mounted on
  // different tabs, so deletes focus whichever header action exists.
  const newBtnRef = useRef<HTMLButtonElement | null>(null);
  const newCronBtnRef = useRef<HTMLButtonElement | null>(null);
  const focusHeaderAction = useCallback(() => {
    window.setTimeout(() => (newBtnRef.current ?? newCronBtnRef.current)?.focus(), 0);
  }, []);
  const manageBtnRef = useRef<HTMLButtonElement | null>(null);
  const overviewSwipeStartRef = useRef<number | null>(null);
  const [storedActiveTab, setStoredActiveTab] = useSurfacePreference(surfacePreferenceSpecs.schedules.activeTab);
  const [deepLinkTab, setDeepLinkTab] = useState<AutomationTab | null>(
    initialTab === "crons" ? "crons" : null,
  );
  const activeTab = deepLinkTab ?? (storedActiveTab === "crons" ? "crons" : "overview");
  const setActiveTab = useCallback((tab: AutomationTab) => {
    setDeepLinkTab(null);
    setStoredActiveTab(tab);
  }, [setStoredActiveTab]);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const workflowBuilderEnabled = useWorkflowBuilderEnabled();
  const [manageMenuOpen, setManageMenuOpen] = useState(false);
  const [eventsOpen, setEventsOpen] = useState(true);
  const [overviewPane, setOverviewPane] = useState<RitualOverviewPane>("log");
  // Selected item is either an InboxItem or a CodexAutomation — track by kind
  const [selectedItem, setSelectedItem] = useState<InboxItem | null>(null);
  const [selectedCodex, setSelectedCodex] = useState<CodexAutomation | null>(null);
  const openInboxItem = useCallback((item: InboxItem) => {
    if (item.kind === "daily-summary" && item.link && onOpenLink) {
      onOpenLink(item.link);
      return;
    }
    setSelectedItem(item);
    setSelectedCodex(null);
  }, [onOpenLink]);
  const [createOpen, setCreateOpen] = useState(false);
  // GitHub subscriptions manager, reachable from the Inbox tab (cave-hlxn).
  const [subsOpen, setSubsOpen] = useState(false);
  const [subsHasPat, setSubsHasPat] = useState(false);
  const [automationRuns, setAutomationRuns] = useState<AutomationRunRecord[]>([]);
  // The run the card follows after a manual trigger. "Run now" already
  // announces itself into an sr-only live region, so a sighted user currently
  // sees a button stop being busy and nothing else — cave-06qka is the same
  // asymmetry on the Review Deck.
  const [liveRunFor, setLiveRunFor] = useState<string | null>(null);
  const [lastRunById, setLastRunById] = useState<Map<string, AutomationRunRecord>>(new Map());
  // Guards async setState after unmount; runsReqRef drops a stale per-automation
  // runs fetch when a faster, later selection won.
  const mountedRef = useRef(true);
  const runsReqRef = useRef(0);
  // Sequence guard for load(), mirroring runsReqRef: load() runs from mount, the
  // 15s poll, AND after every mutation (toggle/save/delete all await load()), so
  // an in-flight poll can resolve *after* a mutation's reload and reapply its
  // pre-mutation data — a just-paused cron would flip back to Active for up to
  // 15s. Dropping a superseded load's writes closes that revert-flash.
  const loadReqRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const load = useCallback(async (force = false) => {
    const reqId = ++loadReqRef.current;
    // Live only while this is still the newest load AND the view is mounted; a
    // superseded (or unmounted) load drops all its writes.
    const live = () => reqId === loadReqRef.current && mountedRef.current;
    try {
      const [inboxResult, codexResult] = await Promise.all([
        readSurfaceResource<{ ok?: boolean; items?: InboxItem[]; error?: string }>("schedules:inbox", force),
        readSurfaceResource<{ ok?: boolean; automations?: CodexAutomation[]; error?: string }>("schedules:automations", force),
      ]);
      const inboxJson = inboxResult.data;
      if (!live()) return;
      if (!inboxJson.ok) { setLoadError(inboxJson.error ?? "load failed"); return; }
      // Content-equality guards (codebase convention — see board-view/workspace):
      // an unchanged poll keeps the previous references, so derived memos,
      // the selected-detail sync effect, and the per-cron runs fan-out all
      // stay quiet instead of re-firing every 15s.
      const nextItems = inboxJson.items ?? [];
      setItems((prev) => (arrayContentEqual(prev, nextItems) ? prev : nextItems));
      const codexJson = codexResult.data;
      if (!live()) return;
      if (codexJson.ok) {
        const nextAutos = codexJson.automations ?? [];
        setCodexAutos((prev) => (arrayContentEqual(prev, nextAutos) ? prev : nextAutos));
      }
      setLoadError(null);
      setError(null);
    } catch (err) {
      if (live()) setLoadError(err instanceof Error ? err.message : "fetch failed");
    } finally {
      if (live()) setInitialLoadDone(true);
    }
  }, []);

  // A mutation can finish while a warm-up or poll request is still in flight.
  // Drop that request before the forced reload so its pre-mutation response
  // cannot win the cache coalescing race and restore the old list.
  const reloadAfterMutation = useCallback(async () => {
    invalidateSurfaceResources("schedules:inbox", "schedules:automations");
    await load(true);
  }, [load]);

  const refreshRuns = useCallback(async (id: string) => {
    const reqId = ++runsReqRef.current;
    try {
      const res = await fetch(`/api/codex-automations/${encodeURIComponent(id)}/runs`);
      const json = await res.json().catch(() => null);
      // Drop a stale runs response: a later selection (or poll) superseded it.
      if (reqId !== runsReqRef.current || !mountedRef.current) return;
      if (json?.ok && Array.isArray(json.runs)) {
        // Content-guard: an unchanged poll keeps the array identity, so the
        // in-flight poll effect below stops tearing down its interval every
        // 2.5s tick (cave-1e6k).
        const runs = json.runs as AutomationRunRecord[];
        setAutomationRuns((prev) => (arrayContentEqual(prev, runs) ? prev : runs));
        // This response already carries the newest run — update the row badge
        // map here instead of re-fetching the same endpoint via the
        // every-automation fan-out.
        const newest = runs[0];
        if (newest) {
          setLastRunById((prev) => {
            const current = prev.get(id);
            if (current && JSON.stringify(current) === JSON.stringify(newest)) return prev;
            const next = new Map(prev);
            next.set(id, newest);
            return next;
          });
        }
      }
    } catch {
      /* ignore */
    }
  }, []);

  // One request for every row's newest run (#5687). A per-automation fan-out
  // queued behind the surface's other requests on the browser's six
  // connections per host.
  const refreshLastRuns = useCallback(async () => {
    try {
      const query = new URLSearchParams();
      for (const a of codexAutos) query.append("id", a.id);
      const res = await fetch(`/api/codex-automation-last-runs?${query}`);
      const json = await res.json().catch(() => null);
      if (!mountedRef.current || !json?.ok || !json.runs) return;
      const map = new Map<string, AutomationRunRecord>();
      for (const a of codexAutos) {
        const run = json.runs[a.id] as AutomationRunRecord | null | undefined;
        if (run) map.set(a.id, run);
      }
      setLastRunById(map);
    } catch {
      /* ignore */
    }
  }, [codexAutos]);

  // Background polling pauses while the tab is hidden — Schedules otherwise kept
  // hitting /api/inbox + /api/codex-automations every 15s with nobody looking.
  // A refetch on return brings it current immediately.
  useEffect(() => { void load(); }, [load]);
  usePausablePoll(() => { void load(true); }, 15_000, { pauseWhileInputActive: true });

  // Workspace publishes this after inbox SSE writes, including writes initiated
  // outside this surface. Besides keeping the visible list current, this makes
  // an in-flight cache read stale via the request-id guard rather than surfacing
  // its intentional AbortError as a failed Schedules load.
  useEffect(() => {
    const onSchedulesReload = () => { void reloadAfterMutation(); };
    window.addEventListener("cave:schedules:reload", onSchedulesReload);
    return () => window.removeEventListener("cave:schedules:reload", onSchedulesReload);
  }, [reloadAfterMutation]);

  // The bell opens one item here (#6483): its detail opens on the Overview
  // tab and its row scrolls into view. Applied once per nonce, after the item
  // has loaded; an item gone by then (dismissed elsewhere) is dropped rather
  // than waited for, so it can't pop open on some later visit.
  const appliedFocusNonceRef = useRef<number | null>(null);
  const scrollToSelectedRef = useRef(false);
  useEffect(() => {
    if (!focusItem || appliedFocusNonceRef.current === focusItem.nonce) return;
    const target = items.find((it) => it.id === focusItem.id);
    if (!target) {
      if (initialLoadDone) {
        appliedFocusNonceRef.current = focusItem.nonce;
        onFocusItemConsumed?.();
      }
      return;
    }
    appliedFocusNonceRef.current = focusItem.nonce;
    setDeepLinkTab("overview");
    scrollToSelectedRef.current = true;
    openInboxItem(target);
    onFocusItemConsumed?.();
  }, [focusItem, items, initialLoadDone, openInboxItem, onFocusItemConsumed]);
  useEffect(() => {
    if (!scrollToSelectedRef.current || !selectedItem) return;
    scrollToSelectedRef.current = false;
    const id = selectedItem.id;
    requestAnimationFrame(() =>
      document.querySelector(`[data-inbox-item-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" }),
    );
  }, [selectedItem]);

  useSyncedDetailSelection(items, selectedItem?.id, setSelectedItem);
  useSyncedDetailSelection(codexAutos, selectedCodex?.id, setSelectedCodex);

  // Refresh runs for the selected automation when it changes
  useEffect(() => {
    if (selectedCodex?.id) {
      void refreshRuns(selectedCodex.id);
    } else {
      setAutomationRuns([]);
    }
  }, [selectedCodex?.id, refreshRuns]); // eslint-disable-line react-hooks/exhaustive-deps

  // While a run is in flight, poll so its status + log fill in without a manual refresh.
  // Depends on a derived boolean (not the runs array) so the interval survives
  // poll ticks; refreshRuns also maintains this automation's last-run badge,
  // so the every-automation refreshLastRuns fan-out stays out of the hot loop
  // (cave-1e6k).
  const hasRunningRun = automationRuns.some((r) => r.status === "running");
  useEffect(() => {
    if (!selectedCodex?.id || !hasRunningRun) return;
    const id = selectedCodex.id;
    const t = setInterval(() => {
      if (document.hidden) return; // don't poll a backgrounded tab
      void refreshRuns(id);
    }, 2500);
    return () => clearInterval(t);
  }, [selectedCodex?.id, hasRunningRun, refreshRuns]); // eslint-disable-line react-hooks/exhaustive-deps

  // Refresh last-run map whenever the automation list changes
  useEffect(() => {
    if (codexAutos.length > 0) void refreshLastRuns();
  }, [codexAutos, refreshLastRuns]); // eslint-disable-line react-hooks/exhaustive-deps

  const famById = useMemo(() => {
    const m = new Map<string, Familiar>();
    for (const f of familiars) m.set(f.id, f);
    return m;
  }, [familiars]);

  const familiarLabel = useCallback(
    (fid?: string | null) => fid ? (famById.get(fid)?.display_name ?? fid) : null,
    [famById],
  );

  const patchItem = useCallback(async (id: string, body: object) => {
    if (id.startsWith("eph:")) return;
    setBusyId(id);
    try {
      const res = await fetch(`/api/inbox/${id}`, {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`http ${res.status}`);
      await reloadAfterMutation();
    } catch (err) {
      setError(err instanceof Error ? err.message : "patch failed");
    } finally { setBusyId(null); }
  }, [reloadAfterMutation]);

  const actItem = useCallback(async (id: string, path: string, body?: object) => {
    if (id.startsWith("eph:")) return;
    setBusyId(id);
    try {
      const res = await fetch(`/api/inbox/${id}/${path}`, {
        method: "POST",
        headers: body ? { "content-type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!res.ok) throw new Error(`http ${res.status}`);
      await reloadAfterMutation();
    } catch (err) {
      setError(err instanceof Error ? err.message : "action failed");
    } finally { setBusyId(null); }
  }, [reloadAfterMutation]);

  const removeItem = useCallback((id: string) => {
    if (id.startsWith("eph:")) return;
    const target = items.find((i) => i.id === id);
    const label = target?.title ? `“${target.title}”` : "reminder";
    setSelectedItem((prev) => {
      if (prev?.id === id) {
        // The detail panel (which held focus) unmounts — hand focus somewhere
        // stable instead of letting it fall to <body>.
        focusHeaderAction();
        return null;
      }
      return prev;
    });
    scheduleDelete([id], label, async () => {
      setItems((prev) => prev.filter((i) => i.id !== id));
      try {
        const res = await fetch(`/api/inbox/${id}`, { method: "DELETE" });
        if (!res.ok) throw new Error(`http ${res.status}`);
      } catch (err) {
        setError(err instanceof Error ? err.message : "delete failed");
      } finally { await reloadAfterMutation(); }
    });
  }, [items, scheduleDelete, reloadAfterMutation, focusHeaderAction]);

  // Confirm before firing — crons and flows already do, and the identical Run
  // buttons on the All tab must not behave differently per type.
  const runNow = async (id: string) => {
    const target = items.find((i) => i.id === id);
    const name = target?.title;
    if (!(await confirm({ title: name ? `Run “${name}” now?` : "Run reminder now?", body: "This fires the reminder immediately.", confirmLabel: "Run now" }))) return;
    announce(`Running ${name ? `'${name}'` : "reminder"} now.`);
    return patchItem(id, { fireAt: new Date().toISOString(), status: "pending" });
  };

  const togglePaused = (item: InboxItem) => {
    const pausing = item.status !== "dismissed";
    announce(`${pausing ? "Paused" : "Resumed"} '${item.title}'.`);
    return patchItem(item.id, { status: pausing ? "dismissed" : "pending" });
  };

  const stopRecurrence = (id: string) =>
    patchItem(id, { recurrence: { type: "none" } });

  // ── Inbox feed row actions (Done / Snooze / Dismiss) ──────────────────────
  const completeInboxItem = (item: InboxItem) => {
    announce(`Marked '${item.title}' done.`);
    return actItem(item.id, "done");
  };
  const snoozeInboxItem = (item: InboxItem) => {
    announce(`Snoozed '${item.title}' for 1 hour.`);
    return actItem(item.id, "snooze", { minutes: 60 });
  };
  const dismissInboxItem = (item: InboxItem) => {
    announce(`Dismissed '${item.title}'.`);
    return actItem(item.id, "dismiss");
  };

  // ── Detail panel notification controls (mark read/unread, mute, snooze
  // presets, reopen) — the panel-level counterparts to the row quick-actions
  // above, wired to the same endpoints. ─────────────────────────────────────
  const snoozeItemFor = (item: InboxItem, minutes: number, label: string) => {
    announce(`Snoozed '${item.title}' for ${label}.`);
    return actItem(item.id, "snooze", { minutes });
  };
  const snoozeItemUntilTomorrow = (item: InboxItem) => {
    const next = new Date();
    next.setDate(next.getDate() + 1);
    next.setHours(9, 0, 0, 0);
    announce(`Snoozed '${item.title}' until tomorrow, 9 AM.`);
    return actItem(item.id, "snooze", { untilIso: next.toISOString() });
  };
  const cancelSnoozeItem = (item: InboxItem) => {
    announce(`Cancelled snooze for '${item.title}'.`);
    return patchItem(item.id, { status: "fired", snoozeUntil: null });
  };
  const reopenInboxItem = (item: InboxItem) => {
    announce(`Reopened '${item.title}'.`);
    return patchItem(item.id, { status: "fired", readAt: null });
  };
  const toggleMuteItem = (item: InboxItem) => {
    announce(item.muted ? `Unmuted '${item.title}'.` : `Muted '${item.title}'.`);
    return patchItem(item.id, { muted: !item.muted });
  };
  const toggleReadItem = useCallback(async (item: InboxItem) => {
    const action = item.readAt ? "unread" : "read";
    setBusyId(item.id);
    try {
      const res = await fetch("/api/inbox/bulk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, ids: [item.id] }),
      });
      if (!res.ok) throw new Error(`http ${res.status}`);
      announce(action === "read" ? `Marked '${item.title}' as read.` : `Marked '${item.title}' as unread.`);
      await reloadAfterMutation();
    } catch (err) {
      setError(err instanceof Error ? err.message : "action failed");
    } finally { setBusyId(null); }
  }, [reloadAfterMutation, announce]);

  const openSubscriptions = useCallback(async () => {
    // The modal renders a connect hint without a PAT — resolve the live
    // status on open instead of polling it alongside the feed.
    try {
      const res = await fetch("/api/github/pat", { cache: "no-store" });
      const data = await res.json().catch(() => null);
      setSubsHasPat(Boolean(data?.hasPat));
    } catch {
      setSubsHasPat(false);
    }
    setSubsOpen(true);
  }, []);

  // One-click "stop these": drop the repo behind a GitHub-event notification
  // from the watch list. Reversible from the Subscriptions manager.
  const unwatchRepo = useCallback(async (item: InboxItem, repo: string) => {
    setBusyId(item.id);
    try {
      const res = await fetch("/api/github/subscriptions", { cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (!data?.ok) throw new Error(data?.error ?? "could not load subscriptions");
      const repos: string[] = Array.isArray(data.prefs?.repos) ? data.prefs.repos : [];
      if (repos.includes(repo)) {
        const patch = await fetch("/api/github/subscriptions", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ repos: repos.filter((r) => r !== repo) }),
        });
        const patched = await patch.json().catch(() => null);
        if (!patch.ok || !patched?.ok) throw new Error(patched?.error ?? `http ${patch.status}`);
      }
      announce(`Unwatched ${repo} — no new GitHub notifications from it.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "unwatch failed");
    } finally {
      setBusyId(null);
    }
  }, [announce]);

  // ── Codex toggle ──────────────────────────────────────────────────────────
  // Pause/resume reads Coven's canonical lifecycle and sends the command at the
  // revision on screen. Coven refuses a moved definition (REVISION_CONFLICT)
  // instead of Cave overwriting it, and an unverifiable state sends nothing.
  const lifecycleIds = useMemo(() => codexAutos.map((a) => a.id), [codexAutos]);
  const lifecycle = useAutomationLifecycle(lifecycleIds);
  const { view: lifecycleOf, send: sendLifecycle } = lifecycle;
  // Read only while there are crons to show; four reads cover every row.
  const inFlight = useAutomationInFlight(lifecycleIds.length > 0);
  const toggleCodex = useCallback(async (auto: CodexAutomation) => {
    const control = lifecycleControl(lifecycleOf(auto.id));
    if (control.disabledReason !== null || !control.command) {
      setError(control.disabledReason ?? "The current state can't be verified.");
      return;
    }
    setBusyId(auto.id);
    try {
      const result = await sendLifecycle(auto.id, control.command, control.expectedRevision);
      const outcome = lifecycleCommandMessage(result, control.command, auto.name);
      if (outcome.ok) announce(outcome.message);
      else setError(outcome.message);
      await reloadAfterMutation();
    } catch (err) {
      setError(err instanceof Error ? err.message : "lifecycle command failed");
    } finally {
      setBusyId(null);
    }
  }, [lifecycleOf, sendLifecycle, reloadAfterMutation]);

  // A save Coven refused, or would have refused, because the definition moved.
  const [conflict, setConflict] = useState<{ id: string; rebase: RevisionRebase } | null>(null);
  // Bumped to load the selected definition into the panel's form over unsaved edits.
  const [formResetKey, setFormResetKey] = useState(0);
  useEffect(() => {
    if (conflict && conflict.id !== selectedCodex?.id) setConflict(null);
  }, [conflict, selectedCodex?.id]);

  /** Save an edit of `base` only at a revision whose fields the person has seen; otherwise review. */
  const revisionSaveSession = useRef<RevisionSaveSession>(pendingIntentSession("definition-edit"));
  const saveCodex = useCallback(async (base: CodexAutomation, patch: CodexAutomationPatch) => {
    setBusyId(base.id);
    setConflict(null);
    try {
      const result = await saveWithRevisionCheck(base, patch, revisionSaveSession.current);
      if (result.kind === "review") {
        setConflict({ id: base.id, rebase: result.rebase });
        announce(`Not saved: Coven has a newer revision of '${base.name}'. Review what changed.`);
        return;
      }
      if (result.kind === "failed") {
        setError(result.message);
        return;
      }
      if (result.kind === "resolved") {
        setError("The previous save is confirmed. Your newer edits have not been saved; review them and save again.");
        await reloadAfterMutation();
        return;
      }
      if (result.automation) setSelectedCodex(result.automation);
      setFormResetKey((key) => key + 1);
      announce(`Saved '${patch.name ?? base.name}'.`);
      await reloadAfterMutation();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The pending save could not be retained safely.");
    } finally {
      setBusyId(null);
    }
  }, [reloadAfterMutation]);

  const conflictSaveMine = useCallback((patch: CodexAutomationPatch) => {
    if (!conflict) return;
    // The rebased edit starts from Coven's newer definition; the save re-checks it.
    void saveCodex(conflict.rebase.theirs, patch);
  }, [conflict, saveCodex]);
  const conflictUseTheirs = useCallback(() => {
    if (!conflict) return;
    setSelectedCodex(conflict.rebase.theirs);
    setFormResetKey((key) => key + 1);
    setConflict(null);
    announce(`Showing Coven's revision ${conflict.rebase.revision} of '${conflict.rebase.theirs.name}'. Your edit was not saved.`);
    void reloadAfterMutation();
    void lifecycle.refresh();
  }, [conflict, reloadAfterMutation, lifecycle]);

  const deleteCodex = useCallback((auto: CodexAutomation) => {
    setSelectedCodex(null);
    focusHeaderAction(); // panel held focus
    // The revision the person chose to delete; a change since then is a conflict.
    const expectedRevision = lifecycleOf(auto.id).revision;
    if (expectedRevision === null) {
      setError("Not deleted: the current revision is unavailable. Refresh the automation and review it before deleting.");
      return;
    }
    // Deleting the same ID at the same reviewed revision is the same intent,
    // including a retry after a lost response or a browser reload.
    const adoptionKey = `cave-delete:${auto.id}:${expectedRevision}`;
    scheduleDelete([auto.id], `automation “${auto.name}”`, async () => {
      setCodexAutos((prev) => prev.filter((a) => a.id !== auto.id));
      try {
        const query = `?expectedRevision=${expectedRevision}`;
        const res = await fetch(`/api/codex-automations/${encodeURIComponent(auto.id)}${query}`, { method: "DELETE", headers: { "Idempotency-Key": adoptionKey } });
        const json = await res.json().catch(() => null);
        if (res.status === 409 && json?.conflict) {
          // Deleting is never retried at a revision the person did not choose.
          const holds = Number.isSafeInteger(json.currentRevision) ? `revision ${json.currentRevision}` : "a newer revision";
          throw new Error(`Not deleted: Coven holds ${holds} of “${auto.name}”, which changed after you chose to delete it. Open it to see the change, then delete again if you still want to.`);
        }
        if (!res.ok || !json?.ok) throw new Error(json?.error ?? `http ${res.status}`);
      } catch (err) {
        setError(err instanceof Error ? err.message : "codex delete failed");
      } finally { await reloadAfterMutation(); }
    });
  }, [scheduleDelete, reloadAfterMutation, focusHeaderAction, lifecycleOf]);

  const runCodexNow = useCallback(async (auto: CodexAutomation) => {
    if (!(await confirm({ title: `Run “${auto.name}” now?`, body: "This executes the agent immediately.", confirmLabel: "Run now" }))) return;
    setBusyId(auto.id);
    try {
      const res = await fetch(`/api/codex-automations/${encodeURIComponent(auto.id)}/run`, { method: "POST" });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) throw new Error(json?.error ?? `http ${res.status}`);
      announce(`Run started for '${auto.name}'.`);
      setLiveRunFor(auto.id);
      await refreshRuns(auto.id);
      await refreshLastRuns();
    } catch (err) {
      setError(err instanceof Error ? err.message : "run failed");
    } finally {
      setBusyId(null);
    }
  }, [refreshRuns, refreshLastRuns]);

  const createSession = useRef<AutomationCreateSession>(pendingIntentSession("definition-create"));
  const createInFlight = useRef(false);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const createCodex = useCallback(async (input: AutomationCreateInput) => {
    if (createInFlight.current) return;
    createInFlight.current = true;
    setCreateBusy(true);
    setCreateError(null);
    try {
      const result = await createWithStableIntent(input, createSession.current);
      if (result.kind === "failed") { setCreateError(result.message); return; }
      if (result.kind === "resolved") {
        setCreateError("The previous creation is confirmed paused. Your changed form has not been created; review it before creating another scheduled job.");
        await reloadAfterMutation();
        return;
      }
      setCreateOpen(false);
      const createdId = result.automation.id;
      if (input.start === "active") {
        const detail = await readCurrentDefinition(`/api/codex-automations/${encodeURIComponent(createdId)}`);
        if (detail.kind === "available" && detail.automation.status === "PAUSED") {
          const approved = await confirm({ title: `Activate “${detail.automation.name}”?`,
            body: `Review revision ${detail.revision}: ${detail.automation.scheduleHuman}, timezone ${detail.reviewedSource.routine.timezone}, familiar ${detail.automation.familiars.join(", ")}, model ${detail.automation.model || "default"}. Instructions: ${detail.automation.prompt}`,
            confirmLabel: "Activate scheduled job" });
          if (approved) {
            const outcome = lifecycleCommandMessage(await sendLifecycle(createdId, "activate", detail.revision), "activate", detail.automation.name);
            if (outcome.ok) announce(`Created scheduled job '${detail.automation.name}' and activated it.`);
            else setError(`Created '${detail.automation.name}' paused. ${outcome.message}`);
          } else announce(`Created scheduled job '${input.name}', paused.`);
        } else {
          setError(`Created '${input.name}' paused. Coven's revision couldn't be read, so it wasn't resumed.`);
        }
      } else {
        announce(`Created scheduled job '${input.name}', paused.`);
      }
      await reloadAfterMutation();
      setSelectedCodex(result.automation); setSelectedItem(null);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Creation failed. Review the form and try again.");
    } finally {
      createInFlight.current = false;
      setCreateBusy(false);
    }
  }, [reloadAfterMutation, sendLifecycle, confirm]);

  // Ids whose delete is pending in the undo window — hidden everywhere until the
  // window lapses (committing the delete) or Undo restores them.
  const hiddenIds = useMemo(() => new Set(deletePending?.item ?? []), [deletePending]);
  // Normalized text filter applied to whichever tab is active (title/name).
  const q = query.trim().toLowerCase();

  const jobSearchRef = useRef<HTMLInputElement>(null);
  const resolvedFamiliars = useResolvedFamiliars(familiars);
  const familiarsById = useMemo(
    () => new Map(resolvedFamiliars.map((f) => [f.id, f])),
    [resolvedFamiliars],
  );
  const [storedFamiliarFilter, setStoredFamiliarFilter] = useSurfacePreference(surfacePreferenceSpecs.schedules.familiarFilter);
  const familiarFilter = useMemo(
    () => new Set(storedFamiliarFilter.split(",").map((value) => value.trim()).filter(Boolean)),
    [storedFamiliarFilter],
  );
  const updateFamiliarFilter = useCallback((next: Set<string>) => {
    setStoredFamiliarFilter([...next].sort().join(","));
  }, [setStoredFamiliarFilter]);

  // Everything that COUNTS crons reads this list, not `codexAutos`: a cron in
  // the undo window is hidden from its row, so it must be absent from the header
  // chips, the failing set and the carousel totals too. Otherwise deleting the
  // last failing cron leaves an enabled "1 failing" toggle that filters to
  // nothing. It is deliberately NOT narrowed by the familiar/search/failing
  // filters — these chips describe the surface, not the filter.
  const liveAutos = useMemo(() => codexAutos.filter((a) => !hiddenIds.has(a.id)), [codexAutos, hiddenIds]);

  // "Failing" means the newest run this app recorded ended in failure — the
  // header chip, its filter and the Active group's count all read this one set,
  // so they can never disagree. See cron-health.ts for why there is no "stale".
  const failingIds = useMemo(() => failingCronIds(liveAutos, lastRunById), [liveAutos, lastRunById]);
  const [failingOnly, setFailingOnly] = useState(false);
  // A filter with nothing left to match is a dead toggle: drop it the moment
  // the last failure clears, rather than showing an empty list with no cause.
  useEffect(() => {
    if (failingOnly && failingIds.size === 0) setFailingOnly(false);
  }, [failingOnly, failingIds.size]);

  const codexActive = useMemo(
    () =>
      codexAutos.filter(
        (a) => lifecycleOf(a.id).state === "active" && !hiddenIds.has(a.id) && automationMatchesFilter(a.familiars, familiarFilter) && (!failingOnly || failingIds.has(a.id)) && (!q || a.name.toLowerCase().includes(q)),
      ),
    [codexAutos, familiarFilter, failingIds, failingOnly, hiddenIds, lifecycleOf, q],
  );
  const codexPaused = useMemo(
    // A paused cron is off, not failing, so the failing filter hides the whole
    // Paused group rather than pretending none of them match.
    () =>
      failingOnly ? [] : codexAutos.filter(
        (a) => (lifecycleOf(a.id).state === "paused" || lifecycleOf(a.id).state === "disabled") && !hiddenIds.has(a.id) && automationMatchesFilter(a.familiars, familiarFilter) && (!q || a.name.toLowerCase().includes(q)),
      ),
    [codexAutos, familiarFilter, failingOnly, hiddenIds, lifecycleOf, q],
  );
  // Rows Coven has not confirmed a state for. They are listed apart rather
  // than filed under Active or Paused on the strength of the legacy mirror.
  const codexUnverified = useMemo(
    () =>
      failingOnly ? [] : codexAutos.filter(
        (a) => lifecycleOf(a.id).state === "unknown" && !hiddenIds.has(a.id) && automationMatchesFilter(a.familiars, familiarFilter) && (!q || a.name.toLowerCase().includes(q)),
      ),
    [codexAutos, familiarFilter, failingOnly, hiddenIds, lifecycleOf, q],
  );
  // Cron counts per familiar for the carousel cards — unfiltered, so the strip
  // keeps reporting the whole picture while a scope is active.
  const cronCountByFamiliar = useMemo(() => {
    const counts = new Map<string, number>();
    for (const auto of liveAutos) {
      for (const id of auto.familiars) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  }, [liveAutos]);

  // Inbox tab: the FULL feed (every kind). `inboxVisible` is the search-filtered
  // flat list — the selection universe, so "select all" always means "all
  // matches" while a filter is active. Groups re-shape per the group-by control.
  const inboxVisible = useMemo(
    () => items.filter((it) => !hiddenIds.has(it.id) && (!q || (it.title ?? "").toLowerCase().includes(q))),
    [items, hiddenIds, q],
  );
  const inboxFeed = useMemo(() => groupInboxFeed(inboxVisible), [inboxVisible]);
  const ritualWeek = useMemo(
    () => ritualNow ? buildRitualWeek(inboxVisible, ritualNow) : [],
    [inboxVisible, ritualNow],
  );
  const ritualAgenda = useMemo(() => ritualAgendaItems(inboxVisible), [inboxVisible]);
  const needsYouIds = useMemo(() => new Set(inboxFeed.needsYou.map((item) => item.id)), [inboxFeed.needsYou]);
  // Session-finished notifications are gathered into one group (#5873).
  const needs = useMemo(() => splitFinishedNeeds(inboxFeed.needsYou), [inboxFeed.needsYou]);
  const ritualLog = useMemo(
    () => ritualLogItems(inboxVisible).filter((item) => !needsYouIds.has(item.id)),
    [inboxVisible, needsYouIds],
  );
  const [inboxGroupBy, setInboxGroupBy] = useSurfacePreference(surfacePreferenceSpecs.schedules.groupBy);
  const updateInboxGroupBy = useCallback((next: InboxGroupBy) => {
    setInboxGroupBy(next);
  }, [setInboxGroupBy]);
  const inboxGroups = useMemo(
    () => buildInboxGroups(inboxVisible, inboxGroupBy, familiarLabel),
    [inboxVisible, inboxGroupBy, familiarLabel],
  );

  // Multi-select over exactly the visible (search-filtered) feed, so "Select
  // all" and per-group selection act on what's on screen — a live search term
  // makes the selection universe "every match".
  const inboxSelect = useMultiSelect(inboxVisible, (it) => it.id);
  const [inboxBulkBusy, setInboxBulkBusy] = useState(false);
  // Ephemeral (client-synthesized "eph:*") items have no server row — the
  // single-item PATCH/DELETE paths skip them, and bulk must too.
  const selectedInboxIds = () =>
    inboxSelect
      .selectedFrom(inboxVisible)
      .map((it) => it.id)
      .filter((id) => !id.startsWith("eph:"));

  /** One-write collective action over the current selection (POST /api/inbox/bulk). */
  const inboxBulkAct = async (action: "read" | "done" | "dismiss", pastTense: string) => {
    const ids = selectedInboxIds();
    if (ids.length === 0) { inboxSelect.exit(); return; }
    setInboxBulkBusy(true);
    try {
      const res = await fetch("/api/inbox/bulk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, ids }),
      });
      if (!res.ok) throw new Error(`http ${res.status}`);
      announce(`${pastTense} ${ids.length} item${ids.length === 1 ? "" : "s"}.`);
      await reloadAfterMutation();
    } catch (err) {
      setError(err instanceof Error ? err.message : "bulk action failed");
    } finally {
      setInboxBulkBusy(false);
      inboxSelect.exit();
    }
  };

  /** Dismiss every finished notification in one bulk request (#5873). */
  const [finishedBusy, setFinishedBusy] = useState(false);
  const dismissFinished = async (list: InboxItem[]) => {
    const ids = list.map((item) => item.id).filter((id) => !id.startsWith("eph:"));
    if (ids.length === 0) return;
    setFinishedBusy(true);
    try {
      const res = await fetch("/api/inbox/bulk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "dismiss", ids }),
      });
      if (!res.ok) throw new Error(`http ${res.status}`);
      announce(`Dismissed ${ids.length} finished chat${ids.length === 1 ? "" : "s"}.`);
      await reloadAfterMutation();
    } catch (err) {
      setError(err instanceof Error ? err.message : "dismiss failed");
    } finally {
      setFinishedBusy(false);
    }
  };

  /** Collective delete rides the shared undo toast, then ONE bulk request. */
  const inboxBulkDelete = () => {
    const ids = selectedInboxIds();
    if (ids.length === 0) { inboxSelect.exit(); return; }
    inboxSelect.exit();
    scheduleDelete(ids, `${ids.length} inbox item${ids.length === 1 ? "" : "s"}`, async () => {
      const idSet = new Set(ids);
      setItems((prev) => prev.filter((i) => !idSet.has(i.id)));
      try {
        const res = await fetch("/api/inbox/bulk", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "delete", ids }),
        });
        if (!res.ok) throw new Error(`http ${res.status}`);
      } catch (err) {
        setError(err instanceof Error ? err.message : "bulk delete failed");
      } finally { await reloadAfterMutation(); }
    });
  };
  const automationsEmpty = liveAutos.length === 0;
  const selectedAutomationId = selectedCodex?.id ?? null;
  const detailOpen = Boolean(selectedItem || selectedCodex);
  // The cron detail can grow from its side rail into the full page width —
  // the compact rail stays the default; expanding gives the form room to
  // breathe (summary tiles go 4-up, sections flow into two columns) and
  // hides the list until collapsed again. Reminder details keep the rail.
  const [detailExpanded, setDetailExpanded] = useState(false);
  const cronDetailExpanded = detailExpanded && Boolean(selectedCodex);
  // The "Routines" h1 sits in the list column. An open detail hides that
  // column below md and whenever a cron detail is expanded; otherwise the
  // title is on screen and the workspace shell drops its hidden h1 (#6781).
  const listColumnBesideDetail = useMediaQuery("(min-width: 48rem)");
  useOwnPageHeading(!detailOpen || (!cronDetailExpanded && listColumnBesideDetail));

  // At-a-glance operational summary for the header: how many automations are
  // live vs paused. Crons fire server-side, so they don't contribute a next-fire
  // timestamp in this narrowed Calendar/Crons surface.
  // Counted off the unfiltered set, not the visible rows: these chips describe
  // the surface, and a chip that shrank because you scoped to one familiar
  // would be reporting the filter back at you instead of the crons.
  const summary = useMemo(() => {
    return {
      active: liveAutos.filter((a) => lifecycleOf(a.id).state === "active").length,
      paused: liveAutos.filter((a) => lifecycleOf(a.id).state === "paused" || lifecycleOf(a.id).state === "disabled").length,
      failing: failingIds.size,
      soonest: undefined as string | undefined,
    };
  }, [liveAutos, failingIds.size, lifecycleOf]);

  // The card's view of the followed run, recomputed each render so the elapsed
  // readout stays honest without this component owning a timer of its own.
  const liveRun = liveRunFor
    ? liveRunView(newestRunFor(automationRuns, liveRunFor), Date.now())
    : null;

  // Poll only while the run is unsettled. A finished run needs no polling, and
  // an unfollowed one needs none either — this is the whole reason the card
  // tracks `settled` rather than just a phase.
  //
  // usePausablePoll rather than a raw interval: it stops while the tab is
  // hidden and refreshes on return, so a run card left open in a background
  // tab does not keep hitting /runs. `pausable-poll-discipline.test.ts` gates
  // exactly this, and it was right to — the raw version polled regardless of
  // visibility.
  usePausablePoll(
    () => { if (liveRunFor) void refreshRuns(liveRunFor); },
    2500,
    { enabled: Boolean(liveRunFor && liveRun && !liveRun.settled) },
  );

  useEffect(() => {
    // Migrate the retired Calendar tab once. Keep Routines usable on the next visit.
    if (storedActiveTab !== "calendar") return;
    setStoredActiveTab("overview");
    if (!routineTarget && !deepLinkTab && !focusItem) {
      window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "calendar" } }));
    }
  }, [storedActiveTab, setStoredActiveTab, routineTarget, deepLinkTab, focusItem]);

  const selectTab = (tab: AutomationTab) => {
    setActiveTab(tab);
    setQuery(""); // the filter is scoped to one tab at a time
    inboxSelect.exit(); // selection is an inbox-tab mode, never carried across
    // Clear any open detail on switch — the new tab may not host that type.
    setSelectedItem(null);
    setSelectedCodex(null);
  };
  // Preserve Back navigation between Overview and Scheduled jobs.
  const selectTabTracked = useTrackedSurfaceValue<AutomationTab>({
    id: "rituals:tab",
    value: activeTab,
    onRestore: selectTab,
  });

  useEffect(() => {
    if (!routineTarget || !initialLoadDone) return;
    setDeepLinkTab("crons");
    const routine = codexAutos.find(auto => auto.id === routineTarget.id);
    if (routine) {
      setSelectedCodex(routine);
      setSelectedItem(null);
    } else if (routineTarget.id) {
      if (loadError) return;
      setError("This scheduled routine is no longer available.");
    }
    onRoutineTargetHandled?.();
  }, [routineTarget, initialLoadDone, codexAutos, loadError, onRoutineTargetHandled]);

  const openCalendarDay = (day: RitualDay) => {
    window.sessionStorage.setItem("cave:calendar:pending-open-date", day.key);
    window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "calendar" } }));
  };

  const finishOverviewSwipe = (clientX: number) => {
    const start = overviewSwipeStartRef.current;
    overviewSwipeStartRef.current = null;
    if (start === null) return;
    const distance = clientX - start;
    if (distance <= -40) setOverviewPane("agenda");
    if (distance >= 40) setOverviewPane("log");
  };

  return (
    <ScheduleActionsContext.Provider
      value={{
        runAutomation: runCodexNow,
        lifecycleOf,
        inFlightOf: inFlight.view,
        togglePauseAutomation: toggleCodex,
        busyId,
      }}
    >
    <section className="flex h-full [background:var(--bg-base)]!">
      {/* ── Main list ──────────────────────────────────────────────────────── */}
      {/* @container on the wrapper, not just the panel: the header's status
          chips and search have to collapse against the width the LIST actually
          gets, which halves the moment a detail rail opens beside it. */}
      <div className={`@container ${detailOpen ? (cronDetailExpanded ? "hidden" : "hidden md:flex") : "flex"} flex-1 min-w-0 flex-col`}>
        <div className={`surface-compact-header rituals-overview__header${activeTab === "crons" ? " rituals-crons-header" : ""}`}>
          {activeTab === "crons" ? (
            <span aria-hidden className="rituals-crons-badge">
              <Icon name="ph:moon" width={15} aria-hidden />
            </span>
          ) : (
            <Icon name="ph:moon" width={15} className="rituals-overview__moon" aria-hidden />
          )}
          <h1 className="surface-compact-title">Routines</h1>
          <PageTabs
            items={RITUAL_TABS}
            value={activeTab}
            onChange={selectTabTracked}
            ariaLabel="Routines sections"
            idPrefix="automations"

            className="rituals-command-tabs"
          />
          {activeTab === "overview" ? (
            <p className="surface-compact-summary">{ritualWeekLabel(ritualWeek)}</p>
          ) : null}
          {activeTab === "crons" && initialLoadDone && summary.active + summary.paused > 0 && (
            /* Three chips, not a sentence: active and paused are readouts,
               failing is a real filter toggle. Below the header's own wrap
               point the two readouts drop and only the failing toggle stays —
               it is the one that costs something to miss. */
            <div className="rituals-crons-chips">
              <span className="rituals-crons-chip rituals-crons-chip--readout">
                <span aria-hidden className="rituals-crons-chip__dot" />
                {summary.active} active
              </span>
              {summary.paused > 0 && (
                <span className="rituals-crons-chip rituals-crons-chip--paused rituals-crons-chip--readout">
                  <span aria-hidden className="rituals-crons-chip__dot rituals-crons-chip__dot--paused" />
                  {summary.paused} paused
                </span>
              )}
              {summary.failing > 0 && (
                <button
                  type="button"
                  className="rituals-crons-chip rituals-crons-chip--failing focus-ring"
                  aria-pressed={failingOnly}
                  title={failingOnly ? "Show every cron" : "Show only failing crons"}
                  onClick={() => setFailingOnly((value) => !value)}
                >
                  <span aria-hidden className="rituals-crons-chip__triangle" />
                  {summary.failing} failing
                </button>
              )}
            </div>
          )}
          <div className="surface-compact-actions rituals-search-actions">
            {activeTab === "overview" ? (
              <SearchInput
                containerClassName="surface-compact-search"
                value={query}
                onValueChange={setQuery}
                onClear={() => setQuery("")}
                placeholder="Filter routines…"
                aria-label="Filter routines"
              />
            ) : null}
            {activeTab === "crons" ? (
              <SearchInput
                ref={jobSearchRef}
                containerClassName="surface-compact-search"
                value={query}
                onValueChange={setQuery}
                onClear={() => setQuery("")}
                placeholder="Filter jobs…"
                aria-label="Filter jobs"
              />
            ) : null}
            {activeTab === "overview" ? (
              <>
                <Button
                  ref={newBtnRef}
                  size="sm"
                  className="automation-create-chat-btn"
                  leadingIcon="ph:plus"
                  aria-expanded={newMenuOpen}
                  aria-haspopup="menu"
                  onClick={() => setNewMenuOpen((open) => !open)}
                >
                  New
                </Button>
                <Popover
                  open={newMenuOpen}
                  onOpenChange={setNewMenuOpen}
                  anchorRef={newBtnRef}
                  placement="bottom-end"
                  minWidth={190}
                  ariaLabel="Create routine"
                >
                  <PopoverBody role="menu" ariaLabel="Create routine">
                    <PopoverItem icon="ph:bell" disabled={!onNewReminder} onSelect={() => { setNewMenuOpen(false); onNewReminder?.(); }}>
                      New reminder
                    </PopoverItem>
                    <PopoverItem icon="ph:clock-countdown" onSelect={() => { setNewMenuOpen(false); setCreateOpen(true); }}>
                      New scheduled job
                    </PopoverItem>
                    {workflowBuilderEnabled && onBuildWorkflow ? (
                      <PopoverItem icon="ph:tree-structure" onSelect={() => { setNewMenuOpen(false); onBuildWorkflow(); }}>
                        Build a workflow with a familiar
                      </PopoverItem>
                    ) : null}
                  </PopoverBody>
                </Popover>
                <Button
                  ref={manageBtnRef}
                  size="sm"
                  variant="ghost"
                  aria-label="More Routines options"
                  aria-expanded={manageMenuOpen}
                  aria-haspopup="menu"
                  leadingIcon="ph:dots-three"
                  onClick={() => setManageMenuOpen((open) => !open)}
                />
                <Popover
                  open={manageMenuOpen}
                  onOpenChange={setManageMenuOpen}
                  anchorRef={manageBtnRef}
                  placement="bottom-end"
                  minWidth={220}
                  ariaLabel="Routines options"
                >
                  <PopoverBody role="menu" ariaLabel="Routines options">
                    <PopoverItem icon="ph:github-logo" onSelect={() => { setManageMenuOpen(false); void openSubscriptions(); }}>
                      Subscriptions
                    </PopoverItem>
                    {inboxVisible.length > 0 ? (
                      <PopoverItem icon="ph:check-square" onSelect={() => { setManageMenuOpen(false); inboxSelect.setSelectMode(true); }}>
                        Select routine items
                      </PopoverItem>
                    ) : null}
                    {INBOX_GROUP_BY_OPTIONS.map((option) => (
                      <PopoverItem
                        key={option.value}
                        checked={inboxGroupBy === option.value}
                        onSelect={() => { setManageMenuOpen(false); updateInboxGroupBy(option.value); }}
                      >
                        Group selection by {option.label.toLowerCase()}
                      </PopoverItem>
                    ))}
                  </PopoverBody>
                </Popover>
              </>
            ) : null}
            {activeTab === "crons" ? (
              <Button ref={newCronBtnRef} size="sm" variant="primary" className="automation-create-chat-btn" leadingIcon="ph:plus" onClick={() => setCreateOpen(true)}>
                New job
              </Button>
            ) : null}
            {notifications}
            <SurfaceFocusButton />
          </div>
        </div>
        {RITUAL_TABS.filter((tab) => tab.id !== activeTab).map((tab) => (
          <div
            key={tab.id}
            role="tabpanel"
            id={`automations-panel-${tab.id}`}
            aria-labelledby={`automations-tab-${tab.id}`}
            hidden
          />
        ))}

        {visibleError && (
          <div
            role="alert"
            className="mx-8 mt-3 mb-3 flex items-center gap-2 rounded-lg border border-[color-mix(in_oklch,var(--color-warning)_40%,transparent)] bg-[color-mix(in_oklch,var(--color-warning)_20%,transparent)] px-4 py-2 text-[length:var(--text-xs)] text-[var(--color-warning)]"
          >
            <Icon name="ph:warning-circle" width={13} className="shrink-0" />
            <span className="min-w-0 flex-1 truncate">{visibleError}</span>
            <button
              type="button"
              onClick={() => void load(true)}
              className="shrink-0 rounded px-1.5 py-0.5 font-medium hover:bg-[color-mix(in_oklch,var(--foreground)_10%,transparent)]"
            >
              Retry
            </button>
          </div>
        )}

        {/* List (or the Calendar surface when that tab is active) */}
        <div
          role="tabpanel"
          id={`automations-panel-${activeTab}`}
          aria-labelledby={`automations-tab-${activeTab}`}
          aria-label={activeTab === "overview" ? "Routines overview" : "Routines crons"}
          className={activeTab === "overview" ? "@container flex-1 overflow-y-auto rituals-overview" : "@container rituals-crons-panel flex-1 overflow-y-auto"}>
          {activeTab === "overview" && workflowBuilderEnabled && onBuildWorkflow ? <SavedWorkflows onOpen={onBuildWorkflow} familiars={familiars} /> : null}
          {!initialLoadDone ? (
            <div className="space-y-2 pt-2">
              {Array.from({ length: 5 }).map((_, index) => (
                <div
                  key={index}
                  className="ui-skeleton ui-skeleton--row [height:56px]!"
                />
              ))}
            </div>
          ) : activeTab === "overview" ? (
            inboxFeed.needsYou.length + inboxFeed.active.length + inboxFeed.resolved.length === 0 ? (
              q ? (
                <EmptyState
                  className="mt-12"
                  icon="ph:magnifying-glass"
                  headline={`No matches for “${query.trim()}”`}
                  subtitle="Try a different search term."
                />
              ) : (
                <EmptyState className="mt-12" icon="ph:moon" headline="All quiet"
                  subtitle="Reminders, events, and familiar activity will gather here."
                  actions={onNewReminder ? <Button leadingIcon="ph:plus" onClick={onNewReminder}>New reminder</Button> : undefined} />
              )
            ) : (
              <>
                {inboxSelect.selectMode ? (
                  <SelectionToolbar
                    allSelected={inboxSelect.allSelected(inboxVisible)}
                    count={inboxSelect.selectedCount}
                    onToggleSelectAll={() => inboxSelect.toggleSelectAll(inboxVisible)}
                    onCancel={() => inboxSelect.exit()}
                    selectAllLabel={
                      q
                        ? `Select all ${inboxVisible.length} match${inboxVisible.length === 1 ? "" : "es"}`
                        : "Select all"
                    }
                  >
                    <Button size="xs" variant="ghost" disabled={inboxBulkBusy || inboxSelect.selectedCount === 0}
                      onClick={() => void inboxBulkAct("read", "Marked read")} title="Stamp the selected items as read">
                      Read
                    </Button>
                    <Button size="xs" variant="ghost" disabled={inboxBulkBusy || inboxSelect.selectedCount === 0}
                      onClick={() => void inboxBulkAct("done", "Marked done")} title="Mark the selected items done">
                      Done
                    </Button>
                    <Button size="xs" variant="ghost" disabled={inboxBulkBusy || inboxSelect.selectedCount === 0}
                      onClick={() => void inboxBulkAct("dismiss", "Dismissed")} title="Dismiss the selected items">
                      Dismiss
                    </Button>
                    <Button size="xs" variant="danger" disabled={inboxBulkBusy || inboxSelect.selectedCount === 0}
                      onClick={inboxBulkDelete} title="Delete the selected items (undo window applies)">
                      Delete
                    </Button>
                  </SelectionToolbar>
                ) : null}
                {inboxSelect.selectMode ? (
                  <div className="rituals-overview__selection">
                    <InboxFeedList
                      groups={inboxGroups}
                      selectedId={selectedItem?.id ?? null}
                      selectMode
                      isSelected={inboxSelect.isSelected}
                      groupSelected={(group) => inboxSelect.allSelected(group.items)}
                      onToggleGroup={(group) => inboxSelect.toggleSelectAll(group.items)}
                      onToggle={inboxSelect.toggle}
                      familiarLabel={familiarLabel}
                      onSelect={openInboxItem}
                      onDone={(item) => void completeInboxItem(item)}
                      onSnooze={(item) => void snoozeInboxItem(item)}
                      onDismiss={(item) => void dismissInboxItem(item)}
                      onUnwatch={(item, repo) => void unwatchRepo(item, repo)}
                    />
                  </div>
                ) : (
                  <>
                    <section className="rituals-overview__events" aria-labelledby="rituals-events-heading">
                      <button data-disclosure-trigger="verb"
                        type="button"
                        className="rituals-overview__section-toggle focus-ring"
                        aria-label="Toggle events ribbon"
                        aria-expanded={eventsOpen}
                        onClick={() => setEventsOpen((open) => !open)}
                      >
                        <span id="rituals-events-heading">Events</span>

                        <span aria-hidden className="rituals-overview__fade-rule" />
                      </button>
                      {eventsOpen && ritualWeek.length > 0 ? (
                        <div className="rituals-overview__week" aria-label={ritualWeekLabel(ritualWeek)}>
                          {ritualWeek.map((day) => (
                            <button
                              type="button"
                              key={day.key}
                              className={`rituals-overview__day focus-ring${day.isToday ? " rituals-overview__day--today" : ""}`}
                              aria-label={`Open ${new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(day.date)} in calendar`}
                              aria-current={day.isToday ? "date" : undefined}
                              onClick={() => openCalendarDay(day)}
                            >
                              <span>{day.weekday}</span>
                              <strong>{day.day}</strong>
                              {day.hasItems ? <i aria-hidden /> : null}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </section>

                    {inboxFeed.needsYou.length > 0 ? (
                      <section className="rituals-overview__needs" aria-labelledby="rituals-needs-heading">
                        <h2 id="rituals-needs-heading">Needs you · {needs.asks.length}</h2>
                        <ul>
                          {needs.asks.map((item) => (
                            <RitualNeedsRow
                              key={item.id}
                              item={item}
                              familiarLabel={familiarLabel}
                              onSelect={openInboxItem}
                              onDone={(next) => void completeInboxItem(next)}
                              onSnooze={(next) => void snoozeInboxItem(next)}
                              onDismiss={(next) => void dismissInboxItem(next)}
                              onUnwatch={(next, repo) => void unwatchRepo(next, repo)}
                            />
                          ))}
                          <RitualFinishedGroup
                            items={needs.finished}
                            familiarLabel={familiarLabel}
                            busy={finishedBusy}
                            onSelect={openInboxItem}
                            onDismiss={(next) => void dismissInboxItem(next)}
                            onDismissAll={(list) => void dismissFinished(list)}
                          />
                        </ul>
                      </section>
                    ) : null}

                    <section className="rituals-overview__lower" aria-label="Routine activity">
                      <div className="rituals-overview__pane-nav">
                        <button type="button" className="focus-ring" aria-label="Show routine log"
                          aria-pressed={overviewPane === "log"} onClick={() => setOverviewPane("log")}>
                          Log · {ritualLog.length}
                        </button>
                        <button type="button" className="focus-ring" aria-label="Show agenda thread"
                          aria-pressed={overviewPane === "agenda"} onClick={() => setOverviewPane("agenda")}>
                          Agenda thread
                        </button>
                        <span />
                        <button type="button" className="focus-ring" aria-label="Show previous routine pane"
                          onClick={() => setOverviewPane("log")} disabled={overviewPane === "log"}>
                          <Icon name="ph:caret-left" width={13} aria-hidden />
                        </button>
                        <button type="button" className="focus-ring" aria-label="Show next routine pane"
                          onClick={() => setOverviewPane("agenda")} disabled={overviewPane === "agenda"}>
                          <Icon name="ph:caret-right" width={13} aria-hidden />
                        </button>
                      </div>
                      <div
                        className="rituals-overview__pane"
                        onPointerDown={(event) => { overviewSwipeStartRef.current = event.clientX; }}
                        onPointerUp={(event) => finishOverviewSwipe(event.clientX)}
                        onPointerCancel={() => { overviewSwipeStartRef.current = null; }}
                      >
                        {overviewPane === "log" ? (
                          <div className="rituals-overview__log">
                            {ritualLog.length > 0 ? ritualLog.map((item) => (
                              <RitualItemRow key={item.id} item={item} familiarLabel={familiarLabel} timeMode="log"
                                onSelect={openInboxItem} />
                            )) : <p className="rituals-overview__empty">No quiet activity yet.</p>}
                          </div>
                        ) : (
                          <RitualAgendaThread items={ritualAgenda} familiarLabel={familiarLabel}
                            onSelect={openInboxItem} />
                        )}
                      </div>
                    </section>
                  </>
                )}
              </>
            )
          ) : activeTab === "crons" && automationsEmpty ? (
            <EmptyState
              className="mt-12"
              icon="ph:clock-countdown"
              headline="No scheduled jobs"
              subtitle="Create a job to run a familiar on a schedule."
              actions={<Button leadingIcon="ph:plus" onClick={() => setCreateOpen(true)}>New scheduled job</Button>}
            />
          ) : (
            <>
              {resolvedFamiliars.length > 0 && (
                <FamiliarCarousel
                  familiars={resolvedFamiliars}
                  selected={familiarFilter}
                  onChange={updateFamiliarFilter}
                  countById={cronCountByFamiliar}
                  totalCount={liveAutos.length}
                />
              )}
              <AutomationsPanel
                active={codexActive}
                paused={codexPaused}
                unverified={codexUnverified}
                inFlightNote={inFlightNote(inFlight.cache, inFlight.now, (iso) => formatTimestamp(iso, readDateTimePrefs()))}
                // Scoped to the rows actually rendered, unlike the header chip:
                // "Active · 1  3 failing" would be counting failures that a
                // familiar scope has already hidden. Suppressed entirely while
                // the failing filter is on, where every visible row is failing
                // and repeating the count says nothing.
                failingCount={failingOnly ? 0 : codexActive.filter((a) => failingIds.has(a.id)).length}
                selectedId={selectedAutomationId}
                familiarsById={familiarsById}
                lastRunById={lastRunById}
                onSelect={(auto) => { setSelectedCodex(auto); setSelectedItem(null); }}
              />
              {codexActive.length === 0 && codexPaused.length === 0 && codexUnverified.length === 0 && (
                <EmptyState
                  icon="ph:magnifying-glass"
                  headline={q ? `No matches for “${query.trim()}”` : "No jobs match these filters"}
                  actions={<Button size="sm" onClick={() => {
                    setQuery("");
                    setFailingOnly(false);
                    updateFamiliarFilter(new Set());
                    jobSearchRef.current?.focus();
                  }}>Clear filters</Button>}
                />
              )}
            </>
          )}
        </div>
      </div>

      {/* ── Detail panel ───────────────────────────────────────────────────── */}
      {detailOpen && (
        <div
          className={[(cronDetailExpanded
              ? "w-full min-w-0 flex-1 overflow-hidden"
              : "w-full min-w-0 shrink-0 overflow-hidden md:w-[380px] md:max-w-[42vw]"), "[border-left:1px_solid_var(--border-hairline)]!"].filter(Boolean).join(" ")}
        >
          {selectedItem && (
            <DetailPanel
              item={selectedItem}
              familiarLabel={familiarLabel}
              busyId={busyId}
              onClose={() => setSelectedItem(null)}
              runNow={runNow}
              togglePaused={togglePaused}
              stopRecurrence={stopRecurrence}
              removeItem={removeItem}
              onEdit={onEdit}
              onOpenLink={onOpenLink}
              onDone={completeInboxItem}
              onReopen={reopenInboxItem}
              onSnooze10={(next) => snoozeItemFor(next, 10, "10 minutes")}
              onSnooze60={(next) => snoozeItemFor(next, 60, "1 hour")}
              onSnoozeTomorrow={snoozeItemUntilTomorrow}
              onCancelSnooze={cancelSnoozeItem}
              onToggleMute={toggleMuteItem}
              onToggleRead={(next) => void toggleReadItem(next)}
            />
          )}
          {selectedCodex && (
            <CodexDetailPanel
              auto={selectedCodex}
              lifecycle={lifecycleOf(selectedCodex.id)}
              busy={busyId === selectedCodex.id}
              expanded={cronDetailExpanded}
              onToggleExpanded={() => setDetailExpanded((v) => !v)}
              onClose={() => { setSelectedCodex(null); setDetailExpanded(false); }}
              onToggle={toggleCodex}
              onSave={saveCodex}
              onDelete={deleteCodex}
              onRun={runCodexNow}
              runs={automationRuns}
              formResetKey={formResetKey}
              inFlightKey={JSON.stringify(inFlight.view(selectedCodex.id).entry)}
              conflict={conflict?.id === selectedCodex.id ? conflict.rebase : null}
              onConflictSaveMine={conflictSaveMine}
              onConflictUseTheirs={conflictUseTheirs}
              onConflictKeepEditing={() => setConflict(null)}
              onCanonicalChange={() => void lifecycle.refresh()}
            />
          )}
        </div>
      )}

      {/* ── Create automation dialog ───────────────────────────────────────── */}
      {createOpen && (
        <AutomationCreateDialog
          busy={createBusy}
          error={createError}
          resolvedFamiliars={resolvedFamiliars}
          onClose={() => { setCreateOpen(false); focusHeaderAction(); }}
          onCreate={(i) => void createCodex(i)}
        />
      )}

      {/* ── GitHub subscriptions manager (Inbox tab) ───────────────────────── */}
      {subsOpen && (
        <GithubSubscriptionsModal
          hasPat={subsHasPat}
          onConnectPat={() => {
            setSubsOpen(false);
            navigateToMode("github");
          }}
          onClose={() => setSubsOpen(false)}
        />
      )}

      {liveRun ? (
        <LiveRunCard
          view={liveRun}
          onDismiss={() => setLiveRunFor(null)}
          onOpenCron={() => {
            const auto = codexAutos.find((a) => a.id === liveRun.automationId);
            if (auto) { selectTab("crons"); setSelectedCodex(auto); setSelectedItem(null); }
          }}
        />
      ) : null}

      {deletePending ? (
        <UndoToast
          key={deletePending.id}
          message={`Deleted ${deletePending.label}`}
          undoAriaLabel="Undo delete"
          onUndo={() => { announce(`Restored ${deletePending.label}.`); undoDelete(); }}
          onDismiss={commitDelete}
        />
      ) : null}
    </section>
    </ScheduleActionsContext.Provider>
  );
}
