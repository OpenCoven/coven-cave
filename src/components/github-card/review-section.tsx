"use client";

import { Card } from "@opencoven/ui/components/ui/card";
import { useId, type ReactNode } from "react";
import { DisclosureButton } from "@/components/ui/disclosure";
import { Icon, type IconName } from "@/lib/icon";

type ReviewSectionProps = {
  label: string;
  title: ReactNode;
  icon: IconName;
  iconClassName?: string;
  preview: ReactNode;
  expanded: boolean;
  onToggle: () => void;
  bodyClassName: string;
  children: ReactNode;
};

export function ReviewSection({ label, title, icon, iconClassName, preview, expanded, onToggle, bodyClassName, children }: ReviewSectionProps) {
  const id = useId();
  const panelId = id + "-panel";
  const summaryId = id + "-summary";

  return (
    <Card className="ghc-review-section">
      <DisclosureButton
        id={id}
        aria-label={label}
        aria-describedby={summaryId}
        aria-controls={expanded ? panelId : undefined}
        expanded={expanded}
        onClick={onToggle}
        preview={<span id={summaryId} className="ghc-sec__summary">{preview}</span>}
      >
        <span className="ghc-sec__title">
          <Icon aria-hidden name={icon} width={14} className={iconClassName} />
          <span>{title}</span>
        </span>
      </DisclosureButton>
      {expanded && <div id={panelId} role="group" aria-labelledby={id} className={bodyClassName}>{children}</div>}
    </Card>
  );
}
