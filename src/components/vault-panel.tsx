"use client";

import { Input } from "@opencoven/ui/components/ui/input";
import { Checkbox } from "@opencoven/ui/components/ui/checkbox";
import { disclosureCount, Disclosure, DisclosureSection } from "@/components/ui/disclosure";
import "@/styles/vault-panel.css";
import { useEffect, useId, useMemo, useState } from "react";
import { Icon } from "@/lib/icon";
import { IconButton } from "@/components/ui/icon-button";
import { SearchInput } from "@/components/ui/search-input";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { SkeletonRows } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { useAnnouncer } from "@/components/ui/live-region";
import { UndoToast } from "@/components/ui/undo-toast";
import { useUndoDelete } from "@/lib/use-undo-delete";
import {
  normalizeVaultKey,
  parseVaultPaste,
  VAULT_STORAGE_PROVIDERS,
  vaultStorageForValue,
  vaultStorageProvider,
  type VaultStorageId,
} from "@/lib/vault-storage";

// ── Types ─────────────────────────────────────────────────────────────────────

type VaultStatus =
  | "resolved"
  | "configured"
  | "encrypted"
  | "env-only"
  | "unresolved"
  | "error"
  | "no-ref";

type Mapping = {
  key: string;
  ref: string | null;
  storage: VaultStorageId | null;
  scope: "shared" | string[];
  description: string | null;
  required: boolean;
  status: VaultStatus;
  hasValue: boolean;
  needsConfirmation?: boolean;
  error?: string;
};

// ── Status badge ──────────────────────────────────────────────────────────────

const STATUS_META: Record<VaultStatus, { label: string; icon: string }> = {
  resolved:   { label: "resolved", icon: "ph:vault" },
  configured: { label: "configured", icon: "ph:vault" },
  encrypted:  { label: "encrypted", icon: "ph:lock-key" },
  "env-only": { label: "environment", icon: "ph:file-text" },
  unresolved: { label: "unresolved", icon: "ph:warning" },
  error:      { label: "error", icon: "ph:x-circle" },
  "no-ref":   { label: "no storage", icon: "ph:minus" },
};

function StatusBadge({ status, storage }: { status: VaultStatus; storage?: Mapping["storage"] }) {
  const meta = STATUS_META[status];
  const label = storage && (status === "resolved" || status === "configured")
    ? vaultStorageProvider(storage).shortLabel
    : meta.label;
  return (
    <span
      className={`vault-status-badge vault-status-badge--${status}`}
      title={status}
    >
      <Icon name={meta.icon as Parameters<typeof Icon>[0]["name"]} width={10} />
      {label}
    </span>
  );
}

// ── Add/Edit form ─────────────────────────────────────────────────────────────

