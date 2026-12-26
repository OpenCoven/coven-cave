"use client";

import { buttonVariants } from "@opencoven/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@opencoven/ui/components/ui/dropdown-menu";
import { Icon } from "@/lib/icon";
import type { ProjectSelection } from "@/lib/board-project-filter";

export type ProjectOption = { key: string; label: string; count: number };

type Props = {
  options: readonly ProjectOption[];
  /** `null` is every project. */
  selection: ProjectSelection;
  onToggle: (key: string) => void;
  onSelectAll: () => void;
};

function Item({ label, count, checked, onClick }: { label: string; count: number; checked: boolean; onClick: () => void }) {
  return (
    <DropdownMenuItem
      role="menuitemcheckbox"
      aria-checked={checked}
      closeOnClick={false}
      onClick={onClick}
      className="pointer-coarse:min-h-11"
    >
      <span aria-hidden className="grid size-4 shrink-0 place-items-center text-[var(--accent-presence)]">
        {checked ? <Icon name="ph:check-bold" width={13} /> : null}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{count}</span>
    </DropdownMenuItem>
  );
}

/** Chooses which projects' tasks the board shows. */
export function BoardProjectMenu({ options, selection, onToggle, onSelectAll }: Props) {
  if (options.length < 2) return null;
  const chosen = selection ? options.filter((option) => selection.has(option.key)) : [];
  const label = !selection ? "All projects" : chosen.length === 1 ? chosen[0].label : `${chosen.length} projects`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Projects: ${label}`}
        title={`Projects: ${label}`}
        className={`${buttonVariants({ variant: selection ? "secondary" : "outline", density: "compact" })} board-project-trigger`}
      >
        <Icon name="ph:folder" width={14} aria-hidden />
        <span className="board-project-trigger__label">{label}</span>
        <Icon name="ph:caret-down" width={11} aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label="Projects" className="max-h-[min(24rem,60vh)] w-64 max-w-[calc(100vw-1rem)] overflow-y-auto">
        <Item
          label="All projects"
          count={options.reduce((total, option) => total + option.count, 0)}
          checked={!selection}
          onClick={onSelectAll}
        />
        <div role="group" aria-label="Show only" className="mt-1 border-t border-border pt-1">
          {options.map((option) => (
            <Item
              key={option.key}
              label={option.label}
              count={option.count}
              checked={selection?.has(option.key) ?? false}
              onClick={() => onToggle(option.key)}
            />
          ))}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
