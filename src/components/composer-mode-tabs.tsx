"use client";

import { DESTINATIONS, type Destination } from "@/components/home/home-destinations";
import { Tabs } from "@/components/ui/tabs";
import "@/styles/composer-mode-tabs.css";

type Props = {
  value: Destination;
  onChange: (value: Destination) => void;
  idPrefix: string;
  panelId: string;
  disabled?: boolean;
  disableTask?: boolean;
  disablePlan?: boolean;
};

export function ComposerModeTabs({ value, onChange, idPrefix, panelId, disabled, disableTask, disablePlan }: Props) {
  return (
    <Tabs
      variant="segment"
      size="sm"
      className="hc-modes"
      ariaLabel="Composer mode"
      idPrefix={idPrefix}
      activateOnFocus
      items={DESTINATIONS.map(item => ({
        id: item.value, label: item.label, icon: item.icon, controlsId: panelId,
        disabled: disabled || (item.value === "board" && disableTask) || (item.value === "plan" && disablePlan),
      }))}
      value={value}
      onChange={onChange}
    />
  );
}