function AddMappingForm({
  initial,
  familiarId,
  onSaved,
  onCancel,
}: {
  initial?: Mapping;
  familiarId?: string;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const initialStorage = initial?.storage ?? (
    initial?.ref ? vaultStorageForValue(initial.ref) : "encrypted"
  );
  const [key, setKey]         = useState(initial?.key ?? "");
  const [input, setInput]     = useState(initial?.ref ?? "");
  const [storage, setStorage] = useState<VaultStorageId>(initialStorage);
  const [desc, setDesc]       = useState(initial?.description ?? "");
  const [required, setReq]    = useState(initial?.required ?? false);
  const [showInput, setShowInput] = useState(false);
  const [inputVisibilityChanged, setInputVisibilityChanged] = useState(false);
  const [busy, setBusy]       = useState(false);
  const [err, setErr]         = useState<string | null>(null);
  const { announce } = useAnnouncer();
  const helpId = useId();
  const errorId = useId();

  const pasteResult = useMemo(
    () => storage === "environment"
      ? { entries: [], error: null, assignmentMode: false }
      : parseVaultPaste(input, key),
    [input, key, storage],
  );
  const isBatch = !initial && pasteResult.assignmentMode;
  const detectedStorage = pasteResult.entries.length === 1
    ? pasteResult.entries[0].storage
    : null;
  const activeStorage = storage === "environment"
    ? "environment"
    : detectedStorage ?? storage;
  const referenceProviders = [...new Set([
    ...pasteResult.entries.map((entry) => entry.storage),
    activeStorage,
  ].filter((provider) => provider === "1password" || provider === "dashlane"))]
    .map((provider) => vaultStorageProvider(provider).label).join(" and ");

  function selectStorage(next: VaultStorageId) {
    setStorage(next);
    setErr(null);
    const provider = vaultStorageProvider(next);
    if (next === "encrypted") {
      setInput((current) => {
        const trimmed = current.trim();
        return trimmed.startsWith("op://") || trimmed.startsWith("dl://")
          ? ""
          : current;
      });
    }
    if (provider.referencePrefix) {
      setInput((current) => {
        const trimmed = current.trim();
        return trimmed.startsWith(provider.referencePrefix!)
          ? current
          : provider.referencePrefix!;
      });
    }
  }

  function toggleInputVisibility() {
    setShowInput((current) => !current);
    setInputVisibilityChanged(true);
  }

  async function pasteFromClipboard() {
    try {
      const value = await navigator.clipboard.readText();
      setInput(value);
      announce("Pasted from clipboard.");
    } catch {
      setErr("Clipboard access is unavailable. Paste into the field instead.");
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (storage !== "environment" && pasteResult.error) {
      setErr(pasteResult.error);
      announce(pasteResult.error, "assertive");
      return;
    }
    setBusy(true); setErr(null);
    try {
      const scope = initial?.scope ?? (familiarId ? [familiarId] : undefined);
      const common = {
        description: desc || undefined,
        required,
        scope,
      };
      const singleEntry = pasteResult.entries[0];
      const payload = storage === "environment"
        ? {
            key,
            storage,
            ...common,
          }
        : isBatch
          ? {
              entries: pasteResult.entries.map((entry) => ({
                ...entry,
                ...common,
              })),
            }
          : {
              key: normalizeVaultKey(key),
              storage: activeStorage,
              value: activeStorage === "encrypted"
                ? singleEntry?.value ?? input
                : undefined,
              ref: activeStorage === "1password" || activeStorage === "dashlane"
                ? singleEntry?.ref ?? input.trim()
                : undefined,
              ...common,
            };
      const res = await fetch("/api/vault", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const j = await res.json() as { ok: boolean; error?: string };
      if (!res.ok || !j.ok) throw new Error(j.error ?? "Couldn't save the variable. Try again.");
      announce(isBatch
        ? `Saved ${pasteResult.entries.length} Vault entries.`
        : `Saved ${normalizeVaultKey(key)}.`);
      window.dispatchEvent(new Event("cave:vault-changed"));
      onSaved();
    } catch (e) {
      const message = e instanceof Error ? e.message : "Couldn't save the variable. Try again.";
      setErr(message);
      announce(message, "assertive");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="vault-add-form" onSubmit={handleSubmit}>
      <p className="vault-provider-description" id={helpId}>
        Enter a name and value, or paste several KEY=value lines. Values you enter
        directly are encrypted on this device. Nothing is saved until you choose Save.
      </p>
      <div className="vault-add-row">
        <label className="vault-add-label">
          Variable name
          <Input
            name="environmentVariable"
            value={key}
            onChange={(e) => setKey(normalizeVaultKey(e.target.value))}
            placeholder={isBatch ? "Detected from paste" : "MY_API_KEY"}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-describedby={helpId}
            required={!isBatch}
            disabled={!!initial}
          />
        </label>
      </div>
      {storage !== "environment" ? (
        <label className="vault-add-label">
          {activeStorage === "1password" || activeStorage === "dashlane"
            ? "Secret reference"
            : "Value or .env entries"}
          <div className="vault-paste-field">
            <textarea
              className={`vault-add-input vault-paste-input focus-ring${showInput ? "" : " vault-paste-input--masked"}`}
              data-visibility-transition={inputVisibilityChanged ? (showInput ? "reveal" : "mask") : undefined}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={initial?.storage === "encrypted"
                ? "Leave blank to keep the current encrypted value"
                : activeStorage === "1password"
                  ? "op://Your vault/Your item/field"
                  : activeStorage === "dashlane"
                    ? "dl://Your item/field"
                    : "Paste your value or KEY=value lines"}
              autoComplete="off"
              autoCapitalize="none"
              aria-describedby={`${helpId}${err ? ` ${errorId}` : ""}`}
              aria-invalid={!!pasteResult.error || undefined}
              required={!initial}
              rows={isBatch ? Math.min(8, Math.max(3, pasteResult.entries.length)) : 3}
              spellCheck={false}
            />
            <div className="vault-paste-actions">
              <button
                type="button"
                className="vault-btn focus-ring vault-paste-button"
                onClick={toggleInputVisibility}
                aria-pressed={showInput}
                aria-label={showInput ? "Hide secret text" : "Show secret text"}
              >
                {showInput ? "Hide" : "Show"}
              </button>
              <button
                type="button"
                className="vault-btn focus-ring vault-paste-button"
                onClick={() => void pasteFromClipboard()}
              >
                <Icon name="ph:clipboard-text" width={12} />
                Paste
              </button>
            </div>
          </div>
          {pasteResult.error ? (
            <span className="vault-err">{pasteResult.error}</span>
          ) : isBatch ? (
            <span className="vault-paste-summary">
              Detected {pasteResult.entries.length} entries:{" "}
              {pasteResult.entries.map((entry) => entry.key).join(", ")}
            </span>
          ) : detectedStorage ? (
            <span className="vault-paste-summary">
              Detected {vaultStorageProvider(detectedStorage).label}.
            </span>
          ) : null}
        </label>
      ) : (
        <div className="vault-environment-note">
          <Icon name="ph:terminal-window" width={14} />
          The Vault stores only this key's access and metadata. Its value stays in the
          launch environment or <code>.env.local</code>.
        </div>
      )}
      {referenceProviders ? (
        <p className="vault-provider-description">
          {referenceProviders} may ask you to unlock
          when Cave uses this reference after you save it. Opening this form does not connect.
        </p>
      ) : null}
      <Disclosure className="vault-storage-options" defaultOpen={initialStorage !== "encrypted" || undefined} summary="Storage and other options (optional)" preview={disclosureCount(VAULT_STORAGE_PROVIDERS.length, "provider")}>
        <DisclosureSection>
          <div className="vault-provider-list" role="group" aria-label="Value storage">
            {VAULT_STORAGE_PROVIDERS.map((provider) => (
              <Button size="sm" variant="secondary"
                key={provider.id}
                type="button"
                className={`vault-btn focus-ring${activeStorage === provider.id ? " vault-btn--primary" : ""}`}
                onClick={() => selectStorage(provider.id)}
                aria-pressed={activeStorage === provider.id}
                title={provider.description}
                disabled={isBatch}
              >
                {provider.id === "encrypted" ? "Enter a value" : provider.shortLabel}
              </Button>
            ))}
          </div>
          {!isBatch ? (
            <p className="vault-provider-description">{vaultStorageProvider(activeStorage).description}</p>
          ) : null}
          <label className="vault-add-label">
            Description (optional)
            <Input
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              placeholder="What this secret is for"
            />
          </label>
          <Checkbox checked={required} onCheckedChange={setReq}>
            Required
          </Checkbox>
        </DisclosureSection>
      </Disclosure>
      <div className="vault-add-footer">
        {err && <span className="vault-err" id={errorId} role="alert">{err}</span>}
        <div className="[margin-left:auto]! [display:flex]! [gap:6px]!">
          <button type="button" className="vault-btn focus-ring" onClick={onCancel}>Cancel</button>
          <button type="submit" className="vault-btn vault-btn--primary focus-ring" disabled={busy}>
            {busy ? "Saving…" : initial ? "Save changes" : isBatch ? "Save variables" : "Save variable"}
          </button>
        </div>
      </div>
    </form>
  );
}

// ── Main panel ────────────────────────────────────────────────────────────────

export function VaultPanel({ familiarId, familiarName }: { familiarId?: string; familiarName?: string }) {
  // People know a familiar by name; its id is only for the requests.
  const who = familiarName ?? familiarId ?? "this familiar";
  // Deferred + undoable delete: the row hides immediately, the DELETE fires only
  // after the undo window, and Undo restores it (recoverable, unlike a confirm).
  const { pending: deletePending, scheduleDelete, undo: undoDelete, commit: commitDelete } = useUndoDelete<Mapping>();
  const [mappings, setMappings]     = useState<Mapping[]>([]);
  const [loading, setLoading]       = useState(true);
  const [error, setError]           = useState<string | null>(null);
  const [query, setQuery]           = useState("");
  const [adding, setAdding]         = useState(false);
  const [editing, setEditing]       = useState<Mapping | null>(null);
  const [copiedKey, setCopiedKey]   = useState<string | null>(null);
  const [grantBusyKey, setGrantBusyKey] = useState<string | null>(null);
  const [grantError, setGrantError] = useState<string | null>(null);
  const { announce } = useAnnouncer();

  async function handleCopyRef(key: string, ref: string) {
    try {
      await navigator.clipboard.writeText(ref);
      setCopiedKey(key);
      announce(`Copied the secure reference for ${key}.`);
      window.setTimeout(() => setCopiedKey((k) => (k === key ? null : k)), 1600);
    } catch {
      announce(`Couldn't copy the secure reference for ${key}.`);
    }
  }

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/vault", { cache: "no-store" });
      const j = await res.json() as { ok: boolean; mappings?: Mapping[]; error?: string };
      if (!j.ok) throw new Error(j.error ?? "Couldn't load vault mappings.");
      setMappings(j.mappings ?? []);
      setError(null);
    } catch (e) {
      // Previously swallowed — a failed fetch left a bare "No mappings yet"
      // that read as "you have none" rather than "something broke".
      setError(e instanceof Error ? e.message : "Couldn't load vault mappings.");
    }
    finally { setLoading(false); }
  }

  useEffect(() => { void load(); }, []);

  function handleDelete(key: string) {
    const mapping = mappings.find((m) => m.key === key);
    if (!mapping) return;
    scheduleDelete(mapping, `secret “${key}”`, async () => {
      setMappings((prev) => prev.filter((m) => m.key !== key));
      try {
        const response = await fetch("/api/vault", {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ key }),
        });
        if (response.ok) window.dispatchEvent(new Event("cave:vault-changed"));
      } finally {
        await load();
      }
    });
  }

  async function updateFamiliarGrant(mapping: Mapping, granted: boolean) {
    if (!familiarId || mapping.scope === "shared") return;
    setGrantBusyKey(mapping.key);
    setGrantError(null);
    try {
      const response = await fetch("/api/vault", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          key: mapping.key,
          familiarId,
          action: granted ? "revoke" : "grant",
        }),
      });
      const payload = await response.json() as {
        ok?: boolean;
        scope?: Mapping["scope"];
        error?: string;
      };
      if (!response.ok || !payload.ok || !payload.scope) {
        throw new Error(payload.error || "Couldn't update the familiar grant.");
      }
      window.dispatchEvent(new Event("cave:vault-changed"));
      setMappings((current) => current.map((item) =>
        item.key === mapping.key ? { ...item, scope: payload.scope! } : item));
      announce(
        `${granted ? "Revoked" : "Granted"} ${mapping.key} ${granted ? "from" : "to"} ${who}.`,
      );
    } catch (cause) {
      setGrantError(
        cause instanceof Error ? cause.message : "Couldn't update the familiar grant.",
      );
    } finally {
      setGrantBusyKey(null);
    }
  }

  // Hide the row pending an undoable delete, then apply the text filter
  // (key / provider reference / description, case-insensitive).
  const visibleMappings = useMemo(() => {
    const afterPending = deletePending
      ? mappings.filter((m) => m.key !== deletePending.item.key)
      : mappings;
    const q = query.trim().toLowerCase();
    if (!q) return afterPending;
    return afterPending.filter((m) =>
      [m.key, m.ref ?? "", m.storage ?? "", m.description ?? ""].join(" ").toLowerCase().includes(q));
  }, [mappings, deletePending, query]);

  const addLabel = familiarId ? "Add key" : "Add environment variable";
  const usable = mappings.filter((m) =>
    m.scope === "shared" || m.scope.includes(familiarId?.trim().toLowerCase() ?? "")).length;

  return (
    <div className="vault-panel" data-familiar={familiarId ? "" : undefined}>
      {/* Header */}
      <div className="vault-header">
        {familiarId ? null : (
          <div className="vault-header-title">
            <Icon name="ph:vault" width={14} />
            Secret Vault
          </div>
        )}
        <span className="vault-header-sub">
          {familiarId
            ? loading || error || mappings.length === 0 ? "" : `${usable} of ${mappings.length} ${mappings.length === 1 ? "key" : "keys"} ready for ${who}`
            : "Your environment variables and API keys"}
        </span>
        <IconButton
          icon="ph:arrows-clockwise"
          size="md"
          className="ml-auto"
          onClick={() => void load()}
          title="Refresh"
          aria-label="Refresh environment variables"
        />
        <Button
          variant="primary"
          size="sm"
          leadingIcon="ph:plus"
          onClick={() => { setAdding(true); setEditing(null); }}
          disabled={adding}
        >
          {addLabel}
        </Button>
      </div>

      {/* Add form */}
      {(adding || editing) && (
        <div className="vault-add-wrapper">
          <AddMappingForm
            key={editing ? `edit:${editing.key}` : "add"}
            initial={editing ?? undefined}
            familiarId={familiarId}
            onSaved={() => { setAdding(false); setEditing(null); void load(); }}
            onCancel={() => { setAdding(false); setEditing(null); }}
          />
        </div>
      )}

      {/* Mapping list */}
      {loading ? (
        <SkeletonRows count={3} className="vault-skeleton" />
      ) : error ? (
        <ErrorState
          compact
          headline="Couldn't load the vault"
          subtitle={error}
          actions={
            <Button size="xs" leadingIcon="ph:arrow-clockwise" onClick={() => void load()}>
              Retry
            </Button>
          }
        />
      ) : mappings.length === 0 ? (
        !adding && !editing ? <EmptyState
          compact
          icon="ph:vault"
          headline={familiarId ? "No keys yet" : "No environment variables added"}
          subtitle={familiarId
            ? `Add your own values for ${who}, one at a time or as KEY=value lines. Password managers are optional.`
            : "Add your own values when you need them. Enter one variable or paste KEY=value lines. Password managers are optional."}
          actions={
            <Button
              size="xs"
              leadingIcon="ph:plus"
              onClick={() => { setAdding(true); setEditing(null); }}
              disabled={adding}
            >
              {addLabel}
            </Button>
          }
        /> : null
      ) : (
        <>
          {mappings.length > 3 ? (
            <SearchInput
              value={query}
              onValueChange={setQuery}
              onClear={() => setQuery("")}
              placeholder="Search secrets…"
              aria-label="Search secrets"
              containerClassName="vault-filter"
            />
          ) : null}
          {visibleMappings.length === 0 ? (
            <div className="vault-footer-note">No secrets match “{query.trim()}”.</div>
          ) : (
        <div className="vault-list">
          {visibleMappings.map((m) => {
            const granted = m.scope === "shared" ||
              m.scope.includes(familiarId?.trim().toLowerCase() ?? "");
            return (
            <div
              key={m.key}
              className={`vault-row${m.status === "error" || m.status === "unresolved" ? " vault-row--warn" : ""}`}
              data-granted={familiarId ? granted : undefined}
              data-access={familiarId ? "" : undefined}
              data-needs-confirmation={m.needsConfirmation || undefined}
            >
              <div className="vault-row-main">
                <code className="vault-row-key">{m.key}</code>
                <StatusBadge status={m.status} storage={m.storage} />
                {m.required && <span className="vault-required-pill">required</span>}
              </div>
              {m.ref && (
                <div className="vault-row-ref">{m.ref}</div>
              )}
              {/* A familiar's list says this with its badge; the full Vault names the store. */}
              {!familiarId && m.storage === "encrypted" && !m.ref && (
                <div className="vault-row-ref">Local encrypted secret</div>
              )}
              {!familiarId && m.storage === "environment" && !m.ref && (
                <div className="vault-row-ref">Environment-owned value</div>
              )}
              {m.description && (
                <div className="vault-row-desc">{m.description}</div>
              )}
              {familiarId ? (
                <div className="vault-row-access">
                  {m.scope === "shared"
                    ? "Every familiar can use this"
                    : granted ? `${who} can use this` : `${who} can't use this yet`}
                </div>
              ) : null}
              {m.error && (
                <div className="vault-row-error">{m.error}</div>
              )}
              <div className="vault-row-actions">
                {m.needsConfirmation ? (
                  <button
                    type="button"
                    className="vault-btn focus-ring"
                    onClick={() => { setEditing(m); setAdding(false); }}
                  >
                    Review reference
                  </button>
                ) : null}
                {m.ref && (
                  <button
                    type="button"
                    className="vault-action-btn focus-ring"
                    title={copiedKey === m.key ? "Copied" : "Copy reference"}
                    aria-label={`Copy the secure reference for ${m.key}`}
                    onClick={() => void handleCopyRef(m.key, m.ref!)}
                  >
                    <Icon name={copiedKey === m.key ? "ph:check" : "ph:copy"} width={11} />
                  </button>
                )}
                {familiarId ? (
                  m.scope === "shared" ? null : (
                    <Button
                      size="xs"
                      variant={granted ? "ghost" : "secondary"}
                      title={granted ? "Revoke from familiar" : "Grant to familiar"}
                      aria-label={`${granted ? "Revoke" : "Grant"} ${m.key} ${granted ? "from" : "to"} ${who}`}
                      disabled={grantBusyKey === m.key}
                      onClick={() => void updateFamiliarGrant(m, granted)}
                    >
                      {granted ? "Revoke" : "Grant"}
                    </Button>
                  )
                ) : (
                  <>
                    <button
                      type="button"
                      className="vault-action-btn focus-ring"
                      title="Edit"
                      onClick={() => { setEditing(m); setAdding(false); }}
                    >
                      <Icon name="ph:pencil-simple" width={11} />
                    </button>
                    <button
                      type="button"
                      className="vault-action-btn vault-action-btn--danger focus-ring"
                      title="Remove mapping"
                      onClick={() => handleDelete(m.key)}
                    >
                      <Icon name="ph:trash" width={11} />
                    </button>
                  </>
                )}
              </div>
            </div>
            );
          })}
        </div>
          )}
        </>
      )}

      {/* Footer note */}
      <div className="vault-footer-note">
        {familiarId
          ? "Values you add are encrypted on this device. Keys already in your environment or .env.local stay where they are."
          : "Values you enter are encrypted on this device. 1Password and Dashlane are used only for saved references. Existing launch environment and .env.local values stay in place."}
      </div>
      {grantError ? (
        <div className="vault-row-error" role="alert">{grantError}</div>
      ) : null}

      {deletePending ? (
        <UndoToast
          key={deletePending.id}
          message={`Deleted ${deletePending.label}`}
          undoAriaLabel="Undo delete"
          onUndo={undoDelete}
          onDismiss={commitDelete}
        />
      ) : null}
    </div>
  );
}
