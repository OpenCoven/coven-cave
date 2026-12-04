"use client";

import { Badge } from "@opencoven/ui/components/ui/badge";
import { Button } from "@opencoven/ui/components/ui/button";
import { Icon } from "@/lib/icon";

export function describeCodeRailChanges(count: number) {
  return count > 0 ? `${count} changed ${count === 1 ? "file" : "files"}` : undefined;
}

export function CodeRailChangeCount({ count }: { count: number }) {
  if (count <= 0) return null;
  return <Badge className="workspace-rail__badge" aria-hidden>{count}</Badge>;
}

export function CodeRailToggle({
  open, changeCount, onToggle, showLabel = false, className = "",
}: {
  open: boolean;
  changeCount: number;
  onToggle: () => void;
  showLabel?: boolean;
  className?: string;
}) {
  return (
    <Button
      variant={showLabel ? "outline" : "ghost"}
      size={showLabel ? "default" : "icon"}
      className={`mobile-code-rail-toggle ${className}`.trim()}
      aria-label={open ? "Hide code rail" : "Show code rail"}
      aria-description={describeCodeRailChanges(changeCount)}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={onToggle}
    >
      <Icon name="ph:code" width={16} aria-hidden />
      {showLabel && "Code"}
      <CodeRailChangeCount count={changeCount} />
    </Button>
  );
}
