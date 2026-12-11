"use client";

/**
 * The chat header's usage chip and its popover: this familiar's usage this
 * month, the plan meter when a local limit is set, and tokens per day.
 *
 * The chip shows whenever the month has usage, with or without limits, and
 * stays inside the header's hover reveal so a settled header stays quiet.
 */

import { useMemo, useRef, useState } from "react";

import { TrendChart } from "@/components/ui/charts/trend-chart";
import { Disclosure, DisclosureSection, disclosureCount } from "@/components/ui/disclosure";
import { Popover } from "@/components/ui/popover";
import {
  chatUsagePlanTooltip,
  summarizeUsageDays,
  usagePlanChipLabel,
  usageDayLabel,
  usagePlanMeters,
  type ChatUsagePlanSnapshot,
} from "@/lib/chat-usage-plan";
import { Icon } from "@/lib/icon";
import { formatCost, formatTokens } from "@/lib/usage-format";
import "@/styles/chat-usage-chip.css";

const dayLabel = (ms: number) => usageDayLabel(new Date(ms).toISOString().slice(0, 10));
const tokensLabel = (n: number) => `${formatTokens(n) ?? Math.round(n).toLocaleString("en-US")} tok`;

export function UsagePlanChip({ usagePlan }: { usagePlan: ChatUsagePlanSnapshot | null }) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const label = usagePlanChipLabel(usagePlan);
  if (!usagePlan || !label) return null;
  return (
    <>
      {" · "}
      <button
        ref={anchorRef}
        type="button"
        className="cave-chat-meta-line__usage-plan chat-usage-chip focus-ring"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={chatUsagePlanTooltip(usagePlan) ?? undefined}
        onClick={() => setOpen((next) => !next)}
      >
        <Icon name="ph:chart-bar-bold" width={11} aria-hidden />
        <span>{label}</span>
      </button>
      <Popover
        open={open}
        onOpenChange={setOpen}
        anchorRef={anchorRef}
        placement="bottom-start"
        minWidth={280}
        ariaLabel="Usage this month"
        className="chat-usage-pop"
      >
        {open ? <UsagePlanDetail usagePlan={usagePlan} /> : null}
      </Popover>
    </>
  );
}

function UsagePlanDetail({ usagePlan }: { usagePlan: ChatUsagePlanSnapshot }) {
  const days = useMemo(() => usagePlan.days ?? [], [usagePlan.days]);
  const meters = usagePlanMeters(usagePlan);
  const series = useMemo(
    () => [
      {
        id: "tokens",
        label: "Tokens",
        color: "var(--chart-1)",
        points: days.map((day) => ({ x: Date.parse(`${day.date}T00:00:00Z`), y: day.totalTokens })),
      },
    ],
    [days],
  );
  const usedDays = days.filter((day) => day.totalTokens > 0 || day.costUsd > 0);
  const resets = usageDayLabel(usagePlan.period.endsAt.slice(0, 10));

  return (
    <div className="chat-usage-pop__body">
      <div className="chat-usage-pop__head">
        <p className="chat-usage-pop__title">Usage this month</p>
        <p className="chat-usage-pop__meta">
          {usagePlan.model} · resets {resets}
        </p>
      </div>

      {meters.map((meter) => (
        <div key={meter.id} className="chat-usage-pop__meter">
          <div className="chat-usage-pop__meter-head">
            <span>{meter.title}</span>
            <span className="chat-usage-pop__meter-value">{meter.text}</span>
          </div>
          <svg
            className="chat-usage-pop__meter-track"
            role="meter"
            aria-label={`${meter.title} against the monthly limit`}
            aria-valuemin={0}
            aria-valuemax={meter.limit}
            aria-valuenow={meter.used}
            aria-valuetext={meter.text}
            preserveAspectRatio="none"
          >
            <rect className="chat-usage-pop__meter-rest" width="100%" height="100%" rx="3" />
            <rect className="chat-usage-pop__meter-fill" width={`${meter.percent}%`} height="100%" rx="3" />
          </svg>
        </div>
      ))}

      <TrendChart
        series={series}
        height={112}
        ariaLabel={summarizeUsageDays(days)}
        formatX={dayLabel}
        formatY={tokensLabel}
        legend={false}
        subject="tokens per day"
        emptyHint="Tokens per day fill in from the month's second day."
      />

      {usedDays.length > 0 ? (
        <Disclosure summary="Data table" preview={disclosureCount(usedDays.length, "day")}>
          <DisclosureSection>
            <table className="chat-usage-pop__table">
              <thead>
                <tr>
                  <th scope="col">Day</th>
                  <th scope="col">Tokens</th>
                  <th scope="col">Cost</th>
                </tr>
              </thead>
              <tbody>
                {usedDays.map((day) => (
                  <tr key={day.date}>
                    <th scope="row">{usageDayLabel(day.date)}</th>
                    <td>{tokensLabel(day.totalTokens)}</td>
                    <td>{formatCost(day.costUsd) ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </DisclosureSection>
        </Disclosure>
      ) : null}

      <p className="chat-usage-pop__note">
        Counted from this computer&apos;s saved chats with this familiar and model. Days with no use are left out of the table.
      </p>
    </div>
  );
}
