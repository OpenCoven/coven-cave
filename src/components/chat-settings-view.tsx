"use client";

import { Input } from "@opencoven/ui/components/ui/input";
import { Switch } from "@opencoven/ui/components/ui/switch";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { SkeletonRows } from "@/components/ui/skeleton";
import {
  normalizeChatAutoArchivePolicy,
  type ChatAutoArchivePolicy,
} from "@/lib/chat-auto-archive";
import {
  MAX_RENAME_TURNS,
  MIN_RENAME_TURNS,
  normalizeChatAutoRenamePolicy,
  type ChatAutoRenamePolicy,
} from "@/lib/chat-auto-rename";
import { showSettingsSavedToast } from "@/lib/settings-save-feedback";

/**
 * Consolidated chat settings — the chat page's Settings tab. One place for the
 * behavior knobs that apply to every chat on this device, starting with the
 * auto-archive policy (previously config-file only): the master sweep switch,
 * event-driven archiving (task completion, thread reflections), and the idle
 * windows. Reads/writes the `chatAutoArchive` key through `/api/config`, whose
 * PATCH merges partial policies over the stored one.
 *
 * Two Studio cards (#7112). Turning a feature off folds its options away.
 * Styles live in cave-chat/auxiliary-surfaces.css under `.chat-settings*`.
 */

type SaveState = "idle" | "saving" | "error";

function PolicyRow({
  label,
  description,
  children,
}: {
  label: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className="chat-settings__row">
      <div className="chat-settings__row-text">
        <p className="chat-settings__row-title">{label}</p>
        {description && <p className="chat-settings__row-desc">{description}</p>}
      </div>
      {children}
    </div>
  );
}

function PolicySwitch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <Switch
      checked={checked}
      aria-label={label}
      onCheckedChange={onChange}
    />
  );
}

