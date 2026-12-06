"use client";

import { Card } from "@opencoven/ui/components/ui/card";
import { useId, type CSSProperties, type ReactNode } from "react";
import { DisclosureButton } from "@/components/ui/disclosure";
import { Icon, type IconName } from "@/lib/icon";

type DispatchCardProps = {
  id: string;
  title: string;
  subtitle: string;
  iconName: IconName;
  open: boolean;
  onToggle: () => void;
  headAction?: ReactNode;
  tone?: string;
  tint?: boolean;
  children: ReactNode;
};

export function DispatchCard({ id, title, subtitle, iconName, open, onToggle, headAction, tone, tint, children }: DispatchCardProps) {
  const instance = useId();
  const summaryId = instance + "-summary";
  const panelId = instance + "-panel";

  return (
    <Card
      role="region"
      aria-label={title}
      id={`x-comms-card-${id}`}
      className="x-comms-card"
      data-state-tint={tint || undefined}
      style={tone ? { "--x-card-tone": tone } as CSSProperties : undefined}
    >
      <header className="x-comms-card-head">
        <h3 aria-label={title}>
          <DisclosureButton
            expanded={open}
            onClick={onToggle}
            aria-label={`${open ? "Collapse" : "Expand"} ${title}`}
            aria-controls={open ? panelId : undefined}
            aria-describedby={summaryId}
            preview={<span id={summaryId}>{subtitle}</span>}
          >
            <span className="x-comms-card-title">
              <Icon aria-hidden name={iconName} width={14} className="x-comms-card-icon" />
              {title}
            </span>
          </DisclosureButton>
        </h3>
        {headAction && <span className="x-comms-card-head-action">{headAction}</span>}
      </header>
      {open && <div id={panelId}>{children}</div>}
    </Card>
  );
}
