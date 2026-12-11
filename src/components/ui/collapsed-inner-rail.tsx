import type { Ref } from "react";
import { Button } from "@opencoven/ui/components/ui/button";
import { Icon } from "@/lib/icon";
import "@/styles/inner-rail-controls.css";

type Props = {
  /** What pressing it does ("Expand chat list"): its name and its tooltip. */
  action: string;
  controls?: string;
  ref?: Ref<HTMLButtonElement>;
  onOpen: () => void;
};

/**
 * A collapsed inner rail: a full-height column that reopens it. Its face is a
 * single icon with the action as its tooltip (#6846); the column stays the hit
 * area, so it is as easy to press as the old sideways wordmark was to read.
 */
export function CollapsedInnerRail({ action, controls, ref, onOpen }: Props) {
  return (
    <Button
      ref={ref}
      type="button"
      variant="ghost"
      className="chat-inner-rail__spine focus-ring"
      aria-label={action}
      aria-expanded={false}
      aria-controls={controls}
      title={action}
      onClick={onOpen}
    >
      <Icon name="ph:sidebar-simple" width={15} className="chat-inner-rail__spine-icon" aria-hidden />
    </Button>
  );
}
