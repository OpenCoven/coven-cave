"use client";

import { readStoredValue, writeStoredValue } from "@/lib/local-json-storage";
import { disclosureCount, Disclosure, DisclosureSection } from "@/components/ui/disclosure";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAnnouncer } from "@/components/ui/live-region";
import { Button } from "@/components/ui/button";
import { Icon } from "@/lib/icon";
import {
  toolFooterStatusText,
  toolStatusText,
  type LatestCheckDisplay,
} from "@/lib/opencoven-tools-status-display";
import { useShellBanners } from "@/lib/shell-banners";
import { usePausablePoll } from "@/lib/use-pausable-poll";
import { buildSafeToolDiagnostics } from "@/lib/about-diagnostics";
import {
  openCovenToolActionLabel,
  openCovenToolPresentation,
  type OpenCovenToolAction,
  type OpenCovenToolState,
} from "@/lib/opencoven-tools-state";
import { relativeTime } from "@/lib/relative-time";
import { createOpenCovenInstallJobObserver } from "@/lib/opencoven-install-job-observer";
import { whenStartupSettled } from "@/lib/startup-gate";

export type InstallTarget = "coven-cli";

export type ToolStatus = {
  id: InstallTarget;
  label: string;
  packageName: string;
  binary: string;
  installed: boolean;
  path: string | null;
  executablePath: string | null;
  current: string | null;
  latest: string | null;
  latestCheck: LatestCheckDisplay;
  outdated: boolean;
  compatible: boolean;
  state: OpenCovenToolState;
  packageVerified: boolean;
  executableVerified: boolean;
  packagePath: string | null;
  discoveryError: "lookup-failed" | "version-probe-failed" | "version-probe-timeout" | "launcher-unreadable" | null;
  minimumVersion: string;
  installCommand: string | null;
  checkedAt: string;
};

type InstallVerification = {
  executablePath?: string | null;
  path: string | null;
  current: string | null;
  latest: string | null;
  packageVerified: boolean;
  compatible: boolean;
  latestSatisfied: boolean | null;
  ok: boolean;
  error?: string;
};

export type InstallJobView = {
  status: "running" | "done";
  elapsedMs: number;
  tail: string;
  ok?: boolean;
  verification?: InstallVerification;
  error?: string;
  daemon?: {
    wasRunning: boolean;
    supervised?: boolean;
    phase:
      | "checking"
      | "not-running"
      | "stopping"
      | "stopped"
      | "supervised"
      | "stop-failed"
      | "installing"
      | "restarting"
      | "healthy"
      | "recovery-failed";
    health: "running" | "stopped" | "unknown";
    detail?: string;
  };
  action?: OpenCovenToolAction;
};

export type InstallResult = {
  ok: boolean;
  detail: string;
  tail?: string;
  /** Coven itself didn't come back, which a version check can't clear. */
  daemonFailed?: boolean;
};

type NpmLaneState = {
  target: string;
  label: string;
};

export type OpenCovenToolsDiagnosticsSnapshot = {
  tools: ToolStatus[];
  checking: boolean;
  error: string | null;
  lastSuccessfulCheckedAt: string | null;
  installJobs: Partial<Record<InstallTarget, InstallJobView>>;
  installResults: Partial<Record<InstallTarget, InstallResult>>;
};

const SIDECAR_TOKEN_STORAGE_KEY = "coven-cave:sidecar-auth-token";
const TOOL_UPDATE_BANNER_ID = "opencoven-tools-update";
const TOOL_UPDATE_RECHECK_EVENT = "coven-cave:opencoven-tools-status-changed";
const TOOL_DISMISS_KEY = (tools: ToolStatus[]) =>
  `coven-cave:tool-update:dismissed:${tools
    .map((tool) => `${tool.id}:${tool.latest ?? tool.current ?? tool.minimumVersion}`)
    .sort()
    .join("|")}`;

function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return minutes > 0 ? `${minutes}m ${rest}s` : `${rest}s`;
}

