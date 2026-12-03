"use client";

import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { Card } from "@opencoven/ui/components/ui/card";
import { Disclosure as CovenDisclosure } from "@opencoven/ui/components/ui/disclosure";
import { useId, type ComponentPropsWithRef, type ComponentPropsWithoutRef, type ReactElement, type ReactNode } from "react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Icon, type IconName } from "@/lib/icon";

type Props = Omit<ComponentPropsWithoutRef<"details">, "children"> & {
  summary: ReactNode;
  preview?: ReactNode;
  children: ReactElement | ReactElement[];
};

function DisclosureCaption({ summary, preview }: Pick<Props, "summary" | "preview">) {
  return (
    <>
      <span className="ui-disclosure__label">{summary}</span>
      {preview != null && <span className="ui-disclosure__preview">{preview}</span>}
      <Icon className="ui-disclosure__caret" name="ph:caret-down" width={16} aria-hidden />
    </>
  );
}

/** For expandable sections whose parent owns the open state and adjacent controls. */
export function DisclosureButton({ expanded, children, preview, className = "", ...props }: ComponentPropsWithRef<"button"> & { expanded: boolean; preview?: ReactNode }) {
  return (
    <CovenButton variant="ghost" {...props} type="button" className={`ui-disclosure__trigger focus-ring ${className}`} aria-expanded={expanded}>
      <DisclosureCaption summary={children} preview={preview} />
    </CovenButton>
  );
}

export function Disclosure({ summary, preview, children, className = "", onKeyDown, ...props }: Props) {
  return (
    <CovenDisclosure {...props} onKeyDown={onKeyDown}
      className={`ui-disclosure ${className}`}
      summaryClassName="ui-disclosure__trigger focus-ring"
      bodyClassName="ui-disclosure__body"
      summary={<DisclosureCaption summary={summary} preview={preview} />}
    >
      {children}
    </CovenDisclosure>
  );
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
