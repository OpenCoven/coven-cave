import { Button } from "@/components/ui/button";
import type { IconName } from "@/lib/icon";

export function InboxItemAction({
  icon,
  label,
  text,
  onClick,
}: {
  icon: IconName;
  label: string;
  text: string;
  onClick: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="xs"
      aria-label={label}
      onClick={onClick}
      className="shrink-0 rounded-[var(--radius-control)] px-2 py-1 text-[length:var(--text-xs)] font-medium transition-colors hover:bg-[color-mix(in_oklch,var(--foreground)_10%,transparent)] [color:var(--text-secondary)]!"
      leadingIcon={icon}
    >
      <span className="@max-[520px]:hidden">{text}</span>
    </Button>
  );
}
