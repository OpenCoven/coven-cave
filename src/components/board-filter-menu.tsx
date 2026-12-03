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

export type FilterOption = { id: string; label: string; checked: boolean };

type Props = {
  /** List project sections too: while grouped by project, or while one is
      hidden, so a hidden section can always be brought back (#6561). */
  showProjects: boolean;
  statusOptions: { id: CardStatus; label: string; checked: boolean }[];
  projectOptions: FilterOption[];
  onToggleStatus: (id: CardStatus) => void;
  onToggleProject: (id: string) => void;
  onSelectAll: () => void;
  /** Sections hidden across both dimensions, for the badge. */
  hiddenCount: number;
};

function FilterItem({ option, mono, dotClass, onToggle }: {
  option: FilterOption;
  mono?: boolean;
  dotClass?: string;
  onToggle: () => void;
}) {
  return (
    <DropdownMenuItem
      role="menuitemcheckbox"
      aria-checked={option.checked}
      closeOnClick={false}
      onClick={onToggle}
      className="pointer-coarse:min-h-11"
    >
      {dotClass ? <span aria-hidden className={`size-2 rounded-full ${dotClass}`} /> : <Icon name="ph:folder" width={12} aria-hidden />}
      <span className={mono ? "truncate font-mono" : "truncate"}>{option.label}</span>
      {option.checked && <Icon name="ph:check-bold" width={13} aria-hidden />}
    </DropdownMenuItem>
  );
}

export function BoardFilterMenu({
  showProjects,
  statusOptions,
  projectOptions,
  onToggleStatus,
  onToggleProject,
  onSelectAll,
  hiddenCount,
}: Props) {
  const hasFilters = hiddenCount > 0;
  const listProjects = showProjects && projectOptions.length > 0;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={buttonVariants({ variant: hasFilters ? "secondary" : "outline" })}>
        <Icon name="ph:funnel" width={14} aria-hidden />
        Filter
        {hasFilters && (
          <span className="font-mono">
            {hiddenCount}
            <span className="sr-only">{hiddenCount === 1 ? " section hidden" : " sections hidden"}</span>
          </span>
        )}
        <Icon name="ph:caret-down" width={11} aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label="Filter sections" className="w-64 max-w-[calc(100vw-1rem)]">
        <div role="group" aria-label="Filter by status">
          <div aria-hidden className="px-2 py-1 text-xs text-muted-foreground">Filter by status</div>
          {statusOptions.map(option => (
            <FilterItem key={option.id} option={option} dotClass={`board-table-status-dot--${option.id}`} onToggle={() => onToggleStatus(option.id)} />
          ))}
        </div>
        {listProjects && (
          <div role="group" aria-label="Filter by project" className="mt-1 border-t border-border pt-1">
            <div aria-hidden className="px-2 py-1 text-xs text-muted-foreground">Filter by project</div>
            {projectOptions.map(option => (
              <FilterItem key={option.id} option={option} mono onToggle={() => onToggleProject(option.id)} />
            ))}
          </div>
        )}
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
