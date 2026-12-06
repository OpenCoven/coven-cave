"use client";

import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { Card, CardContent } from "@opencoven/ui/components/ui/card";
import { useId, useRef, useState, type ComponentPropsWithRef, type ComponentPropsWithoutRef, type ReactElement, type ReactNode } from "react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Icon, type IconName } from "@/lib/icon";

export function disclosureCount(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

type TriggerProps = ComponentPropsWithRef<"button"> & { [key: `data-${string}`]: string | undefined };
type PanelProps = Omit<ComponentPropsWithoutRef<"div">, "children"> & {
  summary: ReactNode;
  preview?: ReactNode;
  children: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (expanded: boolean) => void;
  triggerProps?: TriggerProps;
  actions?: ReactNode;
};

/** Adjacent actions stay outside the button so each has its own tab stop. */
export function DisclosureButton({ expanded, children, preview, className = "", ...props }: TriggerProps & { expanded: boolean; preview?: ReactNode }) {
  return (
    <CovenButton variant="outline" {...props} type="button" className={`ui-disclosure__trigger focus-ring ${className}`} aria-expanded={expanded}>
      <span className="ui-disclosure__label">{children}</span>
      {preview != null && <span className="ui-disclosure__preview">{preview}</span>}
      <span className="ui-disclosure__action" aria-hidden="true">{expanded ? "Hide" : "Show"}</span>
    </CovenButton>
  );
}

export function DisclosurePanel({ summary, preview, children, className = "", open, defaultOpen = false, onOpenChange, triggerProps, actions, onKeyDown, framed = false, ...props }: PanelProps & { framed?: boolean }) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [localOpen, setLocalOpen] = useState(defaultOpen);
  const expanded = open ?? localOpen;

  function toggle(value: boolean) {
    if (open === undefined) setLocalOpen(value);
    onOpenChange?.(value);
  }

  const Surface = framed ? Card : "div";
  const Body = framed ? CardContent : "div";
  return <Surface {...props} ref={root} className={`ui-disclosure${framed ? " ui-disclosure--card" : ""} ${className}`} data-expanded={expanded} onKeyDown={event => {
    onKeyDown?.(event);
    if (event.defaultPrevented || event.key !== "Escape" || !expanded) return;
    event.preventDefault();
    event.stopPropagation();
    toggle(false);
    root.current?.querySelector<HTMLButtonElement>(".ui-disclosure__trigger")?.focus();
  }}>
    <div className="ui-disclosure__header">
      <DisclosureButton {...triggerProps} expanded={expanded} aria-controls={id} preview={preview} onClick={event => {
        triggerProps?.onClick?.(event);
        if (!event.defaultPrevented) toggle(!expanded);
      }}>{summary}</DisclosureButton>
      {actions}
    </div>
    <Body className="ui-disclosure__body" id={id} hidden={!expanded}>{children}</Body>
  </Surface>;
}

export function Disclosure(props: Omit<PanelProps, "children"> & { children: ReactElement | ReactElement[] }) {
  return <DisclosurePanel {...props} framed />;
}

/** A single card containing prose, form fields, or a domain-specific view. */
export function DisclosureSection({ title, id, children }: { title?: string; id?: string; children: ReactNode }) {
  return (
    <Card id={id} className="ui-disclosure__section">
      {title && <p className="ui-disclosure__section-title">{title}</p>}
      {children}
    </Card>
  );
}

export function DisclosureList({ className = "", ...props }: ComponentPropsWithoutRef<"ul">) {
  return <ul {...props} className={`ui-disclosure__list ${className}`} />;
}

type DisclosureFact = { label: string; value: ReactNode; icon?: IconName; detail?: ReactNode };

export function DisclosureFacts({ title, rows, footnote }: { title: string; rows: readonly DisclosureFact[]; footnote?: Omit<DisclosureFact, "detail"> }) {
  const titleId = useId();
  return (
    <Card className="ui-disclosure__section ui-disclosure__fact-card">
      <p id={titleId} className="ui-disclosure__fact-title">{title}</p>
      <dl aria-labelledby={titleId} className="ui-disclosure__facts">
        {rows.map(({ label, value, icon, detail }) => (
          <div className="ui-disclosure__fact" key={label}>
            <dt>{icon && <Icon name={icon} width={16} aria-hidden />}{label}</dt>
            <dd>{value}{detail && <small>{detail}</small>}</dd>
          </div>
        ))}
        {footnote && (
          <div className="ui-disclosure__fact-footnote">
            <dt>{footnote.icon && <Icon name={footnote.icon} width={14} aria-hidden />}{footnote.label}</dt>
            <dd>{footnote.value}</dd>
          </div>
        )}
      </dl>
    </Card>
  );
}

type StatusItem = { label: string; value: ReactNode; icon: IconName; detail?: ReactNode };

export function DisclosureStatusCards({ items }: { items: readonly StatusItem[] }) {
  return (
    <dl className="ui-disclosure__statuses">
      {items.map(({ label, value, icon, detail }) => (
        <div className="ui-disclosure__status" key={label}>
          <dt><Icon name={icon} width={16} aria-hidden />{label}</dt>
          <dd>{value}{detail && <small>{detail}</small>}</dd>
        </div>
      ))}
    </dl>
  );
}

export function DisclosureNote({ children }: { children: ReactNode }) {
  return <div className="ui-disclosure__note"><Icon name="ph:info" width={16} aria-hidden /><p>{children}</p></div>;
}

type DisclosureAction = Pick<ButtonProps, "variant" | "onClick" | "disabled" | "loading" | "leadingIcon"> & { label: string };

export function DisclosureActions({ actions }: { actions: readonly DisclosureAction[] }) {
  return <div className="ui-disclosure__actions">{actions.map(({ label, ...props }) => <Button key={label} variant="secondary" size="sm" {...props}>{label}</Button>)}</div>;
}