/** Days input that commits on blur/Enter so each keystroke doesn't PATCH. */
function PolicyDays({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: number;
  onCommit: (days: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const parsed = Number.parseInt(draft, 10);
    const days = Number.isFinite(parsed) ? Math.min(Math.max(parsed, 0), 365) : value;
    setDraft(String(days));
    if (days !== value) onCommit(days);
  };
  return (
    <label className="chat-settings__days">
      <Input
        type="number"
        min={0}
        max={365}
        value={draft}
        aria-label={label}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
        className="w-16 text-center"
      />
      days
    </label>
  );
}

/** Turns input (auto-rename cadence). Commits on blur/Enter, clamped in range. */
function PolicyTurns({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: number;
  onCommit: (turns: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const parsed = Number.parseInt(draft, 10);
    const turns = Number.isFinite(parsed)
      ? Math.min(Math.max(parsed, MIN_RENAME_TURNS), MAX_RENAME_TURNS)
      : value;
    setDraft(String(turns));
    if (turns !== value) onCommit(turns);
  };
  return (
    <label className="chat-settings__days">
      every
      <Input
        type="number"
        min={MIN_RENAME_TURNS}
        max={MAX_RENAME_TURNS}
        value={draft}
        aria-label={label}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
        className="w-16 text-center"
      />
      turns
    </label>
  );
}

export function ChatSettingsView() {
  const [policy, setPolicy] = useState<ChatAutoArchivePolicy | null>(null);
  const [renamePolicy, setRenamePolicy] = useState<ChatAutoRenamePolicy | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [attempt, setAttempt] = useState(0);
  const id = useId();
  const policyRef = useRef<ChatAutoArchivePolicy | null>(null);
  policyRef.current = policy;
  const renamePolicyRef = useRef<ChatAutoRenamePolicy | null>(null);
  renamePolicyRef.current = renamePolicy;

  useEffect(() => {
    const ctl = new AbortController();
    setLoadError(null);
    fetch("/api/config", { cache: "no-store", signal: ctl.signal })
      .then((r) => r.json())
      .then(
        (json: {
          ok?: boolean;
          config?: {
            chatAutoArchive?: Partial<ChatAutoArchivePolicy>;
            chatAutoRename?: Partial<ChatAutoRenamePolicy>;
          };
          error?: string;
        }) => {
          if (ctl.signal.aborted) return;
          if (!json.ok) throw new Error(json.error ?? "failed to load config");
          setPolicy(normalizeChatAutoArchivePolicy(json.config?.chatAutoArchive));
          setRenamePolicy(normalizeChatAutoRenamePolicy(json.config?.chatAutoRename));
        },
      )
      .catch((err) => {
        if (ctl.signal.aborted) return;
        setLoadError(err instanceof Error ? err.message : "failed to load config");
      });
    return () => ctl.abort();
  }, [attempt]);

  const persistPolicy = useCallback((patch: {
    chatAutoArchive?: Partial<ChatAutoArchivePolicy>;
    chatAutoRename?: Partial<ChatAutoRenamePolicy>;
  }, restore: () => void) => {
    setSaveState("saving");
    fetch("/api/config", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
    })
      .then((r) => r.json())
      .then((json: { ok?: boolean; error?: string }) => {
        if (!json.ok) throw new Error(json.error ?? "failed to save");
        setSaveState("idle");
        showSettingsSavedToast();
      })
      .catch(() => {
        restore();
        setSaveState("error");
      });
  }, []);

  const update = useCallback((patch: Partial<ChatAutoArchivePolicy>) => {
    const previous = policyRef.current;
    if (!previous) return;
    setPolicy({ ...previous, ...patch });
    persistPolicy({ chatAutoArchive: patch }, () => setPolicy(previous));
  }, [persistPolicy]);

  const updateRename = useCallback((patch: Partial<ChatAutoRenamePolicy>) => {
    const previous = renamePolicyRef.current;
    if (!previous) return;
    setRenamePolicy({ ...previous, ...patch });
    persistPolicy({ chatAutoRename: patch }, () => setRenamePolicy(previous));
  }, [persistPolicy]);

  return (
    <div className="chat-settings">
      {loadError ? (
        <ErrorState compact headline="Couldn't load chat settings" subtitle={loadError}
          actions={<Button size="xs" leadingIcon="ph:arrow-clockwise" onClick={() => setAttempt((current) => current + 1)}>Retry</Button>} />
      ) : !policy || !renamePolicy ? (
        <div role="status" aria-label="Loading chat settings"><SkeletonRows count={4} /></div>
      ) : (
        <>
          {saveState === "error" ? (
            <p role="alert" className="chat-settings__error">Couldn't save, so the change was undone. Try it again.</p>
          ) : null}
          <div className="familiar-studio-columns">
            <section className="familiar-studio-card chat-settings__card" aria-labelledby={`${id}-archive`}>
              <CardHead id={`${id}-archive`} title="Auto-archive" hint="Moves finished chats to the archive. Kept and pinned chats always stay.">
                <PolicySwitch label="Auto-archive" checked={policy.enabled} onChange={(enabled) => update({ enabled })} />
              </CardHead>
              {policy.enabled ? (
                <div className="chat-settings__children">
                  <PolicyRow label="After task completion" description="When its linked task is done.">
                    <PolicySwitch
                      label="Archive after task completion"
                      checked={policy.archiveOnTaskCompletion}
                      onChange={(archiveOnTaskCompletion) => update({ archiveOnTaskCompletion })}
                    />
                  </PolicyRow>
                  <PolicyRow label="After thread reflection" description="Right after one you ask for. An automatic one waits until the chat has been idle for 30 minutes.">
                    <PolicySwitch
                      label="Archive after thread reflection"
                      checked={policy.archiveOnReflection}
                      onChange={(archiveOnReflection) => update({ archiveOnReflection })}
                    />
                  </PolicyRow>
                  <PolicyRow label="After PR merge" description="When the pull request it produced merges.">
                    <PolicySwitch
                      label="Archive after PR merge"
                      checked={policy.archiveOnPrMerge}
                      onChange={(archiveOnPrMerge) => update({ archiveOnPrMerge })}
                    />
                  </PolicyRow>
                  <PolicyRow label="External chats idle for" description="Made outside Chat, by cron, flows, or generated runs. 0 turns this off.">
                    <PolicyDays
                      label="Archive external chats after days idle"
                      value={policy.externalAfterDays}
                      onCommit={(externalAfterDays) => update({ externalAfterDays })}
                    />
                  </PolicyRow>
                  <PolicyRow label="Any chat idle for" description="Wherever it came from. 0 turns this off.">
                    <PolicyDays
                      label="Archive any chat after days idle"
                      value={policy.idleAfterDays}
                      onCommit={(idleAfterDays) => update({ idleAfterDays })}
                    />
                  </PolicyRow>
                </div>
              ) : null}
            </section>

            <section className="familiar-studio-card chat-settings__card" aria-labelledby={`${id}-rename`}>
              <CardHead id={`${id}-rename`} title="Auto-rename" hint="Keeps a chat's title in step with the conversation.">
                <PolicySwitch label="Auto-rename" checked={renamePolicy.enabled} onChange={(enabled) => updateRename({ enabled })} />
              </CardHead>
              {renamePolicy.enabled ? (
                <div className="chat-settings__children">
                  <PolicyRow label="Check the title" description="Counted in the familiar's replies.">
                    <PolicyTurns
                      label="Re-name every N assistant turns"
                      value={renamePolicy.everyTurns}
                      onCommit={(everyTurns) => updateRename({ everyTurns })}
                    />
                  </PolicyRow>
                  <PolicyRow label="Keep titles I set" description="A title you typed is never changed.">
                    <PolicySwitch
                      label="Preserve manual titles"
                      checked={renamePolicy.preserveManualTitles}
                      onChange={(preserveManualTitles) => updateRename({ preserveManualTitles })}
                    />
                  </PolicyRow>
                </div>
              ) : null}
            </section>
          </div>
          <p aria-live="polite" className="chat-settings__save">
            {saveState === "saving" ? "Saving…" : "Changes save as you make them."}
          </p>
        </>
      )}
    </div>
  );
}

function CardHead({ id, title, hint, children }: { id: string; title: string; hint: string; children: ReactNode }) {
  return (
    <header className="chat-settings__head">
      <div>
        <h4 id={id} className="familiar-studio-card__title">{title}</h4>
        <p className="familiar-studio-card__hint">{hint}</p>
      </div>
      {children}
    </header>
  );
}
