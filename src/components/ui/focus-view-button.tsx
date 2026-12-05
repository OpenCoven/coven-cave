"use client";

import { forwardRef } from "react";
import { IconButton, type IconButtonProps } from "@/components/ui/icon-button";

type Props = Omit<IconButtonProps, "icon" | "variant"> & { expanded: boolean };

/** Paired expand and collapse controls with the same footprint in both states. */
export const FocusViewButton = forwardRef<HTMLButtonElement, Props>(function FocusViewButton(
  { expanded, ...props },
  ref,
) {
  return (
    <IconButton
      ref={ref}
      size="lg"
      variant={expanded ? "secondary" : "ghost"}
      icon={expanded ? "ph:arrows-in" : "ph:arrows-out"}
      {...props}
    />
  );
});