function daemonLifecycleText(daemon: NonNullable<InstallJobView["daemon"]>): string {
  switch (daemon.phase) {
    case "checking":
      return "Checking local daemon health";
    case "not-running":
      return daemon.health === "stopped"
        ? "Local daemon was already stopped; it will remain stopped"
        : "Local daemon state was unavailable; Cave will not start it automatically";
    case "stopping":
      return "Stopping local daemon before the CLI update";
    case "stopped":
      return "Local daemon stopped; preparing the CLI update";
    case "supervised":
      return "Local daemon is supervised and restarted itself; it will relaunch on the updated CLI";
    case "stop-failed":
      return "Local daemon is still running; update was not started";
    case "installing":
      return daemon.supervised
        ? "Updating CLI; the supervised daemon will relaunch afterward"
        : "Updating CLI; local daemon will restart afterward";
    case "restarting":
      return "Refreshing CLI environment and restarting local daemon";
    case "healthy":
      return "Local daemon restarted and healthy";
    case "recovery-failed":
      return "Local daemon recovery failed";
  }
}

function successfulInstallDetail(
  target: InstallTarget,
  job: InstallJobView,
  result = "updated",
): string {
  if (target !== "coven-cli" || !job.daemon) return result;
  if (job.daemon.phase === "healthy") return `${result}; local daemon restarted and healthy`;
  if (job.daemon.phase === "not-running") return `${result}; local daemon remained stopped`;
  return `${result}; daemon health: ${job.daemon.health}`;
}

function isInstallTarget(id: string): id is InstallTarget {
  return id === "coven-cli";
}

function toolNeedsCompatibilityUpdate(tool: ToolStatus): boolean {
  // A read that ran out of time doesn't show that anything needs updating (#7282).
  if (tool.discoveryError === "version-probe-timeout") return false;
  return tool.installed && (!tool.packageVerified || !tool.current || !tool.compatible);
}

function toolCompatibilityText(tool: ToolStatus): string | null {
  if (!tool.installed) return null;
  if (!tool.packageVerified) return `Expected ${tool.packageName}`;
  if (tool.discoveryError === "version-probe-timeout") return null;
  if (!tool.current) return "Version probe failed";
  if (!toolNeedsCompatibilityUpdate(tool)) return null;
  return `Requires >= ${tool.minimumVersion}`;
}

function daemonNeedsAttention(job: InstallJobView | undefined): boolean {
  return job?.daemon?.phase === "recovery-failed" || job?.daemon?.phase === "stop-failed";
}

