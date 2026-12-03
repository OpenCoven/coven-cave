"use client";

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
    <button {...props} type="button" className={`ui-disclosure__trigger focus-ring ${className}`} aria-expanded={expanded}>
      <DisclosureCaption summary={children} preview={preview} />
    </button>
  );
}

export function Disclosure({ summary, preview, children, className = "", onKeyDown, ...props }: Props) {
  return (
    <details {...props} className={`ui-disclosure ${className}`} onKeyDown={(event) => {
      onKeyDown?.(event);
      if (event.defaultPrevented || event.key !== "Escape" || !event.currentTarget.open) return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.open = false;
      event.currentTarget.querySelector<HTMLElement>(":scope > summary")?.focus();
    }}>
      <summary className="ui-disclosure__trigger focus-ring">
        <DisclosureCaption summary={summary} preview={preview} />
      </summary>
      <div className="ui-disclosure__body">{children}</div>
    </details>
  );
}


/** A single card containing prose, form fields, or a domain-specific view. */
export function DisclosureSection({ title, id, children }: { title?: string; id?: string; children: ReactNode }) {
  return (
    <div id={id} className="ui-disclosure__section">
      {title && <p className="ui-disclosure__section-title">{title}</p>}
      {children}
    </div>
  );
}

export function DisclosureList({ className = "", ...props }: ComponentPropsWithoutRef<"ul">) {
  return <ul {...props} className={`ui-disclosure__list ${className}`} />;
}

type DisclosureFact = { label: string; value: ReactNode; icon?: IconName; detail?: ReactNode };

export function DisclosureFacts({ title, rows, footnote }: { title: string; rows: readonly DisclosureFact[]; footnote?: Omit<DisclosureFact, "detail"> }) {
  const titleId = useId();
  return (
    <div className="ui-disclosure__section ui-disclosure__fact-card">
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
    </div>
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
