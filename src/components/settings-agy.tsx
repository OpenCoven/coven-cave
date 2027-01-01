"use client";

// Settings → Antigravity CLI (#6857): whether AGY is installed and from
// where, its version against Cave's floor, and its sign-in. Cave installs or
// updates only the Homebrew cask (`brew install|upgrade --cask
// antigravity-cli`); other installs get the way to update them. Sign-in
// runs `agy` in a terminal, where AGY prints its sign-in address.

import "@/styles/settings-agy.css";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { useAnnouncer } from "@/components/ui/live-region";
import { SettingsGroup } from "@/components/ui/settings-group";
import { SkeletonRows } from "@/components/ui/skeleton";
import { HarnessAuthTerminal } from "@/components/harness-auth-terminal";
import type { AgySetupAction, AgySetupStatus } from "@/lib/agy-install";
import { useCopy } from "@/lib/use-copy";
import { SettingsPage } from "./settings-layout";

type Tone = "success" | "warning" | "danger";

function isStatus(value: unknown): value is AgySetupStatus {
  return typeof value === "object" && value !== null &&
    typeof (value as { installed?: unknown }).installed === "boolean" &&
    typeof (value as { source?: unknown }).source === "string";
}

function errorMessage(value: unknown, fallback: string): string {
  const error = typeof value === "object" && value !== null ? (value as { error?: unknown }).error : null;
  return typeof error === "string" && error.trim() ? error : fallback;
}

function statusLine(status: AgySetupStatus): { tone: Tone; text: string } {
  if (!status.installed) return { tone: "warning", text: "Not installed" };
  const version = status.version ? `Version ${status.version}` : "Installed";
  if (status.belowFloor) return { tone: "danger", text: `${version} · older than ${status.minimumVersion}, the oldest Cave supports` };
  if (status.signIn === "signed-out") return { tone: "warning", text: `${version} · signed out` };
  if (status.signIn === "signed-in") return { tone: "success", text: `${version} · signed in` };
  return { tone: "warning", text: `${version} · sign-in not confirmed` };
}

const SOURCE_LABEL: Record<AgySetupStatus["source"], string | null> = {
  homebrew: "Installed with Homebrew (antigravity-cli)",
  "install-script": "Installed with the Antigravity installer (~/.local/bin)",
  "windows-script": "Installed with the Antigravity installer (%LOCALAPPDATA%\\agy\\bin)",
  other: "Installed from another source",
  missing: null,
};

const SIGN_IN_FAILURE = { harness: "agy", harnessLabel: "Antigravity CLI", loginCommand: "agy", kind: "login" as const };

