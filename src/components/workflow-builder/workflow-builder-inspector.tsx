"use client";

// Step inspector for the workflow builder (#6821). Fields come from the node
// catalog. Text fields commit on blur or Enter, so typing does not create one
// undo step per keystroke; selects and switches commit immediately.

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Switch } from "@opencoven/ui/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { IconButton } from "@/components/ui/icon-button";
import { StandardSelect } from "@/components/ui/select";
import { TextArea } from "@/components/ui/text-area";
import { TextInput } from "@/components/ui/text-input";
import { catalogNode, type FlowParamField } from "@/lib/flow/flow-catalog";
import type { FlowNode, FlowParamValue } from "@/lib/flow/flow-doc";
import { missingRequired, stepDescription } from "@/lib/flow/flow-builder-layout";
import { Icon } from "@/lib/icon";
import type { Familiar } from "@/lib/types";

type Props = {
  node: FlowNode;
  connections: ReactNode;
  familiars: readonly Familiar[];
  onRename: (name: string) => void;
  onParam: (key: string, value: FlowParamValue, label: string) => void;
  onToggleDisabled: () => void;
  onRemove: () => void;
  onClose: () => void;
};

export function WorkflowBuilderInspector({ node, connections, familiars, onRename, onParam, onToggleDisabled, onRemove, onClose }: Props) {
  const def = catalogNode(node.type);
  const headingId = useId();
  const panelRef = useRef<HTMLElement | null>(null);
  const missing = new Set(missingRequired(node));

  useEffect(() => {
    panelRef.current?.querySelector<HTMLElement>("input, textarea, button")?.focus({ preventScroll: true });
    // Focus moves into the inspector when a different step opens.
  }, [node.id]);

  return (
    <aside
      ref={panelRef}
      className="wfb-inspector"
      aria-labelledby={headingId}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <header className="wfb-inspector__head">
        <span className="wfb-step__icon" data-category={def?.category ?? "data"} aria-hidden="true">
          {def ? <Icon name={def.icon} /> : null}
        </span>
        <div className="wfb-inspector__titles">
          <h3 id={headingId} className="wfb-inspector__title">{node.name}</h3>
          <p className="wfb-inspector__subtitle">{stepDescription(node.type)}</p>
        </div>
        <IconButton icon="ph:x" aria-label="Close step settings" size="sm" variant="ghost" onClick={onClose} />
      </header>

      <div className="wfb-inspector__fields">
        <CommitTextField
          label="Step name"
          value={node.name}
          validate={(value) => value.trim() ? null : "Enter a step name."}
          onCommit={(value) => onRename(value.trim())}
        />
        {node.type === "trigger.schedule" ? (
          <p className="wfb-inspector__notice" role="note">
            <Icon name="ph:info" aria-hidden /> Connect one familiar, then save and choose Review activation under More workflow actions. Saving alone never schedules a run.
          </p>
        ) : null}
        {node.type === "trigger.webhook" && <p className="wfb-inspector__notice" role="note">Coven Automations cannot receive webhooks yet. Use Test with sample input.</p>}
        {connections}
        {def?.params.map((field) => (
          <ParamField
            key={`${node.id}:${field.key}`}
            field={field}
            value={node.params[field.key]}
            missing={missing.has(field.key)}
            familiars={familiars}
            onCommit={(value) => onParam(field.key, value, field.label)}
          />
        ))}
      </div>

      <footer className="wfb-inspector__foot">
        <label className="wfb-inspector__switch">
          <Switch checked={!node.disabled} onCheckedChange={onToggleDisabled} aria-label="Step enabled" />
          <span>{node.disabled ? "Disabled: skipped when the workflow runs" : "Enabled"}</span>
        </label>
        <Button size="sm" variant="danger-ghost" leadingIcon="ph:trash" onClick={onRemove}>
          Remove step
        </Button>
      </footer>
    </aside>
  );
}

