"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Input } from "@opencoven/ui/components/ui/input";
import { Switch } from "@opencoven/ui/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { IconButton } from "@/components/ui/icon-button";
import { useAnnouncer } from "@/components/ui/live-region";

/**
 * Event subscriptions modal for the GitHub surface: pick repos to watch and
 * which events (opened PRs, CI completions) land in the Cave notification
 * bell. Backed by /api/github/subscriptions; the server-side watcher
 * (`github-watcher.ts`) does the polling.
 */

type Prefs = {
  enabled: boolean;
  events: { prOpened: boolean; ciCompleted: boolean };
  repos: string[];
};

type Props = {
  /** Watcher polling needs a PAT — without one we render a hint instead. */
  hasPat: boolean;
  onConnectPat: () => void;
  onClose: () => void;
};

export function GithubSubscriptionsModal({ hasPat, onConnectPat, onClose }: Props) {
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [repoInput, setRepoInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const descriptionId = useId();
  const { announce } = useAnnouncer();

  useEffect(() => {
    if (!hasPat) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/github/subscriptions");
        const data = await res.json().catch(() => null);
        if (cancelled) return;
        if (res.ok && data?.ok) setPrefs(data.prefs as Prefs);
        else setError(data?.error ?? "Could not load subscription settings.");
      } catch {
        if (!cancelled) setError("Could not load subscription settings.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hasPat, loadAttempt]);

  const patch = useCallback(
    async (body: Record<string, unknown>, confirmation?: string): Promise<boolean> => {
      if (savingRef.current) return false;
      savingRef.current = true;
      setSaving(true);
      setError(null);
      try {
        const res = await fetch("/api/github/subscriptions", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) {
          setError(data?.error ?? "Saving failed — please try again.");
          return false;
        }
        setPrefs(data.prefs as Prefs);
        if (confirmation) announce(confirmation, "polite");
        return true;
      } catch {
        setError("Network error — please try again.");
        return false;
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    },
    [announce],
  );

  const addRepo = useCallback(async () => {
    const repo = repoInput.trim();
    if (!repo || !prefs) return;
    const ok = await patch({ repos: [...prefs.repos, repo] });
    if (ok) {
      setRepoInput("");
      announce(`Watching ${repo}`, "polite");
    }
  }, [repoInput, prefs, patch, announce]);

  const removeRepo = useCallback(
    async (repo: string) => {
      if (!prefs) return;
      const ok = await patch({ repos: prefs.repos.filter((r) => r !== repo) });
      if (ok) announce(`Stopped watching ${repo}`, "polite");
    },
    [prefs, patch, announce],
  );

  return (
    <Modal open onClose={onClose} breadcrumb={["Event subscriptions"]} ariaDescribedBy={descriptionId} cycleTabFocus>
      <p id={descriptionId} className="mb-4 text-sm text-muted-foreground">
        Cave checks watched repositories every minute and sends matching events to your inbox.
      </p>

      {!hasPat ? (
        <div className="mb-4 flex flex-col gap-2">
          <p className="text-[length:var(--text-sm)] text-[var(--text-secondary)]">
            Connect a GitHub personal access token to watch repositories.
          </p>
          <Button size="xs" variant="primary" leadingIcon="ph:key" onClick={onConnectPat}>
            Connect GitHub token
          </Button>
        </div>
      ) : !prefs ? (
        error ? null : <p role="status" className="text-sm text-muted-foreground">Loading subscriptions…</p>
      ) : (
        <>
          <Switch
            className="mb-3"
            checked={prefs.enabled}
            readOnly={saving}
            aria-busy={saving}
            onCheckedChange={(enabled) => void patch({ enabled }, enabled ? "Subscriptions enabled." : "Subscriptions disabled.")}
          >
            Enable subscriptions
          </Switch>

          <div role="group" aria-label="Notification events" className="mb-4 flex flex-col items-start gap-1">
            <Switch
              density="compact"
              disabled={!prefs.enabled}
              readOnly={saving}
              checked={prefs.events.prOpened}
              onCheckedChange={(prOpened) => void patch({ events: { prOpened } }, "Pull request preference saved.")}
            >
              Pull requests opened
            </Switch>
            <Switch
              density="compact"
              disabled={!prefs.enabled}
              readOnly={saving}
              checked={prefs.events.ciCompleted}
              onCheckedChange={(ciCompleted) => void patch({ events: { ciCompleted } }, "CI run preference saved.")}
            >
              CI runs completed
            </Switch>
          </div>

          <h3 className="mb-2 border-t border-border pt-4 text-sm font-medium">Watched repositories</h3>
          <form
            className="mb-2 flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void addRepo();
            }}
          >
            <Input
              type="text"
              value={repoInput}
              onChange={(e) => setRepoInput(e.target.value)}
              placeholder="owner/repo"
              aria-label="Repository to watch"
              className="min-w-0 flex-1"
            />
            <Button size="xs" variant="secondary" type="submit" disabled={saving || !repoInput.trim()}>
              Watch
            </Button>
          </form>

          {prefs.repos.length === 0 ? (
            <p className="text-[length:var(--text-sm)] text-[var(--text-muted)]">
              No repositories watched.
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {prefs.repos.map((repo) => (
                <li
                  key={repo}
                  className="flex items-center justify-between gap-2 text-[length:var(--text-sm)]"
                >
                  <span className="truncate font-mono">{repo}</span>
                  <IconButton
                    icon="ph:x"
                    size="sm"
                    aria-label={`Stop watching ${repo}`}
                    title={`Stop watching ${repo}`}
                    disabled={saving}
                    onClick={() => void removeRepo(repo)}
                  />
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {error && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-[var(--color-danger)]">{error}</p>
          {!prefs && hasPat && (
            <Button size="sm" variant="secondary" onClick={() => {
              setError(null);
              setLoadAttempt(attempt => attempt + 1);
            }}>
              Retry
            </Button>
          )}
        </div>
      )}
    </Modal>
  );
}
