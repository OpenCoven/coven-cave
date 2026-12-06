import type { Ref } from "react";
import { Button } from "@opencoven/ui/components/ui/button";
import { Icon } from "@/lib/icon";
import "@/styles/inner-rail-controls.css";

type Props = {
  label: string;
  action: string;
  controls?: string;
  ref?: Ref<HTMLButtonElement>;
  onOpen: () => void;
};

export function CollapsedInnerRail({ label, action, controls, ref, onOpen }: Props) {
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
      <span className="chat-inner-rail__spine-label" aria-hidden>{label}</span>
    </Button>
  );
}
