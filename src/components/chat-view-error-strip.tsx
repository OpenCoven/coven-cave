"use client";

import "@/styles/chat-error-card.css";

import dynamic from "next/dynamic";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AccessFixActions } from "@/components/chat-access-bar";
import { ComposerModelPopover, runtimeModelLabel } from "@/components/composer-runtime-chip";
import { HarnessAuthVaultButton } from "@/components/harness-auth-vault-button";
import { HarnessFixActions } from "@/components/harness-fix-actions";
import type { ComposerModelInventory } from "@/components/model-inventory-feedback";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { cn } from "@opencoven/ui";
import { buttonVariants } from "@opencoven/ui/components/ui/button";
import { useAnnouncer } from "@/components/ui/live-region";
import type { AccessFixAction } from "@/lib/chat-access-escape";
import { describeChatError, retryCanHelp, runtimeUpdateHref, setupCanHelp, type ModelRefusalFix } from "@/lib/chat-error-copy";
import { canonicalHarnessId, runtimeDisplayLabel } from "@/lib/harness-adapters";
import type { ToolStatus } from "@/lib/chat-tool-state";
import { opensSignInWindow, parseHarnessFailure, parseHarnessAuthFailure, type HarnessAuthFailure } from "@/lib/harness-failure";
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
    if (!match) return null;
    return match[2].startsWith("runtime diagnostic")
      ? `It closed with exit code ${match[1]} and reported a problem. Cave keeps that text private.`
      : `It closed with exit code ${match[1]} and gave no reason.`;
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

/** The failure card between the transcript and the composer (#7062): what went
 *  wrong in plain words, one action that can fix it, and Details on request.
 *  Tool input/output and step detail can contain project content, paths, or
 *  credentials, so they are deliberately never rendered or copied here.
 *  Details close again on every new error (keyed on `errorSeq`). */
