"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildProfileCardViewModel,
  loadProfileCardData,
  type ProfileCardData,
  type ProfileCardViewModel,
} from "@/components/profile-card-data";
import { AuthedImage } from "@/components/ui/authed-image";
import { EmptyState } from "@/components/ui/empty-state";
import { useHeatTip } from "@/components/ui/heat-tip";
import { useAnnouncer } from "@/components/ui/live-region";
import { SkeletonRows } from "@/components/ui/skeleton";
import { Sparkline } from "@/components/ui/sparkline";
import { RECENT_SESSION_DAYS } from "@/lib/familiar-counts";
import { Icon } from "@/lib/icon";
import type { ProfileHeatmap, ProfileKind, ProfileSeriesPoint } from "@/lib/profile-card";
import { formatHeatTip } from "@/lib/heat-tip";
import { humanHandle, sessionsLabel, weekOfLabel } from "@/lib/profile-card";
import { relativeTime } from "@/lib/relative-time";
import { usePausablePoll } from "@/lib/use-pausable-poll";
import { useMissingPlace } from "@/lib/use-surface-history";
import { useUserProfile } from "@/lib/user-profile";
import { userDisplayName } from "@/lib/user-profile-shared";
import type { Familiar } from "@/lib/types";
import "@/styles/profile-card.css";
import { familiarAvatarSrc } from "@/lib/familiar-orders";

// The card's data ink: the sparkline draws in the heatmap's brightest mint,
// so the card's two charts read as one palette and text stays the only white.
const SPARK_COLOR = "var(--pfc-mint-4)";

