"use client";

import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { Icon, type IconName } from "@/lib/icon";
import { Popover, PopoverBody, PopoverItem, usePopoverInitialFocus } from "@/components/ui/popover";

export type StandardSelectOption<T extends string> = {
  value: T;
  label: string;
  disabled?: boolean;
  detail?: string;
  icon?: IconName;
  leading?: ReactNode;
};

export type StandardSelectGroup<T extends string> = {
  label: string;
  options: StandardSelectOption<T>[];
};

type SelectEntry<T extends string> = StandardSelectOption<T> | StandardSelectGroup<T>;

export type StandardSelectProps<T extends string> = {
  id?: string;
  label: string;
  title?: string;
  value: T;
  onChange: (value: T) => void;
  options: SelectEntry<T>[];
  className?: string;
  style?: CSSProperties;
  disabled?: boolean;
  placeholder?: string;
  popoverClassName?: string;
  groupClassName?: string;
  showCaret?: boolean;
  renderValue?: (selected: StandardSelectOption<T> | null) => ReactNode;
  "aria-keyshortcuts"?: string;
  "aria-describedby"?: string;
  "aria-errormessage"?: string;
  "aria-invalid"?: boolean;
};

function isGroup<T extends string>(entry: SelectEntry<T>): entry is StandardSelectGroup<T> {
  return typeof entry === "object" && "options" in entry;
}

function flattenOptions<T extends string>(entries: SelectEntry<T>[]): StandardSelectOption<T>[] {
  return entries.flatMap((entry) => (isGroup(entry) ? entry.options : [entry]));
}

function findSelected<T extends string>(
  entries: SelectEntry<T>[],
  value: T,
): StandardSelectOption<T> | null {
  return flattenOptions(entries).find((option) => option.value === value) ?? null;
}

function defaultOptionLabel<T extends string>(selected: StandardSelectOption<T> | null): string {
  return selected?.label ?? "";
}

function OptionText({ label, detail }: Pick<StandardSelectOption<string>, "label" | "detail">) {
  return (
    <span data-slot="select-option-text" className="flex min-w-0 flex-col text-start">
      <span data-slot="select-option-label" className="truncate">{label}</span>
      {detail && (
        <span data-slot="select-option-detail" className="truncate text-[length:var(--text-2xs)] text-[var(--text-muted)]">{detail}</span>
      )}
    </span>
  );
}

export function StandardSelect<T extends string>({
  id,
  label,
  title,
  value,
  onChange,
  options,
  className,
  style,
  disabled,
  placeholder,
  popoverClassName,
  groupClassName,
  showCaret = true,
  renderValue,
  "aria-keyshortcuts": ariaKeyShortcuts,
  "aria-describedby": ariaDescribedBy,
  "aria-errormessage": ariaErrorMessage,
  "aria-invalid": ariaInvalid,
}: StandardSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [openedWithKeyboard, setOpenedWithKeyboard] = useState(false);
  const menuClass = `standard-select-menu-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  usePopoverInitialFocus(open && openedWithKeyboard, `.${menuClass}`);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const selected = findSelected(options, value);
  const selectedLabel = defaultOptionLabel(selected) || placeholder || value || label;

  function moveMenuFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(
      'button[role^="menuitem"]:not(:disabled)',
    ));
    if (options.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    const current = options.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0
      : event.key === "End" ? options.length - 1
      : event.key === "ArrowDown" ? (current + 1) % options.length
      : current < 0 ? options.length - 1 : (current - 1 + options.length) % options.length;
    options[next].focus();
  }

  return (
    <>
      <CovenButton
        variant="ghost"
        id={id}
        type="button"
        ref={triggerRef}
        className={[
            "standard-select-trigger focus-ring inline-flex min-w-0 items-center justify-between gap-1 text-left leading-none disabled:pointer-events-none disabled:opacity-50",
            className ? "" : "h-8 rounded-md border border-border bg-background px-3 py-1.5 text-[length:var(--text-sm)] text-foreground transition-colors hover:bg-muted",
            className ?? "",
          ]
          .filter(Boolean)
          .join(" ")}
        style={style}
        title={title}
        aria-label={label}
        aria-keyshortcuts={ariaKeyShortcuts}
        aria-describedby={ariaDescribedBy}
        aria-errormessage={ariaErrorMessage}
        aria-invalid={ariaInvalid}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={(event) => {
          setOpenedWithKeyboard(event.detail === 0);
          setOpen((next) => !next);
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown") return;
          event.preventDefault();
          setOpenedWithKeyboard(true);
          setOpen(true);
        }}
      >
        {renderValue ? (
          renderValue(selected)
        ) : (
          <span className="min-w-0 flex-1 truncate">{selectedLabel}</span>
        )}
        {showCaret ? (
          <Icon
            name="ph:caret-down-bold"
            width={11}
            className="shrink-0 text-[var(--text-muted)]"
            aria-hidden
          />
        ) : null}
      </CovenButton>

      <Popover
        open={open}
        onOpenChange={setOpen}
        anchorRef={triggerRef}
        placement="bottom-start"
        ariaLabel={label}
        className={popoverClassName}
      >
        <PopoverBody role="menu" ariaLabel={`${label} options`} className={menuClass} onKeyDown={moveMenuFocus}>
          {options.map((entry, index) => {
            if (isGroup(entry)) {
              return (
                <div
                  key={entry.label || `group-${index}`}
                  className={groupClassName}
                >
                  {entry.label ? <span className="ui-popover-label">{entry.label}</span> : null}
                  {entry.options.map((option) => (
                    <PopoverItem
                      key={option.value}
                      icon={option.icon}
                      leading={option.leading}
                      checked={option.value === value}
                      disabled={option.disabled}
                      onSelect={() => {
                        if (option.disabled) return;
                        onChange(option.value);
                        setOpen(false);
                      }}
                    >
                      <OptionText label={option.label} detail={option.detail} />
                    </PopoverItem>
                  ))}
                </div>
              );
            }

            return (
              <PopoverItem
                key={entry.value}
                icon={entry.icon}
                leading={entry.leading}
                checked={entry.value === value}
                disabled={entry.disabled}
                onSelect={() => {
                  if (entry.disabled) return;
                  onChange(entry.value);
                  setOpen(false);
                }}
              >
                <OptionText label={entry.label} detail={entry.detail} />
              </PopoverItem>
            );
          })}
        </PopoverBody>
      </Popover>
    </>
  );
}
