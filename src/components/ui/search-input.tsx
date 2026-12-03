"use client";

import { Input } from "@opencoven/ui/components/ui/input";
import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { forwardRef, type InputHTMLAttributes, type ReactNode } from "react";
import { Icon, type IconName } from "@/lib/icon";

export type SearchInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  value: string;
  onValueChange: (next: string) => void;
  /** Leading icon. Defaults to ph:magnifying-glass. */
  leadingIcon?: IconName;
  /** Show a clear action and let Escape clear the query. */
  clearable?: boolean;
  /** Optional clear side effect. Also enables the clear action. */
  onClear?: () => void;
  /** Optional below-input hint row (e.g. example tokens). */
  hint?: ReactNode;
  containerClassName?: string;
};

export const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(function SearchInput(
  {
    value,
    onValueChange,
    leadingIcon = "ph:magnifying-glass",
    clearable,
    onClear,
    hint,
    placeholder = "Search…",
    className,
    containerClassName,
    onKeyDown,
    ...rest
  },
  ref,
) {
  const showClear = value.length > 0 && (clearable || onClear);
  function clearQuery() {
    onClear?.();
    onValueChange("");
  }
  return (
    <div className={["ui-search-control", containerClassName ?? ""].filter(Boolean).join(" ")}>
      <div className="ui-search-input">
        <span className="ui-search-input-leading" aria-hidden>
          <Icon name={leadingIcon} width={13} />
        </span>
        <Input
          ref={ref}
          type="search"
          className={["ui-search-input-field", className ?? ""].filter(Boolean).join(" ")}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onValueChange(e.target.value)}
          onKeyDown={(e) => {
            onKeyDown?.(e);
            // Let callers handle shortcuts before applying the shared clear action.
            if (!e.defaultPrevented && e.key === "Escape" && showClear) {
              e.preventDefault();
              clearQuery();
            }
          }}
          {...rest}
        />
        {showClear ? (
          <CovenButton variant="ghost" size="icon" density="compact"
            type="button"
            className="ui-search-input-clear"
            onClick={(event) => {
              event.currentTarget.parentElement?.querySelector("input")?.focus();
              clearQuery();
            }}
            aria-label="Clear search"
          >
            <Icon name="ph:x" width={11} aria-hidden />
          </CovenButton>
        ) : null}
      </div>
      {hint ? <div className="ui-search-input-hint">{hint}</div> : null}
    </div>
  );
});