function ParamField({
  field,
  value,
  missing,
  familiars,
  onCommit,
}: {
  field: FlowParamField;
  value: FlowParamValue | undefined;
  missing: boolean;
  familiars: readonly Familiar[];
  onCommit: (value: FlowParamValue) => void;
}) {
  const error = missing ? `Add ${field.label.toLowerCase()} before running the workflow.` : undefined;
  switch (field.control) {
    case "boolean":
      return (
        <Field label={field.label} description={field.help}>
          <Switch checked={value === true} onCheckedChange={(next) => onCommit(next === true)} aria-label={field.label} />
        </Field>
      );
    case "select":
      return (
        <div className="wfb-inspector__field">
          <span className="ui-field__label" aria-hidden="true">{field.label}</span>
          <StandardSelect
            label={field.label}
            value={String(value ?? field.default ?? field.options?.[0]?.value ?? "")}
            options={(field.options ?? []).map((option) => ({ value: option.value, label: option.label }))}
            onChange={(next) => onCommit(next)}
          />
        </div>
      );
    case "familiar":
      return (
        <div className="wfb-inspector__field">
          <span className="ui-field__label" aria-hidden="true">{field.label}</span>
          <StandardSelect
            label={field.label}
            value={typeof value === "string" ? value : ""}
            placeholder="Choose a familiar"
            options={familiars.map((familiar) => ({ value: familiar.id, label: familiar.display_name || familiar.id }))}
            onChange={(next) => onCommit(next)}
            aria-invalid={missing || undefined}
          />
          {error ? <p className="wfb-inspector__error" role="alert">{error}</p> : null}
        </div>
      );
    case "number":
      return (
        <CommitTextField
          label={field.label}
          inputMode="decimal"
          value={value === undefined ? "" : String(value)}
          placeholder={field.placeholder}
          description={field.help}
          error={error}
          validate={(next) => next.trim() && Number.isFinite(Number(next)) ? null : "Enter a number."}
          onCommit={(next) => onCommit(Number(next))}
        />
      );
    case "textarea":
    case "code":
    case "json":
      return (
        <CommitTextField
          multiline
          mono={field.control !== "textarea"}
          label={field.label}
          value={value === undefined ? "" : String(value)}
          placeholder={field.placeholder}
          description={field.help}
          error={error}
          validate={field.control === "json" ? validateJson : undefined}
          onCommit={(next) => onCommit(next)}
        />
      );
    default:
      return (
        <CommitTextField
          label={field.label}
          value={value === undefined ? "" : String(value)}
          placeholder={field.placeholder}
          description={field.help}
          error={error}
          onCommit={(next) => onCommit(next)}
        />
      );
  }
}

function validateJson(text: string): string | null {
  if (!text.trim()) return null;
  try {
    JSON.parse(text);
    return null;
  } catch {
    return "Enter valid JSON.";
  }
}

function CommitTextField({
  label,
  value,
  onCommit,
  placeholder,
  description,
  error,
  multiline = false,
  mono = false,
  inputMode,
  validate,
}: {
  label: string;
  value: string;
  onCommit: (value: string) => void;
  placeholder?: string;
  description?: string;
  error?: string;
  multiline?: boolean;
  mono?: boolean;
  inputMode?: "decimal";
  validate?: (value: string) => string | null;
}) {
  const [draft, setDraft] = useState(value);
  const [invalid, setInvalid] = useState<string | null>(null);
  // A familiar change or an undo replaces the value under the field.
  useEffect(() => {
    setDraft(value);
    setInvalid(null);
  }, [value]);
  const commit = () => {
    if (draft === value) {
      setInvalid(null);
      return;
    }
    const problem = validate?.(draft) ?? null;
    setInvalid(problem);
    if (!problem) onCommit(draft);
  };
  const shown = invalid ?? error;
  return (
    <Field label={label} description={description} error={shown}>
      {multiline ? (
        <TextArea
          value={draft}
          placeholder={placeholder}
          rows={mono ? 5 : 4}
          className={mono ? "wfb-inspector__mono" : undefined}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              commit();
            }
          }}
        />
      ) : (
        <TextInput
          value={draft}
          placeholder={placeholder}
          inputMode={inputMode}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commit();
            }
          }}
        />
      )}
    </Field>
  );
}
