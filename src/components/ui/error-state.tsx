"use client";

import { ErrorState as CovenState } from "@opencoven/ui/components/error-state";
import type { ReactNode } from "react";
import { Icon, type IconName } from "@/lib/icon";

export type ErrorStateProps = {
  /** Icon name. Defaults to `ph:warning` if omitted. */
  icon?: IconName;
  headline: ReactNode;
  subtitle?: ReactNode;
  /** Retry / fallback action button(s). Use <Button>. */
  actions?: ReactNode;
  compact?: boolean;
  className?: string;
  /** Set false for a duplicate copy when another visible error owns the announcement. */
  live?: boolean;
};

export function ErrorState({
  icon = "ph:warning",
  headline,
  subtitle,
  actions,
  compact,
  className,
  live = true,
}: ErrorStateProps) {
  const classes = ["ui-error-state", compact ? "ui-error-state--compact" : "", className ?? ""]
    .filter(Boolean)
    .join(" ");
  return (
    <CovenState className={classes} role={live ? "alert" : undefined}
      icon={icon ? <div className="ui-error-state-icon" aria-hidden><Icon name={icon} width={20} /></div> : null}
      title={<div className="ui-error-state-headline">{headline}</div>}
      description={subtitle ? <div className="ui-error-state-subtitle">{subtitle}</div> : undefined}
      action={actions ? <div className="ui-error-state-actions">{actions}</div> : undefined}
    />
  );
}
