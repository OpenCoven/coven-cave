"use client";

import { SegmentedRadioGroup } from "@opencoven/ui/components/ui/segmented-control";

export function Segmented<T extends string>({
  ariaLabel,
  value,
  options,
  onChange,
  labelOf,
  titleOf,
  equalWidth = false,
}: {
  ariaLabel: string;
  value: T;
  options: readonly T[];
  onChange: (next: T) => void;
  labelOf?: (option: T) => string;
  titleOf?: (option: T) => string | undefined;
  /** Split the width evenly — for a control whose options should not jitter. */
  equalWidth?: boolean;
}) {
  return (
    <SegmentedRadioGroup
      aria-label={ariaLabel}
      value={value}
      onValueChange={onChange}
      density="compact"
      equalWidth={equalWidth}
      options={options.map(option => ({
        value: option,
        label: labelOf ? labelOf(option) : option,
        title: titleOf?.(option),
      }))}
    />
  );
}