export function ProfileCardView({ kind, familiarId }: { kind: ProfileKind; familiarId?: string }) {
  const [data, setData] = useState<ProfileCardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const dataRef = useRef<ProfileCardData | null>(null);
  const generationRef = useRef(0);
  const { announce } = useAnnouncer();

  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  const load = useCallback(async (mode: "reset" | "refresh" = "refresh") => {
    const generation = ++generationRef.current;
    if (mode === "reset") {
      setData(null);
      setLastUpdatedAt(null);
      setLoading(true);
      setError(null);
    } else {
      setRefreshing(true);
    }
    try {
      const next = await loadProfileCardData(kind, familiarId);
      if (generation !== generationRef.current) return;
      const nextError = next.errors.length > 0 ? next.errors.join(" · ") : null;
      if (mode === "refresh" && dataRef.current && nextError) {
        setError(`Refresh failed: ${nextError}`);
        announce("Profile refresh failed; keeping the previous profile data.");
        return;
      }
      setData(next);
      setLastUpdatedAt(new Date().toISOString());
      setError(nextError);
      if (nextError) {
        announce("Profile loaded with warnings.");
      } else if (mode === "reset") {
        announce("Profile loaded.");
      }
    } catch (err) {
      if (generation !== generationRef.current) return;
      setError(err instanceof Error ? err.message : "profile data unavailable");
      announce(
        mode === "refresh"
          ? "Profile refresh failed; keeping the previous profile data."
          : "Profile data unavailable.",
      );
    } finally {
      if (generation === generationRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [announce, kind, familiarId]);

  useEffect(() => {
    void load("reset");
    return () => {
      generationRef.current += 1;
    };
  }, [load]);

  // Activity drifts while familiars work — keep the card live like the
  // analytics page does. Pauses in hidden tabs.
  usePausablePoll(() => void load("refresh"), 60_000);

  const vm = useMemo(() => (data ? buildProfileCardViewModel(data) : null), [data]);
  // An empty roster means it could not be read, not that everyone left.
  useMissingPlace(!error && vm?.kind === "familiar" && !vm.familiar && Boolean(data?.familiars.length));

  if (loading && !vm) {
    return (
      <main className="pfc-page" aria-busy="true">
        <div className="pfc-loading">
          <SkeletonRows count={8} />
        </div>
      </main>
    );
  }
  if (error && !vm) {
    return (
      <main className="pfc-page" aria-busy={loading ? "true" : undefined}>
        <EmptyState
          icon="ph:warning-circle"
          headline="Profile unavailable"
          subtitle={error}
          actions={<button type="button" className="focus-ring pfc-retry" onClick={() => void load("reset")}>Retry</button>}
        />
      </main>
    );
  }
  if (!vm) return null;

  if (vm.kind === "familiar" && !vm.familiar) {
    return (
      <main className="pfc-page">
        <EmptyState
          icon="ph:warning-circle"
          headline="Familiar not found"
          subtitle={`No familiar with id “${familiarId}”. It may have been retired, or the daemon is offline.`}
          actions={
            <Link className="focus-ring pfc-retry" href="/?mode=agents">
              Back to familiars
            </Link>
          }
        />
      </main>
    );
  }

  return <ProfileCard vm={vm} error={error} lastUpdatedAt={lastUpdatedAt} refreshing={refreshing} />;
}

export function ProfileCard({
  vm,
  error,
  lastUpdatedAt,
  refreshing = false,
}: {
  vm: ProfileCardViewModel;
  error?: string | null;
  lastUpdatedAt?: string | null;
  refreshing?: boolean;
}) {
  const snapshot = useUserProfile();
  const isHuman = vm.kind === "human";
  const profile = isHuman ? vm.userProfile ?? snapshot?.profile ?? null : null;

  const name = isHuman ? userDisplayName(profile) : vm.familiar?.display_name ?? "familiar";
  const handle = isHuman ? humanHandle(name === "You" ? null : name) : vm.familiar?.id ?? "";
  const bio = isHuman
    ? [profile?.pronouns, profile?.bio].filter(Boolean).join(" · ") || "operator of this coven"
    : [vm.familiar?.role, vm.familiar?.description].filter(Boolean).join(" · ");
  const activityWindowLabel = `past ${vm.model.heatmap.windowDays} days`;

  return (
    <main className="pfc-page" aria-busy={refreshing ? "true" : undefined}>
      <nav className="pfc-topnav" aria-label="Profile">
        {vm.kind === "familiar" ? (
          <Link className="focus-ring pfc-topnav-link" href="/?mode=agents">
            ← Familiars
          </Link>
        ) : (
          <Link className="focus-ring pfc-topnav-link" href="/settings">
            ← Settings
          </Link>
        )}
        {vm.kind === "familiar" && vm.familiar ? (
          <Link
            className="focus-ring pfc-topnav-link"
            href={`/dashboard/familiars/${encodeURIComponent(vm.familiar.id)}/analytics`}
          >
            Analytics →
          </Link>
        ) : null}
      </nav>

      {error || vm.errors.length > 0 ? (
        <p className="pfc-callout" role="alert">
          <Icon name="ph:warning-circle" aria-hidden /> {error ?? vm.errors.join(" · ")}
        </p>
      ) : null}

      <article className="pfc-card" data-kind={vm.kind}>
        <aside className="pfc-rail">
          <div className="pfc-wordmark">{vm.kind}</div>
          <div className="pfc-avatar" style={avatarTint(vm.familiar)}>
            {isHuman ? (
              snapshot?.avatar.objectUrl ? (
                // Same-origin blob URL resolved by the user-profile store.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={snapshot.avatar.objectUrl} alt={name} />
              ) : (
                <span className="pfc-avatar-initial" aria-hidden>{initialOf(name)}</span>
              )
            ) : (
              <AuthedImage
                src={familiarAvatarSrc(vm.familiar)}
                alt={name}
                fallback={<span className="pfc-avatar-initial" aria-hidden>{initialOf(name)}</span>}
              />
            )}
          </div>
          <h1 className="pfc-nameplate">{name}</h1>
          <p className="pfc-handle">@{handle}</p>
          {bio ? <p className="pfc-bio">{bio}</p> : null}
        </aside>

        <div className="pfc-main">
          <div className="pfc-stat-band">
            {vm.model.statTiles.map((tile) => (
              <div className="pfc-stat" key={tile.label}>
                <span className="pfc-stat-label">{tile.label}</span>
                <strong className="pfc-stat-value" data-unavailable={tile.unavailable}>{tile.value}</strong>
              </div>
            ))}
          </div>

          <HeatmapPanel
            heatmap={vm.model.heatmap}
            showTotal={isHuman || vm.model.heatmap.windowDays !== RECENT_SESSION_DAYS}
          />

          <div className="pfc-panels">
            <MetricPanel
              titlePrefix="coven"
              titleStrong="sessions"
              series={vm.model.sessionsPanel.weekly}
              sideLabel="busiest day"
              sideBig={vm.model.sessionsPanel.busiestDay ? String(vm.model.sessionsPanel.busiestDay.count) : "—"}
              sideSub={vm.model.sessionsPanel.busiestDay?.key ?? "no sessions yet"}
              sideSubDateTime={vm.model.sessionsPanel.busiestDay?.key}
              bottomLabel="top"
              bottomBig={`${vm.model.sessionsPanel.sharePct}%`}
              bottomSub="of coven sessions"
            />
            <MetricPanel
              titlePrefix="activity"
              titleStrong="streak"
              big={`${vm.model.streakPanel.current}d`}
              sideLabel="longest streak"
              sideBig={`${vm.model.streakPanel.longest}d`}
              sideSub={activityWindowLabel}
              bottomLabel="active days"
              bottomBig={`${vm.model.streakPanel.activeDaysPct}%`}
              bottomSub={`of ${activityWindowLabel}`}
            />
          </div>

          <CollaboratorsRail vm={vm} />
        </div>

        <footer className="pfc-foot">
          <span>
            COVEN CAVE (based on the {activityWindowLabel})
            {lastUpdatedAt ? (
              <>
                {" · Updated "}
                <time dateTime={lastUpdatedAt}>{relativeTime(lastUpdatedAt)}</time>
              </>
            ) : null}
          </span>
          <span className="pfc-foot-brand">
            <Icon name="ph:sparkle-bold" aria-hidden /> coven
          </span>
        </footer>
      </article>
    </main>
  );
}

function initialOf(name: string): string {
  return (name.trim().slice(0, 1) || "?").toUpperCase();
}

function avatarTint(familiar: Familiar | null): React.CSSProperties | undefined {
  if (!familiar?.color) return undefined;
  return { background: familiar.color };
}

function HeatmapPanel({ heatmap, showTotal }: { heatmap: ProfileHeatmap; showTotal: boolean }) {
  const isYear = heatmap.windowDays === 365;
  const columns = { "--pfc-heat-columns": heatmap.weeks.length } as React.CSSProperties;
  const heatTip = useHeatTip();
  const totalLabel = `${heatmap.total} session${heatmap.total === 1 ? "" : "s"}`;
  const activeDaysLabel = `${heatmap.activeDays} active day${heatmap.activeDays === 1 ? "" : "s"}`;
  const summary = `Session activity over the past ${heatmap.windowDays} days: ${showTotal ? `${totalLabel} across ` : ""}${activeDaysLabel}.`;
  return (
    <section className="pfc-heatmap-panel">
      <header className="pfc-heatmap-head">
        <h2>coven session activity · past {heatmap.windowDays} days</h2>
        {showTotal ? <strong aria-hidden>{totalLabel}</strong> : null}
        <span className="pfc-legend" aria-hidden>
          LESS
          {[0, 1, 2, 3, 4].map((level) => (
            <i key={level} className="pfc-cell" data-level={level} />
          ))}
          MORE
        </span>
      </header>
      {isYear ? <p className="pfc-heatmap-scroll-hint">Scroll for earlier months</p> : null}
      <div
        className={isYear ? "pfc-heatmap-scroll focus-ring-inset" : undefined}
        role={isYear ? "region" : undefined}
        aria-label={isYear ? "Year of activity" : undefined}
        tabIndex={isYear ? 0 : undefined}
      >
        <div className="pfc-heatmap" role="img" aria-label={summary} style={columns}>
          <div
            className="pfc-heatmap-grid"
            aria-hidden
            {...heatTip.gridProps}
          >
            {heatmap.weeks.map((week, weekIndex) => (
              <div className="pfc-week" key={weekIndex}>
                {week.map((cell, dayIndex) =>
                  cell ? (
                    <i
                      key={cell.key}
                      className="pfc-cell"
                      data-level={cell.level}
                      data-tip={formatHeatTip(cell.key, cell.count)}
                    />
                  ) : (
                    <i key={`pad-${dayIndex}`} className="pfc-cell pfc-cell--pad" />
                  ),
                )}
              </div>
            ))}
          </div>
          {heatTip.tip}
          <div
            className="pfc-heatmap-months"
            aria-hidden
          >
            {heatmap.monthLabels.map((month) => (
              <span key={`${month.label}-${month.index}`} style={{ gridColumnStart: month.index + 1 }}>
                {month.label}
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function MetricPanel(props: {
  titlePrefix: string;
  titleStrong: string;
  big?: string;
  series?: ProfileSeriesPoint[];
  sideLabel: string;
  sideBig: string;
  sideSub: string;
  sideSubDateTime?: string;
  bottomLabel: string;
  bottomBig: string;
  bottomSub: string;
}) {
  const { series } = props;
  const trend = series && series.filter((point) => point.value > 0).length >= 2 &&
    series.some((point) => point.value !== series[0].value)
    ? series.map((point) => ({ label: weekOfLabel(point.label), value: point.value }))
    : null;

  return (
    <section className="pfc-panel">
      <div className="pfc-panel-left">
        <h2 className="pfc-panel-title">
          {props.titlePrefix} <strong>{props.titleStrong}</strong>
        </h2>
        {props.big ? <strong className="pfc-panel-big">{props.big}</strong> : null}
        {trend ? (
          <div className="pfc-panel-spark">
            <span className="pfc-panel-label">Sessions per week</span>
            <span className="sr-only">
              {trend.map(({ label, value }) => `${label}: ${value}`).join(", ")}
            </span>
            <div aria-hidden>
              <Sparkline points={trend} color={SPARK_COLOR} height={44} formatValue={sessionsLabel} />
            </div>
          </div>
        ) : null}
      </div>
      <div className="pfc-panel-right">
        <span className="pfc-panel-label">{props.sideLabel}</span>
        <strong className="pfc-panel-mid">{props.sideBig}</strong>
        {props.sideSubDateTime ? (
          <time className="pfc-panel-sub" dateTime={props.sideSubDateTime}>
            {props.sideSub}
          </time>
        ) : (
          <span className="pfc-panel-sub">{props.sideSub}</span>
        )}
        <hr className="pfc-panel-rule" />
        <span className="pfc-panel-label">{props.bottomLabel}</span>
        <strong className="pfc-panel-mid">{props.bottomBig}</strong>
        <span className="pfc-panel-sub">{props.bottomSub}</span>
      </div>
    </section>
  );
}

function CollaboratorsRail({ vm }: { vm: ProfileCardViewModel }) {
  const byId = new Map(vm.familiars.map((familiar) => [familiar.id, familiar]));
  const collaborators = vm.model.collaborators
    .map((entry) => byId.get(entry.familiarId))
    .filter((familiar): familiar is Familiar => Boolean(familiar));

  return (
    <section className="pfc-collab">
      <h2>top collaborators</h2>
      {collaborators.length === 0 ? (
        <p className="pfc-collab-empty">no shared sessions yet</p>
      ) : (
        <ul className="pfc-collab-row">
          {collaborators.map((familiar) => (
            <li key={familiar.id}>
              <Link
                className="focus-ring pfc-collab-tile"
                href={`/dashboard/familiars/${encodeURIComponent(familiar.id)}/profile`}
                title={familiar.display_name}
              >
                <span className="pfc-collab-avatar">
                  <AuthedImage
                    src={familiarAvatarSrc(familiar)}
                    alt=""
                    fallback={<span className="pfc-avatar-initial" aria-hidden>{initialOf(familiar.display_name)}</span>}
                  />
                </span>
                <span className="pfc-collab-name">{familiar.display_name}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