export function ChatErrorStrip({
  message,
  code,
  errorSeq,
  failingTurn,
  canRetry,
  busy,
  retryPending,
  failedHarness,
  currentHarness,
  modelFix,
  draftWaiting,
  onRetry,
  onRetryShown,
  onOpenDebug,
  onOpenSetup,
  onUpdateRuntime,
  onChooseRuntime,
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
  pickProjectEmptyLabel,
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
    /** The level the grant gives (#7104). */
    grantAccess?: "read" | "write";
    /** The refusal's own words: what was refused, where, and why (#7104). */
    copy?: { title: string; body: string } | null;
    /** The chat is in Explore, and the project Build would change (#7104). */
    exploring?: boolean;
    buildProjectName?: string | null;
    buildReachNote?: string | null;
    /** Neither mode runs here: the runtime menu, or Setup (#7104). */
    onChooseRuntime?: (from: HTMLElement) => void;
    onOpenSetup?: () => void;
    onContinueWithout?: () => void;
    onOpenSandboxGuide?: () => void;
    /** Open Settings → About to update Coven (#7104). */
    onUpdateCoven?: () => void;
  };
  code?: string;
  errorSeq: number;
  failingTurn: ErrorStripTurn | null;
  canRetry: boolean;
  busy: boolean;
  /** Retry was pressed while the failed reply was still being saved. */
  retryPending: boolean;
  /** The runtime that failed, and the one the next send will use. */
  failedHarness?: string | null;
  currentHarness?: string | null;
  /** The runtime refused the model: choices that fit each other, in place of
   *  a Retry that would be refused again. */
  modelFix?: ModelRefusalFix & {
    state: "idle" | "saving" | "failed";
    /** Named when moving also changes this familiar's new chats. */
    changesFamiliar: string | null;
    onMove: () => void;
    onStay: () => void;
  };
  /** The message box holds other text, which resending leaves alone. */
  draftWaiting?: boolean;
  onRetry: () => void;
  /** Whether this card shows Retry, so the failed reply shows its own only when it doesn't. */
  onRetryShown?: (shown: boolean) => void;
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
  /** Open where Cave updates an outdated runtime (#7104). */
  onUpdateRuntime?: (href: string) => void;
  /** Open the runtime menu below the message box (#7104). */
  onChooseRuntime?: (from: HTMLElement) => void;
  authFamiliarId?: string;
  /** The runtime the failing send used — lets the auth-failure fix row name
   *  it and offer its exact login command (cave-f6ol). */
  harnessId?: string | null;
  /** When set, this failure was a 400 project_root_required: the chat has no
   *  root anywhere. Render an inline registered-project picker; choosing one
   *  adopts it for the chat and restores the failed message for review; it
   *  never sends (cave-yjnr, #7104). */
  pickProjectOptions?: { id: string; name: string }[];
  /** Words for an empty picker when other projects were left out (#7104). */
  pickProjectEmptyLabel?: string;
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
  const titleId = useId();
  const detailsId = useId();
  const [open, setOpen] = useState(false);
  // The card says enough on its own; a new error starts closed again.
  useEffect(() => {
    setOpen(false);
  }, [errorSeq]);
  const described = useMemo(
    () => describeChatError({ message, code, harness: failedHarness, canRetry }),
    [message, code, failedHarness, canRetry],
  );
  // A refusal record says exactly what and where, so its words lead and the
  // generic tips, which point elsewhere, step aside (#7104).
  const refusalWords = accessFix?.copy ?? null;
  const shown = refusalWords ? { ...described, title: refusalWords.title, body: refusalWords.body, tips: [] } : described;
  const currentRuntime = currentHarness ? runtimeDisplayLabel(currentHarness) : null;
  const runtimeChanged = Boolean(failedHarness && currentHarness && canonicalHarnessId(currentHarness) !== canonicalHarnessId(failedHarness));
  // Every line here is fixed copy or a validated launch record.
  const safeSteps = erroredSteps.flatMap((p) => safeRuntimeProcessDetail(p) ?? []);
  const hiddenFailures = erroredTools.length + erroredSteps.length - safeSteps.length - (refusalShown ? 1 : 0);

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
    if (shown.code && /^[a-z0-9_]{1,80}$/i.test(shown.code)) lines.push(`code: ${shown.code}`);
    if (erroredTools.length) lines.push(`failed tools: ${erroredTools.length}`);
    if (erroredSteps.length) lines.push(`failed steps: ${erroredSteps.length}`);
    return lines.join("\n");
  }, [shown.code, erroredTools.length, erroredSteps.length]);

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

  // Shared fix rows take button classes, so they match the card's own buttons.
  // The shared Button owns the look (#6618); its class names alone are only
  // markers, so build the same classes it renders: small is its compact
  // density, merged as it merges them, so its outline replaces the base's
  // transparent border (#7104).
  const btn = cn(buttonVariants({ variant: "outline", density: "compact", class: "ui-btn ui-btn--secondary ui-btn--sm" }));
  // The one primary action a failure may carry.
  const primaryBtn = cn(buttonVariants({ variant: "primary", density: "compact", class: "ui-btn ui-btn--primary ui-btn--sm" }));
  const accessReplacesRetry = Boolean(accessFix?.replacesRetry && accessFix.actions.length);
  const showRetry = canRetry && !usageLimit && !accessReplacesRetry && !modelFix && retryCanHelp(shown.code);
  useLayoutEffect(() => {
    onRetryShown?.(showRetry);
    return () => onRetryShown?.(false);
  }, [onRetryShown, showRetry]);
  const moveLabel = modelFix?.move ? runtimeDisplayLabel(modelFix.move.runtime) : null;
  // An outdated runtime Cave can update: its update is the way on (#7104).
  const outdatedRuntime = code === "runtime_outdated" ? (failedHarness ?? harnessId ?? null) : null;
  const updateHref = onUpdateRuntime ? runtimeUpdateHref(outdatedRuntime) : null;
  const stayLabel = modelFix?.stay ? runtimeDisplayLabel(modelFix.stay.runtime) : null;
  const tips = modelFix ? [
    ...(modelFix.move ? [`Send with ${moveLabel} moves this chat to ${moveLabel} and uses ${modelFix.move.model || "its default model"}.${modelFix.changesFamiliar ? ` ${modelFix.changesFamiliar}’s new chats will use ${moveLabel} too.` : ""}`] : []),
    ...(modelFix.stay ? [`Stay on ${stayLabel} keeps this chat where it is and uses ${modelFix.stay.model || `${stayLabel}’s default model`}.`] : []),
  ] : shown.tips;
  const readyLine = draftWaiting
    ? "Your last message is ready to send again. What you’re typing now stays here."
    : "Your message is ready to send again.";
  // Retry leads only when nothing else here can fix the cause first.
  const hasFix = Boolean(
    accessFix?.actions.length || onAddProject || onConfirmFolder || onOpenProjects || onStopEarlierRun
    || harnessFailure || authFailure || runtimeMissing || onPickProject || usageLimit
    || ((code === "harness_empty_response" || setupCanHelp(shown.code)) && onOpenSetup) || updateHref,
  );

  return (
    <section className="cave-chat-error-strip" aria-labelledby={titleId}>
      <div className="cave-chat-error-card">
      <div className="cave-chat-error-card__head">
        <span className="cave-chat-error-card__mark" aria-hidden>
          <Icon name="ph:warning-circle-fill" width={20} height={20} aria-hidden />
        </span>
        {/* Only the words are live: buttons that change state stay quiet. */}
        <div role="alert">
          <p id={titleId} className="cave-chat-error-card__title">{shown.title}</p>
          <p>{shown.body}</p>
          {showRetry ? (
            <p className="cave-chat-error-card__note">
              {readyLine}
              {runtimeChanged ? ` This chat now uses ${currentRuntime}, so Retry will use that.` : null}
            </p>
          ) : null}
          {modelFix ? (
            <p className="cave-chat-error-card__note">
              {modelFix.state === "failed" ? `The switch to ${moveLabel} wasn’t saved, so nothing was sent. Try again.`
                : modelFix.move ? `${modelFix.stay ? `${moveLabel} can run it.` : `The message box is already set to ${moveLabel}.`} ${readyLine}`
                  : readyLine}
            </p>
          ) : null}
        </div>
        <IconButton icon="ph:x-bold" size="sm" aria-label="Dismiss error" title="Dismiss" onClick={onDismiss} />
      </div>
      <div className="cave-chat-error-card__fix" hidden={!(accessFix?.actions.length || usageLimit || harnessFailure || authFailure || runtimeMissing)}>
      {accessFix?.actions.length ? (
        <AccessFixActions
          key={errorSeq}
          actions={accessFix.actions}
          familiarName={accessFix.familiarName}
          projectName={accessFix.projectName}
          busy={accessFix.busy}
          onGrantWriteAndRetry={accessFix.onGrantWriteAndRetry}
          onRetryExplore={accessFix.onRetryExplore}
          onRetryBuild={accessFix.onRetryBuild}
          onOpenProjectAccess={accessFix.onOpenProjectAccess}
          grantAccess={accessFix.grantAccess}
          exploring={accessFix.exploring}
          buildProjectName={accessFix.buildProjectName}
          buildReachNote={accessFix.buildReachNote}
          onChooseRuntime={accessFix.onChooseRuntime}
          onOpenSetup={accessFix.onOpenSetup}
          onContinueWithout={accessFix.onContinueWithout}
          onOpenSandboxGuide={accessFix.onOpenSandboxGuide}
          onUpdateCoven={accessFix.onUpdateCoven}
        />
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
        />
      ) : null}
      {!harnessFailure && authFailure ? (
        <AuthFixRow
          failure={authFailure}
          canConnect={code === "harness_auth_required" || code === "runtime_signed_out"}
          onRemote={code === "harness_auth_remote_required"}
          onChooseRuntime={onChooseRuntime}
          authFamiliarId={authFamiliarId}
          buttonClassName={btn}
        />
      ) : null}
      {!harnessFailure && !authFailure && runtimeMissing ? (
        <p>Open Setup to install or repair it, then retry.</p>
      ) : null}
      </div>
      {!harnessFailure && !authFailure && !runtimeMissing && onPickProject && pickProjectOptions ? (
        <div className="cave-chat-error-card__actions">
          {pickProjectOptions.length ? (
            <>
              <span className="min-w-0">Run this chat in:</span>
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
                {pickProjectEmptyLabel ?? "This familiar has no projects yet. Add a folder to give it one."}
              </span>
              {onRegisterProject ? (
                <button type="button" onClick={onRegisterProject} className={primaryBtn}>
                  <Icon name="ph:folders-bold" width={11} aria-hidden />
                  Add a folder…
                </button>
              ) : null}
            </>
          )}
        </div>
      ) : null}
      <div className="cave-chat-error-card__actions">
        {onAddProject ? (
          <Button size="sm" variant="primary" leadingIcon="ph:folders-bold" loading={addingProject} onClick={onAddProject}>
            {addingProject ? "Adding…" : (addProjectLabel ?? "Add project")}
          </Button>
        ) : null}
        {onConfirmFolder ? (
          <Button size="sm" variant="primary" leadingIcon="ph:seal-check" loading={confirmingFolder} disabled={busy} onClick={onConfirmFolder}>
            {confirmingFolder ? "Confirming…" : "Confirm folder"}
          </Button>
        ) : null}
        {onOpenProjects ? (
          <Button size="sm" variant="primary" leadingIcon="ph:folders-bold" onClick={onOpenProjects}>Open projects</Button>
        ) : null}
        {onStopEarlierRun ? (
          <Button size="sm" variant="primary" leadingIcon="ph:stop-fill" onClick={onStopEarlierRun}>Stop earlier turn</Button>
        ) : null}
        {/* Every start failure Setup can repair, not only a missing runtime (#7104). */}
        {/* The code the card read, so a refusal relayed as plain HTTP still offers Setup (#7104). */}
        {onOpenSetup && !harnessFailure && !authFailure && (runtimeMissing || setupCanHelp(shown.code) || code === "harness_empty_response") ? (
          <Button size="sm" variant="primary" leadingIcon="ph:wrench" onClick={onOpenSetup}>Open Setup</Button>
        ) : null}
        {updateHref && outdatedRuntime && onUpdateRuntime ? (
          <Button size="sm" variant="primary" leadingIcon="ph:download-simple" onClick={() => onUpdateRuntime(updateHref)}>
            Update {runtimeDisplayLabel(outdatedRuntime) ?? "the runtime"}
          </Button>
        ) : null}
        {modelFix?.move ? (
          <Button size="sm" variant="primary" leadingIcon="ph:arrow-clockwise" aria-busy={modelFix.state === "saving" || undefined} onClick={modelFix.onMove}>
            {modelFix.state === "saving" ? `Moving to ${moveLabel}…` : `Send with ${moveLabel}`}
          </Button>
        ) : null}
        {modelFix?.stay ? (
          <Button size="sm" variant={modelFix.move ? "secondary" : "primary"} disabled={modelFix.state === "saving"} onClick={modelFix.onStay}>
            Stay on {stayLabel}
          </Button>
        ) : null}
        {showRetry ? (
          // Never greyed out while the failed reply is being saved: pressing it
          // then waits for that, so the press isn't refused or lost.
          // Not `loading`, which disables the button and drops its focus.
          <Button size="sm" variant={hasFix ? "secondary" : "primary"} leadingIcon="ph:arrow-clockwise" aria-busy={retryPending || undefined} onClick={onRetry}>
            {retryPending ? "Retrying…" : "Retry"}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          data-disclosure-trigger=""
          aria-expanded={open}
          aria-controls={detailsId}
          trailingIcon={open ? "ph:caret-up" : "ph:caret-down"}
          onClick={() => setOpen((o) => !o)}
        >
          Details
        </Button>
      </div>
      {open ? (
        <div id={detailsId} className="cave-chat-error-card__details">
          <div>
            <p className="cave-chat-error-card__label">What happened</p>
            <ul>
              {refusalShown ? <li>Nothing ran. The reason is shown above.</li> : null}
              {safeSteps.map((line) => <li key={line}>{line}</li>)}
              {hiddenFailures > 0 ? (
                <li>
                  {hiddenFailures === 1 ? "One step failed." : `${hiddenFailures} steps failed.`} Cave hides what failed steps read and wrote because it can contain project files or keys.
                </li>
              ) : null}
              {!refusalShown && safeSteps.length === 0 && hiddenFailures <= 0 ? <li>Cave has no more detail for this failure.</li> : null}
              {shown.code ? <li>Code: <code>{shown.code}</code></li> : null}
            </ul>
          </div>
          {tips.length ? (
            <div>
              <p className="cave-chat-error-card__label">What you can try</p>
              <ul>{tips.map((tip) => <li key={tip}>{tip}</li>)}</ul>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" leadingIcon="ph:list-bullets" onClick={onOpenDebug}>View activity</Button>
            <Button size="sm" variant="ghost" leadingIcon={copied ? "ph:check-bold" : "ph:copy"} onClick={() => copy(detailText)}>
              {copied ? "Copied" : "Copy details"}
            </Button>
          </div>
        </div>
      ) : null}
      </div>
    </section>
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
  onRemote = false,
  onChooseRuntime,
  authFamiliarId,
  buttonClassName,
}: {
  failure: HarnessAuthFailure;
  canConnect: boolean;
  /** The runtime runs on another computer, so signing in here can't help. */
  onRemote?: boolean;
  /** The way on when Cave knows no sign-in command for the runtime (#7104). */
  onChooseRuntime?: (from: HTMLElement) => void;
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
        ) : <>{runtime} isn&apos;t signed in{onRemote ? " on this chat’s remote computer" : ""}.</>}
        {failure.kind === "login" && failure.loginCommand ? (
          <>
            {" "}Run{" "}
            <code className="rounded bg-[var(--bg-base)]/40 px-1 py-0.5 font-mono text-[length:var(--text-2xs)]">
              {failure.loginCommand}
            </code>{" "}
            {onRemote ? "there" : "to sign in"}, then retry.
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
          {canConnect && opensSignInWindow(failure) ? (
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
      ) : failure.kind === "login" && onChooseRuntime ? (
        <button type="button" onClick={(event) => onChooseRuntime(event.currentTarget)} className={buttonClassName}>
          <Icon name="ph:arrows-left-right" width={11} aria-hidden />
          Choose another runtime
        </button>
      ) : null}
    </div>
  );
}
