"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { AccessFixActions } from "@/components/chat-access-bar";
import { ComposerModelPopover, runtimeModelLabel } from "@/components/composer-runtime-chip";
import { HarnessAuthVaultButton } from "@/components/harness-auth-vault-button";
import { HarnessFixActions } from "@/components/harness-fix-actions";
import type { ComposerModelInventory } from "@/components/model-inventory-feedback";
import { useAnnouncer } from "@/components/ui/live-region";
import type { AccessFixAction } from "@/lib/chat-access-escape";
import type { ToolStatus } from "@/lib/chat-tool-state";
import { parseHarnessFailure, parseHarnessAuthFailure, type HarnessAuthFailure } from "@/lib/harness-failure";
import { Icon } from "@/lib/icon";
import { localCodexBackendInfo, type LocalCodexRefusalCode } from "@/lib/local-codex";
import type { RuntimeModelOption } from "@/lib/runtime-models";
import { useCopy } from "@/lib/use-copy";
import { fmtDuration } from "./chat-view-tool-blocks";

const HarnessAuthTerminal = dynamic(
  () => import("@/components/harness-auth-terminal").then((m) => m.HarnessAuthTerminal),
  { ssr: false },
);

export type ErrorStripTool = { id: string; name: string; input?: string; output?: string; status: ToolStatus; durationMs?: number };
export type ErrorStripStep = { id: string; label: string; detail?: string; status: "running" | "done" | "notice" | "error" };
export type ErrorStripTurn = { tools?: ErrorStripTool[]; progress?: ErrorStripStep[]; lifecycle?: string };

/** Only display fixed server output or a strictly validated redacted launch
 * record. Progress detail normally can contain project output. */
export function safeRuntimeProcessDetail(step: ErrorStripStep): string | null {
  if (!step.detail) return null;
  if (step.id === "runtime-process") {
    const match = /^Exit code (\d+); (runtime diagnostic output was withheld to protect local data|the runtime did not emit an error message)\.$/.exec(step.detail);
    return match ? `Exit code ${match[1]}. ${match[2]}.` : null;
  }
  if (step.id !== "runtime-launch-diagnostics") return null;
  try {
    const value = JSON.parse(step.detail) as {
      schemaVersion?: unknown; runner?: unknown; privacy?: unknown; failure?: { kind?: unknown; exitCode?: unknown; emittedDiagnostic?: unknown };
      launcher?: { command?: unknown; availability?: unknown; source?: unknown; pathEntryIndex?: unknown; installKind?: unknown };
      adapter?: { command?: unknown; availability?: unknown; source?: unknown; pathEntryIndex?: unknown; installKind?: unknown };
    };
    const command = (entry: typeof value.launcher): string | null => {
      if (!entry || !["coven", "codex"].includes(String(entry.command))) return null;
      if (!["ready", "missing", "unlaunchable", "probe_failed", "unsupported_runtime"].includes(String(entry.availability))) return null;
      if (!["absolute-command", "PATH", "coven-adapter", "unresolved"].includes(String(entry.source))) return null;
      if (entry.pathEntryIndex !== undefined && (!Number.isInteger(entry.pathEntryIndex) || Number(entry.pathEntryIndex) < 0 || Number(entry.pathEntryIndex) >= 512)) return null;
      if (entry.pathEntryIndex !== undefined && entry.source !== "PATH") return null;
      if (entry.installKind !== undefined && !["managed", "node-package", "system", "user-local", "custom"].includes(String(entry.installKind))) return null;
      const index = entry.pathEntryIndex === undefined ? "" : `, PATH entry ${entry.pathEntryIndex}`;
      const install = entry.installKind === undefined ? "" : `, ${entry.installKind}`;
      return `${entry.command}: ${entry.availability} via ${entry.source}${index}${install}`;
    };
    if (
      value.schemaVersion !== 1 ||
      value.privacy !== "paths-and-environment-values-redacted" ||
      !["coven", "codex", "claude"].includes(String(value.runner)) ||
      !value.failure ||
      value.failure.kind !== "process-exit" ||
      (value.failure.exitCode !== null && !Number.isInteger(value.failure.exitCode)) ||
      typeof value.failure.emittedDiagnostic !== "boolean"
    ) return null;
    const exit = value.failure.exitCode === null ? "exit code unavailable" : `exit code ${value.failure.exitCode}`;
    const entries = [command(value.launcher), command(value.adapter)].filter((entry): entry is string => Boolean(entry));
    return entries.length ? `${exit}; ${entries.join("; ")}.` : exit;
  } catch {
    return null;
  }
}

