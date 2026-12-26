"use client";

import { buttonVariants } from "@opencoven/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@opencoven/ui/components/ui/dropdown-menu";
import { Icon } from "@/lib/icon";
import type { CardStatus } from "@/lib/cave-board-types";

type StatusOption = { id: CardStatus; label: string; checked: boolean };

type Props = {
  statusOptions: StatusOption[];
  onToggleStatus: (id: CardStatus) => void;
  onSelectAll: () => void;
  /** Hidden statuses, for the badge. */
  hiddenCount: number;
};

function FilterItem({ option, onToggle }: { option: StatusOption; onToggle: () => void }) {
  return (
    <DropdownMenuItem
      role="menuitemcheckbox"
      aria-checked={option.checked}
      closeOnClick={false}
      onClick={onToggle}
      className="pointer-coarse:min-h-11"
    >
      <span aria-hidden className={`size-2 rounded-full board-table-status-dot--${option.id}`} />
      <span className="truncate">{option.label}</span>
      {option.checked && <Icon name="ph:check-bold" width={13} aria-hidden />}
    </DropdownMenuItem>
  );
}

export function BoardFilterMenu({
  statusOptions,
  onToggleStatus,
  onSelectAll,
  hiddenCount,
}: Props) {
  const hasFilters = hiddenCount > 0;
  const filterLabel = hasFilters ? `Filter tasks · ${hiddenCount} ${hiddenCount === 1 ? "section" : "sections"} hidden` : "Filter tasks";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={filterLabel}
        title={filterLabel}
        className={buttonVariants({ variant: hasFilters ? "secondary" : "outline", size: "icon", density: "compact" })}
      >
        <Icon name="ph:funnel" width={14} aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label="Filter sections" className="w-64 max-w-[calc(100vw-1rem)]">
        <div role="group" aria-label="Filter by status">
          <div aria-hidden className="px-2 py-1 text-xs text-muted-foreground">Filter by status</div>
          {statusOptions.map(option => (
            <FilterItem key={option.id} option={option} onToggle={() => onToggleStatus(option.id)} />
          ))}
        </div>
        {hasFilters && (
          <DropdownMenuItem closeOnClick={false} onClick={onSelectAll} className="mt-1 border-t border-border pointer-coarse:min-h-11">
            <Icon name="ph:check-bold" width={13} aria-hidden />
            Select all
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