export function AgySection() {
  const { announce } = useAnnouncer();
  const { copied, copy } = useCopy();
  const [status, setStatus] = useState<AgySetupStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [running, setRunning] = useState<AgySetupAction | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const request = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setChecking(true);
    try {
      const response = await fetch("/api/runtimes/agy", { cache: "no-store", signal: controller.signal });
      const json: unknown = await response.json().catch(() => null);
      const next = (json as { status?: unknown } | null)?.status;
      if (!response.ok || !isStatus(next)) {
        setLoadError(errorMessage(json, "Couldn't check the Antigravity CLI. Try again."));
        return;
      }
      setStatus(next);
      setLoadError(null);
    } catch (error) {
      if ((error as { name?: string }).name !== "AbortError") setLoadError("Cave's server didn't answer. Try again.");
    } finally {
      if (request.current === controller) setChecking(false);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, [load]);

  const run = useCallback(async (action: AgySetupAction) => {
    setRunning(action);
    setActionError(null);
    announce(action === "install" ? "Installing the Antigravity CLI with Homebrew." : "Updating the Antigravity CLI with Homebrew.");
    try {
      const response = await fetch("/api/runtimes/agy", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, confirm: true }),
      });
      const json: unknown = await response.json().catch(() => null);
      const next = (json as { status?: unknown } | null)?.status;
      if (isStatus(next)) setStatus(next);
      if (!response.ok) {
        const message = errorMessage(json, "Homebrew didn't finish. Try again.");
        setActionError(message);
        announce(message, "assertive");
        return;
      }
      // Homebrew also succeeds when the cask is already current, so name the
      // version that is installed now rather than claim a change.
      const version = isStatus(next) && next.version ? ` (${next.version})` : "";
      announce(action === "install" ? `Antigravity CLI installed${version}.` : `Antigravity CLI is up to date${version}.`);
      // Runtime pickers and the summoning circle re-read installed harnesses.
      window.dispatchEvent(new Event("cave:familiars-refresh"));
    } catch {
      setActionError("Cave's server didn't answer. Try again.");
    } finally {
      setRunning(null);
    }
  }, [announce]);

  const line = status ? statusLine(status) : null;
  const sourceLabel = status ? SOURCE_LABEL[status.source] : null;

  return (
    <SettingsPage
      title="Antigravity CLI"
      section="agy"
    >
      <SettingsGroup
        label="Install and sign-in"
        description="Familiars on the Antigravity CLI edit files only in folders they can write to, and run no shell commands."
      >
        {!status && !loadError ? (
          <div role="status" aria-label="Checking the Antigravity CLI" aria-busy="true"><SkeletonRows count={3} /></div>
        ) : null}
        {loadError && !status ? (
          <ErrorState
            headline="Couldn't check the Antigravity CLI"
            subtitle={loadError}
            actions={<Button size="sm" onClick={() => void load()}>Retry</Button>}
          />
        ) : null}
        {status && line ? (
          <div className="settings-agy__card" aria-busy={running ? true : undefined}>
            <div className="settings-agy__status-row">
              <p className="settings-agy__status" data-tone={line.tone} role="status">
                <span className="settings-agy__dot" aria-hidden="true" />
                <span>{line.text}</span>
              </p>
              <Button variant="ghost" size="xs" disabled={checking || running !== null} onClick={() => void load()}>
                {checking ? "Checking…" : "Check again"}
              </Button>
            </div>
            {sourceLabel ? <p className="settings-agy__fact">{sourceLabel}</p> : null}
            <p className="settings-agy__help">{status.guidance}</p>
            <div className="settings-agy__actions">
              {status.canInstall ? (
                <Button size="sm" disabled={running !== null} onClick={() => void run("install")}>
                  {running === "install" ? "Installing…" : "Install with Homebrew"}
                </Button>
              ) : null}
              {status.canUpdate ? (
                <Button size="sm" variant={status.belowFloor ? "primary" : "secondary"} disabled={running !== null} onClick={() => void run("update")}>
                  {running === "update" ? "Updating…" : "Update with Homebrew"}
                </Button>
              ) : null}
              {status.installed && status.signIn !== "signed-in" ? (
                <Button size="sm" variant="secondary" disabled={running !== null} onClick={() => setSigningIn(true)}>
                  Sign in to Antigravity CLI
                </Button>
              ) : null}
              {status.manualCommand ? (
                <Button size="sm" variant="ghost" onClick={() => copy(status.manualCommand!)}>
                  {copied ? "Copied" : `Copy \`${status.manualCommand}\``}
                </Button>
              ) : null}
            </div>
            {running ? (
              <p className="settings-agy__help" role="status">Homebrew can take a few minutes. Keep Cave open until it finishes.</p>
            ) : null}
            {loadError ? <p className="settings-agy__error" role="alert">{loadError}</p> : null}
            {actionError ? <p className="settings-agy__error" role="alert">{actionError}</p> : null}
          </div>
        ) : null}
      </SettingsGroup>
      {signingIn ? (
        <HarnessAuthTerminal
          failure={SIGN_IN_FAILURE}
          onClose={() => {
            setSigningIn(false);
            void load();
          }}
        />
      ) : null}
    </SettingsPage>
  );
}
