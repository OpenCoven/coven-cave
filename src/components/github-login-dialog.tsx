"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "./ui/button";
import { Modal } from "./ui/modal";
import { useAnnouncer } from "./ui/live-region";
import { openSystemBrowserUrl } from "@/lib/open-external";
import { Icon } from "@/lib/icon";
import { useCopy } from "@/lib/use-copy";
import { useArmedConfirm } from "@/lib/use-armed-confirm";

type DeviceFlow = { id: string; userCode: string; delay: number; expires: number };

async function authorize(action: string, id?: string) {
  const res = await fetch("/api/github/oauth", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, id }), cache: "no-store", signal: AbortSignal.timeout(25_000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || data?.error) {
    throw new Error(typeof data?.error === "string" ? data.error : `GitHub sign-in is unavailable (HTTP ${res.status}). Try again.`);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("GitHub sign-in returned an incomplete response. Try again.");
  }
  return data;
}

export function GitHubLoginDialog({ username, hasPat, canRemoveStoredPat, onSaved, onClose }: {
  username: string | null; hasPat: boolean; canRemoveStoredPat: boolean; onSaved: () => void; onClose: () => void;
}) {
  const [flow, setFlow] = useState<DeviceFlow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mounted = useRef(false);
  const pending = useRef<string | null>(null);
  const actionPending = useRef(false);
  const saved = useRef(onSaved);
  const remove = useArmedConfirm();
  const { copy, copied } = useCopy();
  const { announce } = useAnnouncer();
  useEffect(() => { saved.current = onSaved; }, [onSaved]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (pending.current) void authorize("cancel", pending.current).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (!flow) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        if (Date.now() >= flow.expires) throw new Error("The code expired. Sign in again for a new one.");
        const result = await authorize("poll", flow.id);
        if (stopped) return;
        if (result.status === "connected" && typeof result.login === "string" && result.login) {
          pending.current = null;
          announce(`Signed in to GitHub as ${result.login}.`);
          saved.current();
        } else if (result.status === "pending" && Number.isFinite(result.delay) && result.delay > 0) {
          timer = setTimeout(poll, result.delay * 1000);
        } else {
          throw new Error("Could not confirm GitHub sign-in. Try again.");
        }
      } catch (cause) {
        if (stopped) return;
        void authorize("cancel", flow.id).catch(() => {});
        pending.current = null;
        setFlow(null);
        setError(cause instanceof Error ? cause.message : "GitHub sign-in failed.");
      }
    };
    timer = setTimeout(poll, flow.delay * 1000);
    return () => { stopped = true; clearTimeout(timer); };
  }, [flow, announce]);

  async function start() {
    if (actionPending.current) return;
    actionPending.current = true;
    setBusy(true);
    setError("");
    try {
      const next: DeviceFlow = await authorize("start");
      if (typeof next.id !== "string" || !next.id || typeof next.userCode !== "string" || !next.userCode || !Number.isFinite(next.delay) || next.delay <= 0 || !Number.isFinite(next.expires) || next.expires <= Date.now()) {
        throw new Error("GitHub did not return a valid sign-in code. Try again.");
      }
      if (!mounted.current) { void authorize("cancel", next.id).catch(() => {}); return; }
      pending.current = next.id;
      setFlow(next);
    } catch (cause) { if (mounted.current) setError(cause instanceof Error ? cause.message : "Could not start GitHub sign-in."); }
    finally { actionPending.current = false; if (mounted.current) setBusy(false); }
  }

  async function disconnect() {
    if (actionPending.current) return;
    actionPending.current = true;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/github/pat", { method: "DELETE" });
      if (!res.ok) throw new Error("Could not remove the saved connection.");
      announce("Local GitHub connection removed.");
      onSaved();
    } catch { setError("Could not remove the saved connection. Try again."); }
    finally { actionPending.current = false; if (mounted.current) setBusy(false); }
  }
  return (
    <Modal open title="GitHub connection" cycleTabFocus onClose={() => { if (!actionPending.current) onClose(); }}
      dismissOnBackdrop={!busy} dismissOnEscape={!busy}
      footerActions={flow ? (
        <Button variant="primary" trailingIcon="ph:arrow-square-out" onClick={() => void openSystemBrowserUrl("https://github.com/login/device", {
          fallback: () => setError("Open github.com/login/device in your browser and enter the code shown here."),
        })}>Continue on GitHub</Button>
      ) : <>
        {canRemoveStoredPat && <Button variant="ghost" disabled={busy} onClick={() => remove.trigger(() => void disconnect())}>{remove.armed ? "Confirm disconnect" : "Disconnect local account"}</Button>}
        <Button variant="primary" disabled={busy} loading={busy} onClick={() => void start()}>{hasPat ? "Sign in with another account" : "Sign in with GitHub"}</Button>
      </>}
    >
      <div className="grid gap-4">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-[var(--radius-control)] bg-[var(--bg-hover)]">
            <Icon name="ph:github-logo" width={22} aria-hidden />
          </span>
          <div>
            <p className="font-medium">{flow ? "Authorize Cave on GitHub" : hasPat ? (username ? `Connected as @${username}` : "Account connected") : "Connect your GitHub account"}</p>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">{flow ? "Copy the one-time code and enter it on GitHub." : "Access repositories, issues, and pull requests in Coding Desk."}</p>
          </div>
        </div>
        {flow && <>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-base)] px-4 py-3">
            <code aria-label="GitHub verification code" className="select-all font-mono text-lg tracking-widest">{flow.userCode}</code>
            <Button size="sm" variant="secondary" leadingIcon="ph:copy" onClick={() => copy(flow.userCode)}>{copied ? "Copied" : "Copy code"}</Button>
          </div>
          <p role="status" className="text-sm text-[var(--text-muted)]">Waiting for approval on GitHub…</p>
        </>}
        {error && <p role="alert" className="text-sm text-[var(--color-warning)]">{error}</p>}
      </div>
    </Modal>
  );
}