/** Inline error/debug strip between the transcript and the composer. Shows the
 *  latest chat error message + code plus metadata-only failure diagnostics.
 *  Tool input/output and step detail can contain project content, paths, or
 *  credentials, so they are deliberately never rendered or copied here.
 *  Auto-expands on every new error (keyed on `errorSeq`). */
export function ChatErrorStrip({
  message,
  code,
  errorSeq,
  failingTurn,
  canRetry,
  busy,
  onRetry,
  onOpenDebug,
  onOpenSetup,
  authFamiliarId,
  onDismiss,
  addProjectLabel,
  addingProject,
  onAddProject,
  onOpenProjects,
  onConfirmFolder,
  confirmingFolder,
  onUseHarness,
  harnessId,
  pickProjectOptions,
  onPickProject,
  onRegisterProject,
  onStopEarlierRun,
  usageLimitModel,
  modelOptions,
  modelInventory,
  onRetryWithModel,
  onManageUsage,
  localRefusal,
  accessFix,
}: {
  message: string;
  /** Access refusal fix row (#6445): actions that can clear it, never one that can't. */
  accessFix?: {
    actions: AccessFixAction[];
    familiarName: string;
    projectName: string | null;
    /** The actions cover every way out, so the plain Retry (which can only fail again) is hidden. */
    replacesRetry: boolean;
    busy: boolean;
    onGrantWriteAndRetry: () => void;
    onRetryExplore: () => void;
    onRetryBuild: () => void;
    onOpenProjectAccess: () => void;
  };
  code?: string;
  errorSeq: number;
  failingTurn: ErrorStripTurn | null;
  canRetry: boolean;
  busy: boolean;
  onRetry: () => void;
  onOpenDebug: () => void;
  onDismiss: () => void;
  /** When set, this failure was a 403 project-access denial: render a primary
   *  action that registers the chat's cwd as a project and retries. */
  addProjectLabel?: string;
  addingProject?: boolean;
  onAddProject?: () => void;
  /** When set, the chat's project folder is gone (project_root_unavailable):
   *  render a primary action that opens the Projects tab to re-point it (cave-ivcc). */
  onOpenProjects?: () => void;
  /** When set, the server refused an unconfirmed project folder and named the
   *  project: render a primary action that confirms that folder in place
   *  (the settings Touch ID ceremony) and retries (#6560). */
  onConfirmFolder?: () => void;
  confirmingFolder?: boolean;
  /** Switch the familiar to this harness and retry (harness-failure fix row). */
  onUseHarness?: (harnessId: string) => void | Promise<void>;
  /** Open the Setup wizard overlay (soft, not a route change) when the coven
   *  CLI is unresolvable — the composer message is preserved for retry (#2618). */
  onOpenSetup?: () => void;
  authFamiliarId?: string;
  /** The runtime the failing send used — lets the auth-failure fix row name
   *  it and offer its exact login command (cave-f6ol). */
  harnessId?: string | null;
  /** When set, this failure was a 400 project_root_required: the chat has no
   *  root anywhere. Render an inline registered-project picker; choosing one
   *  adopts it for the chat and retries the failed send there (cave-yjnr). */
  pickProjectOptions?: { id: string; name: string }[];
  onPickProject?: (projectId: string) => void;
  /** Zero registered projects: the inline resolve is registering a folder —
   *  opens the shared add-project flow (native picker + web fallback). */
  onRegisterProject?: () => void;
  /** When set, the send was refused with 409 chat_run_active: render an
   *  action that stops the earlier run this view no longer tracks. */
  onStopEarlierRun?: () => void;
  /** Usage-limit recovery (#5938): the Cave model id the failed send asked
   *  for (null = runtime default), the runtime's inventory to pick another
   *  from, and the one-turn retry. The strip never re-sends the same model. */
  usageLimitModel?: string | null;
  modelOptions?: RuntimeModelOption[];
  modelInventory?: ComposerModelInventory;
  onRetryWithModel?: (modelId: string) => void;
  /** Opens the runtime vendor's usage page through the host's URL path. */
  onManageUsage?: () => void;
  /** The send was refused for a local session before anything ran (#6095). */
  localRefusal?: LocalCodexRefusalCode;
}) {
  const { copied, copy } = useCopy();
  const usageLimit = code === "harness_usage_limit";
  const erroredTools = (failingTurn?.tools ?? []).filter((t) => t.status === "error");
  const erroredSteps = (failingTurn?.progress ?? []).filter((p) => p.status === "error");
  // The refused `connect` step only repeats the message above, so it says
  // that instead of claiming detail is withheld. It applies only while the
  // message still names the refusal; every other step keeps the fallback.
  const refusalShown = Boolean(localRefusal && message.includes(localRefusal));
  const hasDetail = Boolean(code) || erroredTools.length > 0 || erroredSteps.length > 0;
  const [open, setOpen] = useState(true);
  // Re-expand whenever a *new* error fires so the latest detail is front-and-centre.
  useEffect(() => {
    setOpen(true);
  }, [errorSeq]);

  // Keep the unredacted failure context in-memory solely for established
  // recovery classification (adapter switch and sign-in remediation). It must
  // never be rendered, copied, or included in telemetry/diagnostics.
  const recoveryText = useMemo(() => {
    const lines: string[] = [message];
    if (code) lines.push(`code: ${code}`);
    for (const t of erroredTools) {
      const dur = fmtDuration(t.durationMs);
      lines.push(`\ntool: ${t.name} ✗ error${dur ? ` (${dur})` : ""}`);
      if (t.input) lines.push(t.input);
      if (t.output) lines.push(t.output);
    }
    for (const p of erroredSteps) {
      lines.push(`\nstep: ${p.label} ✗ error`);
      if (p.detail) lines.push(p.detail);
    }
    return lines.join("\n");
  }, [message, code, erroredTools, erroredSteps]);

  // This is the only diagnostic text that leaves the component. Keep it
  // deliberately structural: no dynamic tool names, input, output, labels,
  // or error detail can cross this boundary.
  const detailText = useMemo(() => {
    const lines: string[] = ["Chat request did not complete."];
    if (code && /^[a-z0-9_]{1,80}$/i.test(code)) lines.push(`code: ${code}`);
    if (erroredTools.length) lines.push(`failed tools: ${erroredTools.length}`);
    if (erroredSteps.length) lines.push(`failed steps: ${erroredSteps.length}`);
    return lines.join("\n");
  }, [code, erroredTools.length, erroredSteps.length]);

  // Harness/runtime failures get an inline fix row (switch adapter / copy the
  // quoted `coven adapter …` commands) instead of ending at the message.
  const harnessFailure = useMemo(
    () => code === "harness_auth_required" || usageLimit ? null : parseHarnessFailure(recoveryText),
    [code, recoveryText, usageLimit],
  );
  // Sign-in failures land here at the FIRST message (the wizard greens on
  // install, never auth) — surface the runtime's login command instead of
  // ending at raw stderr (cave-f6ol).
  const authFailure = useMemo(
    () => usageLimit ? null : parseHarnessAuthFailure(
      code === "harness_auth_required" || code === "runtime_signed_out" ? "authentication required"
        : code === "harness_auth_configuration_required" ? "api key missing" : recoveryText,
      harnessId,
    ),
    [code, recoveryText, harnessId, usageLimit],
  );
  // A preflight-confirmed missing runtime (or the legacy Coven ENOENT path)
  // gets a soft Setup recovery instead of a bare error + generic Retry. The
  // message stays in the composer for retry (#2618, #3862).
  const runtimeMissing = useMemo(
    () =>
      code === "runtime_missing"
      || /Coven CLI (?:not found on PATH|was found as a Windows launcher shim|is installed as a Windows command shim)/i.test(message)
      || /Windows PowerShell was not found at its system location, so Coven CLI cannot be launched/i.test(message)
      || code === "ENOENT",
    [message, code],
  );

  const btn =
    "focus-ring inline-flex shrink-0 items-center gap-1 rounded-md border border-[color-mix(in_oklch,var(--color-warning)_42%,transparent)] bg-[var(--bg-base)]/35 px-2 py-1 text-[length:var(--text-xs)] font-medium text-[var(--color-warning)] transition-colors hover:bg-[var(--bg-raised)] disabled:opacity-40";
  // The one primary action a fix row may carry (same accent as "Add project").
  const primaryBtn =
    "focus-ring inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--accent-presence)]/50 bg-[color-mix(in_oklch,var(--accent-presence)_16%,transparent)] px-2 py-1 text-[length:var(--text-xs)] font-semibold text-[var(--accent-presence)] transition-colors hover:bg-[color-mix(in_oklch,var(--accent-presence)_24%,transparent)] disabled:opacity-40";
  const pre =
    "max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-r border-l-2 border-[color-mix(in_oklch,var(--color-warning)_45%,transparent)] bg-[var(--bg-base)]/45 px-2.5 py-1.5 font-mono text-[length:var(--text-xs)] leading-relaxed text-[var(--text-secondary)]";
  // Small mono kicker naming which tool/step produced the quoted reason below.
  const kicker =
    "mb-1 font-mono text-[length:var(--text-2xs)] font-medium tracking-wide text-[color-mix(in_oklch,var(--color-warning)_72%,var(--text-secondary))]";

  return (
    <div
      role="alert"
      className="cave-chat-error-strip shrink-0 border-t border-[color-mix(in_oklch,var(--color-warning)_40%,transparent)] bg-[color-mix(in_oklch,var(--color-warning)_14%,transparent)] text-[var(--color-warning)]"
    >
      <div className="mx-auto w-full max-w-[var(--cave-chat-measure)]">
      {/* The row wraps so the code badge and buttons never squeeze the
          reason to zero width in a phone composer (#6445). */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-5 py-2 text-xs">
        <Icon name="ph:warning-fill" width={13} aria-hidden className="shrink-0" />
        <span className="min-w-0 flex-1 basis-56 break-words font-medium">{message}</span>
        {code && code !== "runtime_signed_out" && code !== "harness_auth_required" && code !== "harness_auth_configuration_required" && !usageLimit ? (
          <span className="shrink-0 rounded border border-[color-mix(in_oklch,var(--color-warning)_42%,transparent)] bg-[var(--bg-base)]/35 px-1.5 py-0.5 font-mono text-[length:var(--text-2xs)]">
            {code}
          </span>
        ) : null}
        {/* Six buttons are wider than a phone: they wrap, so Dismiss stays reachable. */}
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          {hasDetail ? (
            <button data-disclosure-trigger="" type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className={btn}>

              {open ? "Hide" : "Details"}
            </button>
          ) : null}
          <button type="button" onClick={() => copy(detailText)} className={btn}>
            <Icon name={copied ? "ph:check-bold" : "ph:copy"} width={11} aria-hidden />
            {copied ? "Copied" : "Copy"}
          </button>
          <button type="button" onClick={onOpenDebug} className={btn}>
            <Icon name="ph:bug-bold" width={11} aria-hidden />
            Debug
          </button>
          {onAddProject ? (
            <button
              type="button"
              onClick={onAddProject}
              disabled={addingProject}
              className="focus-ring inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--accent-presence)]/50 bg-[color-mix(in_oklch,var(--accent-presence)_16%,transparent)] px-2 py-1 text-[length:var(--text-xs)] font-semibold text-[var(--accent-presence)] transition-colors hover:bg-[color-mix(in_oklch,var(--accent-presence)_24%,transparent)] disabled:opacity-40"
            >
              <Icon name={addingProject ? "ph:arrows-clockwise" : "ph:folders-bold"} width={11} className={addingProject ? "animate-spin" : undefined} aria-hidden />
              {addingProject ? "Adding…" : (addProjectLabel ?? "Add project")}
            </button>
          ) : null}
          {onConfirmFolder ? (
            <button
              type="button"
              onClick={onConfirmFolder}
              disabled={confirmingFolder || busy}
              className={primaryBtn}
            >
              <Icon name={confirmingFolder ? "ph:arrows-clockwise" : "ph:seal-check"} width={11} className={confirmingFolder ? "animate-spin" : undefined} aria-hidden />
              {confirmingFolder ? "Confirming…" : "Confirm folder"}
            </button>
          ) : null}
          {onOpenProjects ? (
            <button
              type="button"
              onClick={onOpenProjects}
              className="focus-ring inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--accent-presence)]/50 bg-[color-mix(in_oklch,var(--accent-presence)_16%,transparent)] px-2 py-1 text-[length:var(--text-xs)] font-semibold text-[var(--accent-presence)] transition-colors hover:bg-[color-mix(in_oklch,var(--accent-presence)_24%,transparent)]"
            >
              <Icon name="ph:folders-bold" width={11} aria-hidden />
              Open projects
            </button>
          ) : null}
          {onStopEarlierRun ? (
            <button type="button" onClick={onStopEarlierRun} className={btn}>
              <Icon name="ph:stop-fill" width={11} aria-hidden />
              Stop earlier turn
            </button>
          ) : null}
          {canRetry && !usageLimit && !(accessFix?.replacesRetry && accessFix.actions.length) ? (
            <button type="button" onClick={onRetry} disabled={busy} className={btn}>
              <Icon name="ph:arrow-clockwise" width={11} aria-hidden />
              Retry
            </button>
          ) : null}
          <button type="button" onClick={onDismiss} aria-label="Dismiss error" className={btn}>
            <Icon name="ph:x-bold" width={11} aria-hidden />
          </button>
        </div>
      </div>
      {accessFix?.actions.length ? (
        <AccessFixActions
          actions={accessFix.actions}
          familiarName={accessFix.familiarName}
          projectName={accessFix.projectName}
          busy={accessFix.busy}
          onGrantWriteAndRetry={accessFix.onGrantWriteAndRetry}
          onRetryExplore={accessFix.onRetryExplore}
          onRetryBuild={accessFix.onRetryBuild}
          onOpenProjectAccess={accessFix.onOpenProjectAccess}
          buttonClassName={btn}
          primaryClassName={primaryBtn}
        />
      ) : null}
      {code === "harness_empty_response" && onOpenSetup ? (
        <div className="px-5 pb-2">
          <button type="button" className={primaryBtn} onClick={onOpenSetup}>Open Setup</button>
        </div>
      ) : null}
      {usageLimit && onRetryWithModel ? (
        <UsageLimitFixRow
          model={usageLimitModel ?? null}
          harnessId={harnessId ?? null}
          modelOptions={modelOptions ?? []}
          modelInventory={modelInventory}
          busy={busy}
          onPickModel={onRetryWithModel}
          onManageUsage={onManageUsage}
          buttonClassName={btn}
          primaryClassName={primaryBtn}
        />
      ) : null}
      {harnessFailure ? (
        <HarnessFixActions
          failure={harnessFailure}
          busy={busy}
          onUseHarness={onUseHarness}
          buttonClassName={btn}
          className="px-5 pb-2"
        />
      ) : null}
      {!harnessFailure && authFailure ? (
        <AuthFixRow
          failure={authFailure}
          canConnect={code === "harness_auth_required" || code === "runtime_signed_out"}
          authFamiliarId={authFamiliarId}
          buttonClassName={btn}
        />
      ) : null}
      {!harnessFailure && !authFailure && runtimeMissing ? (
        <div className="flex flex-wrap items-center gap-2 px-5 pb-2 text-[length:var(--text-xs)]">
          <span className="min-w-0">
            This runtime isn&apos;t resolvable from the app&apos;s environment. Open Setup to install or repair
            it, then retry — your message is kept.
          </span>
          <button type="button" onClick={onOpenSetup} className={btn}>
            <Icon name="ph:wrench" width={11} aria-hidden />
            Open Setup
          </button>
        </div>
      ) : null}
      {!harnessFailure && !authFailure && !runtimeMissing && onPickProject && pickProjectOptions ? (
        <div className="flex flex-wrap items-center gap-2 px-5 pb-2 text-[length:var(--text-xs)]">
          {pickProjectOptions.length ? (
            <>
              <span className="min-w-0">Run this chat in one of your projects:</span>
              <select
                className="focus-ring shrink-0 rounded-md border border-[color-mix(in_oklch,var(--color-warning)_42%,transparent)] bg-[var(--bg-base)]/60 px-2 py-1 text-[length:var(--text-xs)] font-medium text-[var(--text-primary)]"
                defaultValue=""
                disabled={busy}
                aria-label="Pick a project to run this chat in"
                onChange={(event) => {
                  if (event.target.value) onPickProject(event.target.value);
                }}
              >
                <option value="" disabled>
                  Pick a project…
                </option>
                {pickProjectOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              </select>
            </>
          ) : (
            <>
              <span className="min-w-0">
                No projects are available to this familiar. Register a folder or request access to a project.
              </span>
              {onRegisterProject ? (
                <button type="button" onClick={onRegisterProject} className={btn}>
                  <Icon name="ph:folders-bold" width={11} aria-hidden />
                  Register a folder…
                </button>
              ) : null}
            </>
          )}
        </div>
      ) : null}
      {hasDetail && open ? (
        <div className="border-t border-[color-mix(in_oklch,var(--color-warning)_22%,transparent)] px-5 pb-2.5 pt-2">
          <div className="mb-1.5 text-[length:var(--text-2xs)] font-semibold uppercase tracking-wide text-[color-mix(in_oklch,var(--color-warning)_70%,var(--text-secondary))]">
            Why it failed
          </div>
          <div className="max-h-48 space-y-2.5 overflow-auto">
            {erroredTools.map((t) => (
              <div key={t.id}>
                <div className={kicker}>
                  tool failure
                  {t.durationMs != null ? ` · ${fmtDuration(t.durationMs)}` : ""}
                </div>
                <pre className={pre}>A tool failed. Its input and output are withheld to protect project data.</pre>
              </div>
            ))}
            {erroredSteps.map((p) => refusalShown && p.id === "connect" ? (
              <div key={p.id}>
                <div className={kicker}>request refused</div>
                <pre className={pre}>Nothing ran. The reason is shown above.</pre>
              </div>
            ) : (
              <div key={p.id}>
                <div className={kicker}>step failure</div>
                <pre className={pre}>{safeRuntimeProcessDetail(p) ?? "A runtime step failed. Its detail is withheld to protect project data."}</pre>
              </div>
            ))}
            {erroredTools.length === 0 && erroredSteps.length === 0 ? (
              <div className="text-[length:var(--text-xs)] text-[var(--text-secondary)]">
                No tool output captured for this turn. Open Debug for the full session events.
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
      </div>
    </div>
  );
}

/** Fixed vendor page for Claude's plan usage. Never taken from provider text:
 *  the runtime's own notice can carry a tracking URL (#5938). */
export const CLAUDE_USAGE_SETTINGS_URL = "https://claude.ai/settings/usage";

/** Usage-limit fix row (#5938): the plan allowance for the selected model is
 *  spent, so a plain Retry would re-send the exhausted model. Offer a one-turn
 *  switch to another model from the runtime's inventory (the exhausted id is
 *  left out) or to the runtime default. Renders only Cave's own copy and
 *  model ids; the provider's notice never reaches this row. */
export function UsageLimitFixRow({
  model,
  harnessId,
  modelOptions,
  modelInventory,
  busy,
  onPickModel,
  onManageUsage,
  buttonClassName,
  primaryClassName,
}: {
  model: string | null;
  harnessId: string | null;
  modelOptions: RuntimeModelOption[];
  modelInventory?: ComposerModelInventory;
  busy: boolean;
  /** Retries the failed send with this model for the next message only;
   *  an empty id means the runtime default. */
  onPickModel: (modelId: string) => void;
  onManageUsage?: () => void;
  buttonClassName: string;
  primaryClassName: string;
}) {
  const { announce } = useAnnouncer();
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const exhaustedModel = model ? runtimeModelLabel(model, modelOptions) ?? model : "the Harness default model";
  const otherModels = useMemo(
    () => modelOptions.filter((option) => option.id !== model),
    [modelOptions, model],
  );
  const pick = (next: string | null) => {
    const id = next ?? "";
    const label = id ? runtimeModelLabel(id, modelOptions) ?? id : "the Harness default model";
    announce(`Retrying with ${label} for this message.`);
    onPickModel(id);
  };
  return (
    <div className="flex flex-wrap items-center gap-2 px-5 pb-2 text-[length:var(--text-xs)]">
      <span className="min-w-0">
        You&apos;ve used up the quota for {exhaustedModel}. Pick another model for this message, or try
        again after the limit resets.
      </span>
      <button
        ref={anchorRef}
        type="button"
        disabled={busy}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={primaryClassName}
      >
        <Icon name="ph:arrows-left-right" width={11} aria-hidden />
        Use another model…
      </button>
      <ComposerModelPopover
        open={open}
        onOpenChange={setOpen}
        anchorRef={anchorRef}
        placement="top-start"
        runtime={harnessId ?? ""}
        modelValue=""
        modelOptions={otherModels}
        modelInventory={modelInventory}
        onPickModel={(id) => { if (id) pick(id); }}
      />
      {!localCodexBackendInfo(harnessId ?? "") && <button type="button" disabled={busy} onClick={() => pick(null)} className={buttonClassName}>
        <Icon name="ph:arrow-clockwise" width={11} aria-hidden />
        Use Harness default
      </button>}
      {harnessId === "claude" && onManageUsage ? (
        <button type="button" onClick={onManageUsage} className={buttonClassName}>
          <Icon name="ph:arrow-square-out" width={11} aria-hidden />
          Manage usage
        </button>
      ) : null}
    </div>
  );
}

/** Runtime sign-in fix row: start the CLI's interactive login in a dedicated
 *  terminal, then let the user retry the unchanged message. */
export function AuthFixRow({
  failure,
  canConnect,
  authFamiliarId,
  buttonClassName,
}: {
  failure: HarnessAuthFailure;
  canConnect: boolean;
  authFamiliarId?: string;
  buttonClassName: string;
}) {
  const { copied, copy } = useCopy();
  const { announce } = useAnnouncer();
  const [connecting, setConnecting] = useState(false);
  const runtime = failure.harnessLabel ?? "The runtime";
  return (
    <div className="flex flex-wrap items-center gap-2 px-5 pb-2 text-[length:var(--text-xs)]">
      <span className="min-w-0">
        {failure.kind === "configuration" ? (
          <>{runtime} needs its API key or credentials repaired in this familiar&apos;s Vault. Retry after saving.</>
        ) : <>{runtime} isn&apos;t signed in.</>}
        {failure.kind === "login" && failure.loginCommand ? (
          <>
            {" "}Run{" "}
            <code className="rounded bg-[var(--bg-base)]/40 px-1 py-0.5 font-mono text-[length:var(--text-2xs)]">
              {failure.loginCommand}
            </code>{" "}
            to sign in, then retry.
          </>
        ) : failure.kind === "login" ? (
          " Sign in from a terminal, then retry."
        ) : null}
      </span>
      {failure.kind === "configuration" && authFamiliarId ? (
        <HarnessAuthVaultButton familiarId={authFamiliarId} className={buttonClassName} />
      ) : null}
      {failure.loginCommand ? (
        <>
          {canConnect && failure.kind === "login" && ["codex", "claude", "copilot", "agy"].includes(failure.harness ?? "") ? (
            <button type="button" onClick={(event) => {
              // WebKit does not focus buttons on every pointer activation.
              event.currentTarget.focus({ preventScroll: true });
              setConnecting(true);
              announce(`Opening ${runtime} sign-in terminal.`);
            }} className={buttonClassName}>
              <Icon name="ph:plug" width={11} aria-hidden />
              Sign in to {runtime}
            </button>
          ) : null}
          <button type="button" onClick={() => copy(failure.loginCommand!)} className={buttonClassName}>
            <Icon name={copied ? "ph:check-bold" : "ph:copy"} width={11} aria-hidden />
            {copied ? "Copied" : "Copy command"}
          </button>
          {connecting ? <HarnessAuthTerminal failure={failure} onClose={() => setConnecting(false)} /> : null}
        </>
      ) : null}
    </div>
  );
}
