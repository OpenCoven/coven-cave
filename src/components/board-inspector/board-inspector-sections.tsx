"use client";

import { useRef, useState } from "react";
import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { Input as CovenInput } from "@opencoven/ui/components/ui/input";
import { Icon } from "@/lib/icon";
import type { Card } from "@/lib/cave-board-types";
import type { CardPatch } from "@/lib/board-card-ops";
import { runningTimeoutBadge } from "@/lib/board-running-timeout";
import { usePausablePoll } from "@/lib/use-pausable-poll";
import { usePrefersReducedMotion } from "@/lib/use-prefers-reduced-motion";
import { attachmentIcon, fileToAttachment, hasDraggedFiles } from "@/lib/chat-attachments";

const DEFAULT_TIMEOUT_MS = 2 * 60 * 60 * 1000;
const MAX_CARD_ATTACHMENTS = 10;

function formatAttachmentSize(size?: number): string {
  if (size == null) return "";
  if (size < 1024) return `${size} B`;
  const kb = size / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

function safeHref(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function formatLinkLabel(value: string): string {
  try {
    const url = new URL(value);
    return `${url.hostname}${url.pathname}`.replace(/\/$/, "");
  } catch {
    return value;
  }
}

export function TimeoutBadge({ runningSince, timeoutMs }: { runningSince?: string; timeoutMs?: number }) {
  const [, setTick] = useState(0);
  // Re-render once a minute so the relative "running for…" text advances — paused
  // while the tab is hidden, refreshed on return (see usePausablePoll).
  usePausablePoll(() => setTick((n) => n + 1), 60_000);
  const now = Date.now();
  const timeout = timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const text = runningTimeoutBadge(runningSince, timeout, now);
  if (!text) return null;
  const over = runningSince ? now - new Date(runningSince).getTime() > timeout : false;
  return (
    <span className={`rounded border px-1.5 py-px text-[length:var(--text-2xs)] uppercase tracking-widest ${over ? "border-[color-mix(in_oklch,var(--color-danger)_40%,transparent)] bg-[color-mix(in_oklch,var(--color-danger)_10%,transparent)] text-[var(--color-danger)]" : "border-border bg-card text-muted-foreground"}`}>
      {text}
    </span>
  );
}

// ── Links ────────────────────────────────────────────────────────────────────
export function LinksSection({
  card,
  onPatch,
  onOpenUrl,
}: {
  card: Card;
  onPatch: (id: string, patch: CardPatch) => void;
  onOpenUrl?: (url: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const links = card.links ?? [];

  function isValidUrl(value: string): boolean {
    return value.startsWith("http://") || value.startsWith("https://");
  }

  function addLink() {
    const url = draft.trim();
    if (!url || !isValidUrl(url)) return;
    if (links.includes(url)) return;
    onPatch(card.id, { ops: { linkOps: [{ op: "add", value: url }] } });
    setDraft("");
    inputRef.current?.focus();
  }

  function deleteLink(url: string) {
    onPatch(card.id, { ops: { linkOps: [{ op: "remove", value: url }] } });
  }

  return (
    <div className="board-drawer-field">
      {/* Header row */}
      <div className="board-drawer-field-label [display:flex]! [align-items:center]! [gap:6px]!">
        <Icon name="ph:link-simple" width={12} />
        Links
        {links.length > 0 && (
          <span className="[font-size:var(--text-2xs)]! [color:var(--text-muted)]! [background:var(--bg-elevated)]! [border-radius:var(--radius-control)]! [padding:1px_6px]!">
            {links.length}
          </span>
        )}
      </div>

      {/* Link list */}
      {links.length > 0 && (
        <ul className="[display:flex]! [flex-direction:column]! [gap:2px]! [margin-bottom:var(--space-2)]!">
          {links.map((link) => {
            const href = safeHref(link);
            return (
              <li
                key={link}
                className="[display:flex]! [align-items:center]! [gap:var(--space-2)]! [padding:5px_var(--space-2)]! [border-radius:6px]! [background:var(--bg-elevated)]! [border:1px_solid_var(--border-hairline)]!"
              >
                <Icon name="ph:link-simple" width={10} className="shrink-0 text-[var(--text-muted)]" />
                {href ? (
                  <button
                    type="button"
                    onClick={() => onOpenUrl?.(href)}
                    title="Open in app browser"
                    className="link-item-anchor [flex:1]! [font-size:var(--text-sm)]! [color:var(--text-primary)]! [text-decoration:none]! [text-align:left]! [border:0]! [padding:0]! [background:transparent]! [cursor:pointer]! [overflow:hidden]! [text-overflow:ellipsis]! [white-space:nowrap]!"
                  >
                    {formatLinkLabel(link)}
                  </button>
                ) : (
                  <span className="[flex:1]! [font-size:var(--text-sm)]! [color:var(--text-primary)]! [overflow:hidden]! [text-overflow:ellipsis]! [white-space:nowrap]!">
                    {link}
                  </span>
                )}
                <span className="step-actions [display:flex]! [align-items:center]! [gap:2px]!">
                  <CovenButton
                    variant="destructive-ghost"
                    density="compact"
                    size="icon"
                    aria-label="Remove link"
                    type="button"
                    onClick={() => deleteLink(link)}
                    title="Remove link"
                  >
                    <Icon name="ph:x-bold" width={9} />
                  </CovenButton>
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {/* Add link input */}
      <div className="[display:flex]! [gap:6px]! [align-items:center]!">
        <CovenInput
          density="compact"
          aria-label="Link URL"
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); addLink(); } }}
          placeholder="Paste a URL…" className="flex-1"
        />
        <CovenButton
          variant="outline"
          density="compact"
          type="button"
          onClick={addLink}
          disabled={!draft.trim() || !isValidUrl(draft.trim())}
        >
          <Icon name="ph:plus-bold" width={11} />
          Add
        </CovenButton>
      </div>

      {/* CSS for hover reveal on link actions */}
      <style>{".link-item-anchor:hover { text-decoration: underline; } .step-actions { opacity: 0; transition: opacity 0.1s; } li:hover .step-actions, li:focus-within .step-actions { opacity: 1; } @media (prefers-reduced-motion: reduce) { .step-actions { transition: none; } }"}</style>
    </div>
  );
}

// ── Attachments ───────────────────────────────────────────────────────────────
// Files staged in a composer ride onto a card at creation; this section lets you
// add/remove them afterward. New files are converted client-side (fileToAttachment)
// and PATCHed — the server re-normalizes them lean (base64 image payloads stripped),
// so the same file → attachment pipeline as the composer, and an edit can't bloat
// cave-board.json.
export function AttachmentsSection({
  card,
  onPatch,
}: {
  card: Card;
  onPatch: (id: string, patch: CardPatch) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  // Drop-to-attach (parity with the home composer): dragDepthRef counts
  // enter/leave pairs so crossing child elements doesn't flicker the armed state.
  const [dropActive, setDropActive] = useState(false);
  const dragDepthRef = useRef(0);
  const attachments = card.attachments ?? [];
  const atCap = attachments.length >= MAX_CARD_ATTACHMENTS;

  async function addFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    const room = Math.max(0, MAX_CARD_ATTACHMENTS - attachments.length);
    if (room === 0) return;
    setBusy(true);
    const picked = Array.from(files).slice(0, room);
    const converted = await Promise.all(picked.map((file) => fileToAttachment(file)))
      .finally(() => setBusy(false));
    // Drop the composer-only `id`; the server re-normalizes to the lean shape.
    onPatch(card.id, {
      ops: { attachmentOps: [{ op: "add", attachments: converted.map(({ id: _id, ...rest }) => rest) }] },
    });
  }

  function removeAt(index: number) {
    const name = attachments[index]?.name;
    if (name) onPatch(card.id, { ops: { attachmentOps: [{ op: "remove", name }] } });
  }

  return (
    <div
      className="board-drawer-field"
      data-drop-active={dropActive || undefined}
      style={dropActive ? { outline: "1.5px dashed var(--accent-presence)", outlineOffset: 2, borderRadius: 8 } : undefined}
      onDragEnter={(e) => {
        if (!hasDraggedFiles(e.dataTransfer.types)) return;
        e.preventDefault();
        e.stopPropagation();
        if (busy || atCap) return;
        dragDepthRef.current += 1;
        setDropActive(true);
      }}
      onDragOver={(e) => {
        if (!hasDraggedFiles(e.dataTransfer.types)) return;
        e.preventDefault();
        e.stopPropagation();
        if (busy || atCap) return;
      }}
      onDragLeave={(e) => {
        if (!hasDraggedFiles(e.dataTransfer.types)) return;
        e.stopPropagation();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDropActive(false);
      }}
      onDrop={(e) => {
        dragDepthRef.current = 0;
        setDropActive(false);
        if (!hasDraggedFiles(e.dataTransfer.types)) return;
        e.preventDefault();
        e.stopPropagation();
        if (busy || atCap) return;
        void addFiles(e.dataTransfer.files);
      }}
    >
      <div className="board-drawer-field-label [display:flex]! [align-items:center]! [gap:6px]!">
        <Icon name="ph:paperclip" width={12} />
        Attachments
        {attachments.length > 0 && (
          <span className="[font-size:var(--text-2xs)]! [color:var(--text-muted)]! [background:var(--bg-elevated)]! [border-radius:var(--radius-control)]! [padding:1px_6px]!">
            {attachments.length}
          </span>
        )}
      </div>
      {attachments.length > 0 && (
        <ul className="[display:flex]! [flex-direction:column]! [gap:2px]! [margin-bottom:var(--space-2)]!">
          {attachments.map((att, i) => (
            <li
              key={`${att.name}-${i}`}
              className="[display:flex]! [align-items:center]! [gap:var(--space-2)]! [padding:5px_var(--space-2)]! [border-radius:6px]! [background:var(--bg-elevated)]! [border:1px_solid_var(--border-hairline)]!"
            >
              <Icon name={attachmentIcon(att)} width={11} className="shrink-0 text-[var(--text-muted)]" />
              <span className="[flex:1]! [font-size:var(--text-sm)]! [color:var(--text-primary)]! [overflow:hidden]! [text-overflow:ellipsis]! [white-space:nowrap]!" title={att.name}>
                {att.name}
              </span>
              <span className="[font-size:var(--text-2xs)]! [color:var(--text-muted)]! [flex-shrink:0]!">
                {formatAttachmentSize(att.size)}
              </span>
              <CovenButton
                variant="destructive-ghost"
                density="compact"
                size="icon"
                type="button"
                onClick={() => removeAt(i)}
                title={`Remove ${att.name}`}
                aria-label={`Remove ${att.name}`}
              >
                <Icon name="ph:x-bold" width={9} />
              </CovenButton>
            </li>
          ))}
        </ul>
      )}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }}
      />
      <CovenButton
        variant="outline"
        density="compact"
        type="button"
        onClick={() => fileInputRef.current?.click()}
        disabled={busy || atCap}
        title={atCap ? `Attachment limit reached (${MAX_CARD_ATTACHMENTS})` : "Attach files to this task — or drop them onto this section"}
      >
        <Icon name="ph:paperclip" width={11} />
        {busy ? "Adding…" : atCap ? "Limit reached" : dropActive ? "Drop files to attach" : "Add files"}
      </CovenButton>
    </div>
  );
}

// ── Steps ─────────────────────────────────────────────────────────────────────
export function StepsSection({
  card,
  onPatch,
}: {
  card: Card;
  onPatch: (id: string, patch: CardPatch) => void;
}) {
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const reducedMotion = usePrefersReducedMotion();

  const steps = card.steps ?? [];
  const doneCount = steps.filter((s) => s.done).length;
  const total = steps.length;
  const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;

  function addStep() {
    const text = draft.trim();
    if (!text) return;
    // Pre-generate the id so the optimistic step and the persisted one match.
    onPatch(card.id, { ops: { stepOps: [{ op: "add", text, id: crypto.randomUUID() }] } });
    setDraft("");
    inputRef.current?.focus();
  }

  function toggleStep(id: string) {
    onPatch(card.id, { ops: { stepOps: [{ op: "toggle", id }] } });
  }

  function deleteStep(id: string) {
    onPatch(card.id, { ops: { stepOps: [{ op: "remove", id }] } });
  }

  // Schedule a step on the Gantt (group-by-task). Empty string clears the date.
  function setStepDate(id: string, field: "startDate" | "endDate", value: string) {
    onPatch(card.id, { ops: { stepOps: [{ op: "setDate", id, field, value: value || null }] } });
  }

  function reorderStep(id: string, dir: -1 | 1) {
    const idx = steps.findIndex((s) => s.id === id);
    const swap = idx + dir;
    if (idx < 0 || swap < 0 || swap >= steps.length) return;
    onPatch(card.id, { ops: { stepOps: [{ op: "reorder", id, dir }] } });
  }

  return (
    <div className="board-drawer-field">
      {/* Header row */}
      <div className="board-drawer-field-label [display:flex]! [align-items:center]! [justify-content:space-between]! [gap:var(--space-2)]!">
        <span className="[display:flex]! [align-items:center]! [gap:6px]!">
          <Icon name="ph:list-checks-bold" width={12} />
          Steps
          {total > 0 && (
            <span className="[font-size:var(--text-2xs)]! [color:var(--text-muted)]! [background:var(--bg-elevated)]! [border-radius:var(--radius-control)]! [padding:1px_6px]!">
              {doneCount}/{total}
            </span>
          )}
        </span>
        {total > 0 && (
          <span style={{ fontSize: 10, color: pct === 100 ? "var(--color-success)" : "var(--text-muted)" }}>
            {pct}%
          </span>
        )}
      </div>

      {/* Progress bar */}
      {total > 0 && (
        <div className="[height:2px]! [border-radius:2px]! [background:var(--border-hairline)]! [margin-bottom:var(--space-2)]! [overflow:hidden]!">
          <div style={{
            height: "100%",
            width: pct + "%",
            background: pct === 100 ? "var(--color-success)" : "var(--accent-presence)",
            transition: reducedMotion ? "none" : "width 0.2s ease, background 0.2s ease",
          }} />
        </div>
      )}

      {/* Step list */}
      {steps.length > 0 && (
        <ul className="[display:flex]! [flex-direction:column]! [gap:2px]! [margin-bottom:var(--space-2)]!">
          {steps.map((step, i) => (
            <li
              key={step.id}
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "flex-start",
                gap: 8,
                padding: "6px 8px",
                borderRadius: 6,
                background: step.done ? "color-mix(in oklab, var(--color-success) 6%, var(--bg-elevated))" : "var(--bg-elevated)",
                border: "1px solid var(--border-hairline)",
              }}
            >
              {/* Checkbox */}
              <button
                type="button"
                role="checkbox"
                aria-checked={step.done}
                aria-label={step.text || "Step"}
                onClick={() => toggleStep(step.id)}
                style={{
                  flexShrink: 0,
                  marginTop: 1,
                  width: 15,
                  height: 15,
                  borderRadius: 4,
                  border: step.done ? "none" : "1.5px solid var(--border-strong)",
                  background: step.done ? "var(--color-success)" : "transparent",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                  transition: reducedMotion ? "none" : "background 0.15s",
                }}
                title={step.done ? "Mark incomplete" : "Mark complete"}
              >
                {step.done && <Icon name="ph:check-bold" width={9} className="text-[var(--color-success-foreground)]" />}
              </button>

              {/* Text */}
              <span style={{
                flex: 1,
                fontSize: 12,
                lineHeight: 1.5,
                color: step.done ? "var(--text-muted)" : "var(--text-primary)",
                textDecoration: step.done ? "line-through" : "none",
                wordBreak: "break-word",
              }}>
                {step.text}
              </span>

              {/* Actions */}
              <span className="step-actions [display:flex]! [gap:2px]! [flex-shrink:0]!">
                {i > 0 && (
                  <CovenButton variant="ghost" density="compact" size="icon" aria-label="Move up" type="button"
                    onClick={() => reorderStep(step.id, -1)} title="Move up">
                    <Icon name="ph:arrow-up-bold" width={9} />
                  </CovenButton>
                )}
                {i < steps.length - 1 && (
                  <CovenButton variant="ghost" density="compact" size="icon" aria-label="Move down" type="button"
                    onClick={() => reorderStep(step.id, 1)} title="Move down">
                    <Icon name="ph:arrow-down-bold" width={9} />
                  </CovenButton>
                )}
                <CovenButton variant="destructive-ghost" density="compact" size="icon" aria-label="Delete step" type="button"
                  onClick={() => deleteStep(step.id)} title="Delete step">
                  <Icon name="ph:x-bold" width={9} />
                </CovenButton>
              </span>

              {/* Step schedule — places this step on the Gantt under "group by Task". */}
              <div className="[display:flex]! [flex-basis:100%]! [gap:6px]! [align-items:center]! [padding-left:23px]!">
                <CovenInput
                  density="compact"
                  type="date"
                  aria-label={`Start date for step: ${step.text}`}
                  value={step.startDate ?? ""}
                  onChange={(e) => setStepDate(step.id, "startDate", e.target.value)} className="w-auto"
                />
                <Icon name="ph:arrow-right" className="[font-size:var(--text-xs)]! [color:var(--text-muted)]!" />
                <CovenInput
                  density="compact"
                  type="date"
                  aria-label={`End date for step: ${step.text}`}
                  value={step.endDate ?? ""}
                  onChange={(e) => setStepDate(step.id, "endDate", e.target.value)} className="w-auto"
                />
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* Add step input */}
      <div className="[display:flex]! [gap:6px]! [align-items:center]!">
        <CovenInput
          density="compact"
          aria-label="Add a step"
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); addStep(); } }}
          placeholder="Add a step…" className="flex-1"
        />
        <CovenButton
          variant="outline"
          density="compact"
          type="button"
          onClick={addStep}
          disabled={!draft.trim()}
        >
          <Icon name="ph:plus-bold" width={11} />
          Add
        </CovenButton>
      </div>

      {/* CSS for hover reveal on step actions */}
      <style>{".step-actions { opacity: 0; transition: opacity 0.1s; } li:hover .step-actions, li:focus-within .step-actions { opacity: 1; }"}</style>
    </div>
  );
}