function installResultFromCompletion(
  target: InstallTarget,
  job: InstallJobView,
  rechecked: ToolStatus | undefined,
): InstallResult {
  if (!job.ok) {
    // The installer can report an error after the update took effect. The
    // fresh check decides, unless Coven itself didn't come back (#7282).
    if (rechecked?.state === "current" && !daemonNeedsAttention(job)) {
      return { ok: true, detail: `Up to date at ${rechecked.current}` };
    }
    return {
      ok: false,
      detail: job.error ?? "update failed",
      tail: job.tail,
      daemonFailed: daemonNeedsAttention(job),
    };
  }
  const verification = job.verification;
  if (!verification || !verification.ok) {
    return { ok: false, detail: verification?.error ?? "post-install verification failed" };
  }
  if (!rechecked || rechecked.latestCheck.status !== "verified") {
    return {
      ok: false,
      detail: "Post-install recheck could not verify npm latest. Check the network or registry, then retry.",
    };
  }
  // `where` on Windows can report the same executable with different casing
  // or slash direction than the verification probe; normalize before
  // comparing so a cosmetic path difference doesn't fail the recheck.
  const normalizePath = (value: string | null | undefined) => {
    if (!value) return null;
    const looksWindows = /[A-Za-z]:\\/.test(value) || value.includes("\\");
    const normalized = value.replace(/\//g, "\\");
    return looksWindows ? normalized.toLowerCase() : value;
  };
  const consistent =
    (normalizePath(rechecked.path) === normalizePath(verification.path) ||
      (Boolean(verification.executablePath) && normalizePath(rechecked.executablePath) === normalizePath(verification.executablePath))) &&
    rechecked.current === verification.current &&
    rechecked.latest === verification.latest &&
    rechecked.packageVerified &&
    rechecked.compatible &&
    !rechecked.outdated;
  if (!consistent) {
    const current = rechecked.current ? ` (${rechecked.current})` : "";
    return {
      ok: false,
      detail: `Post-install recheck now resolves a different executable${current}. Retry after fixing PATH precedence.`,
    };
  }
  return {
    ok: true,
    detail: successfulInstallDetail(target, job, `Verified ${verification.current}`),
  };
}

function dismissedToolBanner(tools: ToolStatus[]): boolean {
  return readStoredValue(TOOL_DISMISS_KEY(tools)) === "1";
}

function dismissToolBanner(tools: ToolStatus[]): void {
  writeStoredValue(TOOL_DISMISS_KEY(tools), "1");
}

function buildDiagnosticsText({
  tools,
  checking,
  error,
  lastSuccessfulCheckedAt,
  installJobs,
  installResults,
  href,
  sidecarTokenPresent,
  tauriInternalsPresent,
}: {
  tools: ToolStatus[];
  checking: boolean;
  error: string | null;
  lastSuccessfulCheckedAt: string | null;
  installJobs: Partial<Record<InstallTarget, InstallJobView>>;
  installResults: Partial<Record<InstallTarget, InstallResult>>;
  href: string;
  sidecarTokenPresent: boolean;
  tauriInternalsPresent: boolean;
}): string {
  return buildSafeToolDiagnostics({
    tools,
    checking,
    error,
    lastSuccessfulCheckedAt,
    installJobs,
    installResults,
    href,
    sidecarTokenPresent,
    tauriInternalsPresent,
  });
}

export function OpenCovenToolsBannerTrigger() {
  const { pushBanner, dismissBanner } = useShellBanners();

  useEffect(() => {
    let cancelled = false;
    const refreshBanner = () => {
      void fetch("/api/onboarding/update", { cache: "no-store" })
        .then(async (res) => {
          if (!res.ok) return null;
          return (await res.json()) as { ok?: boolean; tools?: ToolStatus[] };
        })
        .then((json) => {
          if (cancelled || !json?.ok) return;
          const tools = (json.tools ?? []).filter((tool) => isInstallTarget(tool.id));
          const incompatibleTools = tools.filter(toolNeedsCompatibilityUpdate);
          const outdatedTools = tools
            // CLI update details and the explicit action live in Settings →
            // About. Do not duplicate an ordinary availability notice in the
            // chat header; compatibility failures remain banner-worthy.
            .filter((tool) => tool.id !== "coven-cli" && tool.compatible && tool.outdated);
          const bannerTools = incompatibleTools.length > 0 ? incompatibleTools : outdatedTools;
          if (bannerTools.length === 0) {
            dismissBanner(TOOL_UPDATE_BANNER_ID);
            return;
          }
          if (dismissedToolBanner(bannerTools)) return;
          const label = bannerTools.map((tool) => tool.label).join(", ");
          const detail =
            incompatibleTools.length > 0
              ? `${label} must be updated for this Cave build.`
              : `New ${label} release available.`;
          pushBanner({
            id: TOOL_UPDATE_BANNER_ID,
            severity: incompatibleTools.length > 0 ? "warning" : "info",
            title: detail,
            cta: {
              label: "Review tools",
              onClick: () => {
                window.location.assign("/settings#about");
              },
            },
            onDismiss: () => dismissToolBanner(bannerTools),
          });
        })
        .catch(() => {
          /* Update checks are best-effort. */
        });
    };
    // Not needed until it is on screen: wait out app load (#5649).
    void whenStartupSettled().then(() => {
      if (!cancelled) refreshBanner();
    });
    window.addEventListener(TOOL_UPDATE_RECHECK_EVENT, refreshBanner);
    return () => {
      cancelled = true;
      window.removeEventListener(TOOL_UPDATE_RECHECK_EVENT, refreshBanner);
      dismissBanner(TOOL_UPDATE_BANNER_ID);
    };
  }, [pushBanner, dismissBanner]);

  return null;
}

export function OpenCovenToolsUpdate({
  showDiagnosticsAction = true,
  onSnapshotChange,
}: {
  showDiagnosticsAction?: boolean;
  onSnapshotChange?: (snapshot: OpenCovenToolsDiagnosticsSnapshot) => void;
} = {}) {
  const { dismissBanner } = useShellBanners();
  const [tools, setTools] = useState<ToolStatus[]>([]);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [lastSuccessfulCheckedAt, setLastSuccessfulCheckedAt] = useState<string | null>(null);
  const [lastCheckError, setLastCheckError] = useState<string | null>(null);
  const [diagnosticsStatus, setDiagnosticsStatus] = useState<
    "idle" | "copied" | "failed"
  >("idle");
  const { announce } = useAnnouncer();
  const startingRef = useRef(false);
  const [starting, setStarting] = useState(false);
  const [copiedCommand, setCopiedCommand] = useState<InstallTarget | null>(null);
  const [installJobs, setInstallJobs] = useState<
    Partial<Record<InstallTarget, InstallJobView>>
  >({});
  const [installResults, setInstallResults] = useState<
    Partial<Record<InstallTarget, InstallResult>>
  >({});
  const [npmLane, setNpmLane] = useState<NpmLaneState | null>(null);
  const mounted = useRef(true);
  const installObserver = useRef<ReturnType<typeof createOpenCovenInstallJobObserver> | null>(null);

  const load = useCallback(async (force = false): Promise<ToolStatus[] | null> => {
    setChecking(true);
    setError(null);
    try {
      const res = await fetch("/api/onboarding/update", {
        method: force ? "POST" : "GET",
        cache: "no-store",
      });
      const json = (await res.json()) as {
        ok?: boolean;
        tools?: ToolStatus[];
        checkedAt?: string | null;
        stale?: boolean;
        error?: string | null;
      };
      if (!res.ok || json.ok === false) {
        throw new Error(json.error ?? "tool check failed");
      }
      const nextTools = (json.tools ?? []).filter((tool) => isInstallTarget(tool.id));
      if (mounted.current) {
        setTools(nextTools);
        // An old error must not sit beside a newer "Up to date" (#7282).
        setInstallResults((prev) => {
          const settled = nextTools.filter((tool) => {
            const result = prev[tool.id];
            return tool.state === "current" && result?.ok === false && !result.daemonFailed;
          });
          if (settled.length === 0) return prev;
          const next = { ...prev };
          for (const tool of settled) delete next[tool.id];
          return next;
        });
        setStale(Boolean(json.stale));
        setLastSuccessfulCheckedAt(json.checkedAt ?? nextTools[0]?.checkedAt ?? null);
        setLastCheckError(json.error ?? null);
        setError(json.error ?? null);
        if (!nextTools.some((tool) => tool.outdated || toolNeedsCompatibilityUpdate(tool))) {
          dismissBanner(TOOL_UPDATE_BANNER_ID);
        }
      }
      return nextTools;
    } catch (err) {
      if (mounted.current) {
        const message = err instanceof Error ? err.message : "tool check failed";
        setError(message);
        setLastCheckError(message);
        // A failed refresh cannot leave prior rows looking fresh.
        setStale(true);
      }
      return null;
    } finally {
      if (mounted.current) setChecking(false);
    }
  }, [dismissBanner]);

  useEffect(() => {
    mounted.current = true;
    void load();
    const observer = createOpenCovenInstallJobObserver({
      fetchLane: async () => {
        const res = await fetch("/api/onboarding/install", { cache: "no-store" });
        if (!res.ok) return null;
        return res.json();
      },
      fetchJob: async (target) => {
        const res = await fetch(
          `/api/onboarding/install?target=${encodeURIComponent(target)}`,
          { cache: "no-store" },
        );
        if (!res.ok) return null;
        return res.json();
      },
      onLane: setNpmLane,
      onJob: (target, job) => {
        setInstallJobs((prev) => {
          const next = { ...prev };
          if (job) next[target] = { ...job, action: prev[target]?.action } as InstallJobView;
          else delete next[target];
          return next;
        });
      },
      onTerminal: async (target, job) => {
        const completed = job as InstallJobView;
        const refreshed = await load(true);
        if (!mounted.current) return;
        const result = installResultFromCompletion(
          target,
          completed,
          refreshed?.find((tool) => tool.id === target),
        );
        setInstallResults((prev) => ({ ...prev, [target]: result }));
        if (result.ok && refreshed) {
          window.dispatchEvent(new Event(TOOL_UPDATE_RECHECK_EVENT));
        }
      },
      // If a completed job aged out or another client cleared the lane, do
      // not leave a retained row presenting old status indefinitely.
      onLaneCleared: async () => {
        await load();
      },
      // usePausablePoll below owns the polling cadence (cave-e794): the
      // observer must not self-schedule — its default interval would fetch
      // every 2s even from hidden windows, the exact drip the shared hook
      // exists to prevent. start() still fires the immediate first tick.
      schedule: () => null,
      unschedule: () => {},
    });
    installObserver.current = observer;
    observer.start();
    return () => {
      mounted.current = false;
      observer.stop();
      if (installObserver.current === observer) installObserver.current = null;
    };
  }, [load]);

  // Shared npm lane + observed install jobs: one observer tick reads the lane
  // (so an install started by any OTHER surface — onboarding, capabilities —
  // shows here too) and polls observed jobs through completion. usePausablePoll
  // (cave-e794) drives the tick: it pauses while hidden and refreshes instantly
  // on return, so the always-mounted surface never polls from a hidden window.
  const refreshNpmLane = useCallback(() => {
    void installObserver.current?.pollNow();
  }, []);
  usePausablePoll(() => void refreshNpmLane(), 2000);

  useEffect(() => {
    onSnapshotChange?.({
      tools,
      checking,
      error,
      lastSuccessfulCheckedAt,
      installJobs,
      installResults,
    });
  }, [
    checking,
    error,
    installJobs,
    installResults,
    lastSuccessfulCheckedAt,
    onSnapshotChange,
    tools,
  ]);

  const updateTool = async (target: InstallTarget, action: OpenCovenToolAction) => {
    if (startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    setError(null);
    setInstallResults((prev) => {
      const next = { ...prev };
      delete next[target];
      return next;
    });
    try {
      const res = await fetch("/api/onboarding/install", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ target, confirmInstall: true, updateCli: true }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        status?: string;
        elapsedMs?: number;
        tail?: string;
        npmMissing?: boolean;
        hint?: string;
        error?: string;
        npmBusy?: boolean;
        npmBusyTarget?: string | null;
        npmBusyLabel?: string | null;
      };
      if (json.npmBusy && json.npmBusyTarget) {
        // Re-read through the observer so only its fixed allowlist can become
        // a displayed lane owner or a target-specific job request.
        void installObserver.current?.pollNow();
      }
      if (!res.ok || json.npmMissing) {
        setInstallResults((prev) => ({
          ...prev,
          [target]: {
            ok: false,
            detail:
              json.hint ??
              json.error ??
              "update failed to start",
          },
        }));
        return;
      }
      if (json.status === "current") {
        await load(true);
        announce("Coven CLI is up to date.");
        return;
      }
      setInstallJobs((prev) => ({
        ...prev,
        [target]:
          json.status === "running" && typeof json.elapsedMs === "number"
            ? {
                status: "running",
                elapsedMs: json.elapsedMs,
                tail: json.tail ?? "",
                action,
              }
            : { status: "running", elapsedMs: 0, tail: "", action },
      }));
      installObserver.current?.observe(target);
      void installObserver.current?.pollNow();
    } catch (err) {
      setInstallResults((prev) => ({
        ...prev,
        [target]: {
          ok: false,
          detail: err instanceof Error ? err.message : "update failed",
        },
      }));
    } finally {
      startingRef.current = false;
      if (mounted.current) setStarting(false);
    }
  };

  const copyCommand = async (tool: ToolStatus) => {
    if (!tool.installCommand) return;
    try {
      await navigator.clipboard.writeText(tool.installCommand);
      setCopiedCommand(tool.id);
      window.setTimeout(() => setCopiedCommand(null), 1800);
    } catch {
      setInstallResults((prev) => ({
        ...prev,
        [tool.id]: { ok: false, detail: "command copy failed" },
      }));
    }
  };

  const copyDiagnostics = async () => {
    try {
      const text = buildDiagnosticsText({
        tools,
        checking,
        error,
        lastSuccessfulCheckedAt,
        installJobs,
        installResults,
        href: window.location.href,
        sidecarTokenPresent: Boolean(
          window.sessionStorage.getItem(SIDECAR_TOKEN_STORAGE_KEY),
        ),
        tauriInternalsPresent: "__TAURI_INTERNALS__" in window,
      });
      await navigator.clipboard.writeText(text);
      setDiagnosticsStatus("copied");
      window.setTimeout(() => setDiagnosticsStatus("idle"), 1800);
    } catch {
      setDiagnosticsStatus("failed");
      window.setTimeout(() => setDiagnosticsStatus("idle"), 1800);
    }
  };

  const toolActionBtn =
    "settings-tool-action gap-1.5 rounded-[var(--radius-control)] text-[length:var(--text-xs)]";
  const accentBtn =
    `${toolActionBtn} settings-tool-action--primary cave-action-primary px-3 font-semibold disabled:opacity-50`;
  const ghostBtn =
    `${toolActionBtn} border border-[var(--border-hairline)] px-2.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]`;
  const showToolFooter = checking || error || stale || showDiagnosticsAction || tools.length === 0 ||
    tools.some((tool) => tool.latestCheck.status !== "verified" || tool.discoveryError);
  const footerStatusText =
    diagnosticsStatus === "copied"
      ? "Diagnostics copied"
      : diagnosticsStatus === "failed"
        ? "Diagnostics copy failed"
        : checking
          ? lastSuccessfulCheckedAt
            ? `Checking tools — last known ${relativeTime(lastSuccessfulCheckedAt)}`
            : "Checking tools…"
          : lastCheckError
            ? lastSuccessfulCheckedAt
              ? `Stale data from ${relativeTime(lastSuccessfulCheckedAt)} — check failed: ${lastCheckError}`
              : `Couldn't check tools: ${lastCheckError}`
            : toolFooterStatusText({ tools, checking, error, stale });

  return (
    <>
      {npmLane ? (
        <p
          role="status"
          className="px-4 pt-3 text-[length:var(--text-xs)] text-[var(--text-secondary)]"
        >
          {npmLane.label} is updating the shared global npm directory. Other npm updates are disabled until it finishes.
        </p>
      ) : null}
      {tools.map((tool) => {
        const presentation = openCovenToolPresentation(tool);
        const stateStatusText =
          presentation.state === "current" || presentation.state === "latest-unknown"
            ? toolStatusText(tool, stale)
            : presentation.statusText;
        const job = installJobs[tool.id];
        const busy = job?.status === "running";
        const updatingElsewhere = !busy && npmLane?.target === tool.id;
        const blockedByGlobalNpm = Boolean(npmLane && npmLane.target !== tool.id);
        const result = installResults[tool.id];
        const daemon = job?.daemon;
        return (
          <div
            key={tool.id}
            data-tool-state={presentation.state}
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
          >
            <div className="min-w-0">
              <p className="text-[length:var(--text-sm)] text-[var(--text-secondary)]">{tool.label}</p>
              <p className="truncate font-mono text-[length:var(--text-xs)] text-[var(--text-muted)]">
                {presentation.versionText}
              </p>
              <p className="mt-1 text-[length:var(--text-xs)] text-[var(--text-muted)]">
                {stateStatusText}
              </p>
              {toolCompatibilityText(tool) ? (
                <p className="mt-1 text-[length:var(--text-xs)] text-[var(--color-warning)]">
                  {toolCompatibilityText(tool)}
                </p>
              ) : null}
              {result ? (
                <p
                  aria-live="polite"
                  className={`mt-1 text-[length:var(--text-xs)] ${
                    result.ok ? "text-[var(--color-success)]" : "text-[var(--color-danger)]"
                  }`}
                >
                  {result.detail}
                </p>
              ) : null}
              {daemon && !busy && !result?.ok ? (
                <p
                  className={`mt-1 text-[length:var(--text-xs)] ${
                    daemon.health === "running"
                      ? "text-[var(--color-success)]"
                      : daemon.phase === "recovery-failed" || daemon.phase === "stop-failed"
                        ? "text-[var(--color-danger)]"
                        : "text-[var(--text-muted)]"
                  }`}
                >
                  Daemon: {daemonLifecycleText(daemon)}
                </p>
              ) : null}
              {!busy && !result?.ok && result?.tail ? (
                <Disclosure summary="Installation details" preview={disclosureCount(result.tail.trimEnd().split("\n").length, "line")}>
                  <DisclosureSection>
                    <pre className="mt-2 max-h-24 overflow-auto whitespace-pre-wrap break-all rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-base)] px-3 py-2 font-mono text-[length:var(--text-xs)] leading-4 text-[var(--text-muted)]">
                      {result.tail}
                    </pre>
                  </DisclosureSection>
                </Disclosure>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {busy ? (
                <span className="inline-flex items-center gap-1.5 text-[length:var(--text-sm)] text-[var(--text-muted)]">
                  <Icon name="ph:circle-notch-bold" className="animate-spin" width={12} />
                  {job.action === "install"
                    ? "Installing"
                    : job.action === "repair"
                      ? "Repairing"
                      : "Updating"}
                  {daemon ? `; ${daemonLifecycleText(daemon)}` : ""}… {formatElapsed(job.elapsedMs)}
                </span>
              ) : updatingElsewhere ? (
                <span className="inline-flex items-center gap-1.5 text-[length:var(--text-sm)] text-[var(--text-muted)]">
                  <Icon name="ph:circle-notch-bold" className="animate-spin" width={12} />
                  Updating in another Cave window
                </span>
              ) : starting ? (
                <span role="status">Checking installation…</span>
              ) : presentation.action ? (
                <Button
                  variant="primary"
                  size="xs"
                  onClick={() => void updateTool(tool.id, presentation.action!)}
                  disabled={blockedByGlobalNpm}
                  title={
                    blockedByGlobalNpm
                      ? `Wait for ${npmLane?.label} to finish updating npm.`
                      : undefined
                  }
                  className={accentBtn}
                  leadingIcon={
                    presentation.action === "repair" ? "ph:wrench-bold" : "ph:arrow-down-bold"
                  }
                >
                  {blockedByGlobalNpm
                    ? `Waiting for ${npmLane?.label}`
                    : openCovenToolActionLabel(presentation.action, tool.label)}
                </Button>
              ) : null}
              {!busy && !updatingElsewhere && !starting && !presentation.action && presentation.state === "current" ? (
                <Button variant="secondary" size="xs" disabled={blockedByGlobalNpm} onClick={() => void updateTool(tool.id, "update")} className={ghostBtn}>
                  Check and update
                </Button>
              ) : null}
              {!busy && !updatingElsewhere && !starting && result?.ok === false && tool.installCommand ? (
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={() => void copyCommand(tool)}
                  className={ghostBtn}
                  aria-live="polite"
                  leadingIcon={copiedCommand === tool.id ? "ph:check-bold" : "ph:terminal-window"}
                >
                  {copiedCommand === tool.id ? "Copied" : "Copy command"}
                </Button>
              ) : null}
            </div>
          </div>
        );
      })}
      {showToolFooter && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="text-[length:var(--text-sm)] text-[var(--text-secondary)]">{footerStatusText}</p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {showDiagnosticsAction ? (
              <Button
                variant="secondary"
                size="xs"
                title="Copies tool summaries; paths, raw output, URL queries, and secrets are omitted or redacted."
                onClick={() => void copyDiagnostics()}
                className={`${ghostBtn} cave-fill-btn`}
                data-state={diagnosticsStatus}
                aria-live="polite"
                leadingIcon={
                  diagnosticsStatus === "copied"
                    ? "ph:check-bold"
                    : diagnosticsStatus === "failed"
                      ? "ph:warning"
                      : "ph:copy"
                }
              >
                {diagnosticsStatus === "copied"
                  ? "Copied"
                  : diagnosticsStatus === "failed"
                    ? "Copy failed"
                    : "Copy diagnostics (safe)"}
              </Button>
            ) : null}
            <Button variant="secondary" size="xs" onClick={() => void load(true)} className={ghostBtn} disabled={checking}>
              Check tools
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
