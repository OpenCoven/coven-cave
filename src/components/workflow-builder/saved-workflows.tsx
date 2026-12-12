"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { useAnnouncer } from "@/components/ui/live-region";
import { SkeletonRows } from "@/components/ui/skeleton";
import { catalogNode } from "@/lib/flow/flow-catalog";
import { browserBuilderStorage, readBuilderDraft } from "@/lib/flow/flow-builder-store";
import type { FlowDoc } from "@/lib/flow/flow-doc";
import { relativeTime } from "@/lib/relative-time";
import type { Familiar } from "@/lib/types";

export function SavedWorkflows({ onOpen, familiars }: { onOpen: (doc: FlowDoc) => void; familiars: readonly Familiar[] }) {
  const [flows, setFlows] = useState<FlowDoc[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const confirm = useConfirm();
  const { announce } = useAnnouncer();

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    setFlows(null);
    async function load() {
      try {
        const response = await fetch("/api/flows", { signal: controller.signal, cache: "no-store" });
        const result = await response.json();
        if (!response.ok || !Array.isArray(result.flows)) throw Error();
        if (!controller.signal.aborted) setFlows(result.flows);
      } catch {
        if (!controller.signal.aborted) setError("Couldn’t load saved workflows.");
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt]);

  async function select(flow: FlowDoc, remove = false) {
    if (remove && !await confirm({ title: `Delete “${flow.name}”?`, body: "This deletes the saved workflow. Local drafts stay on this device.", confirmLabel: "Delete", danger: true })) return;
    setBusy(flow.id);
    setError("");
    try {
      const response = await fetch(`/api/flows?id=${encodeURIComponent(flow.id)}`, { method: remove ? "DELETE" : "GET", cache: "no-store" });
      const result = await response.json();
      if (remove && response.status === 409 && result.error) {
        setError(result.error);
        announce(result.error, "assertive");
        return;
      }
      if (!response.ok || !result.ok) throw Error();
      if (remove) {
        setFlows((previous) => previous?.filter((item) => item.id !== flow.id) ?? []);
        heading.current?.focus();
        announce(`Deleted ${flow.name}.`);
      } else {
        if (result.flow?.id !== flow.id) throw Error();
        onOpen(result.flow);
      }
    } catch {
      setError(remove ? "Couldn’t delete the workflow." : "Couldn’t open the workflow.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-label="Saved workflows" className="@container p-4">
      <h2 ref={heading} tabIndex={-1} className="focus-ring">Saved workflows</h2>
      {error && <ErrorState compact headline={error} actions={<Button onClick={() => setAttempt((value) => value + 1)}>Reload workflows</Button>} />}
      {!error && !flows && <div role="status" aria-label="Loading saved workflows"><SkeletonRows count={2} /></div>}
      {flows?.length === 0 && <EmptyState compact headline="No saved workflows" />}
      <ul>{flows?.map((flow) => {
        const familiarId = readBuilderDraft(browserBuilderStorage(), flow.id)?.familiarId;
        const familiar = familiars.find((item) => item.id === familiarId)?.display_name ?? familiarId;
        const triggers = flow.nodes.filter((node) => catalogNode(node.type)?.isTrigger).map((node) => node.name);
        return <li key={flow.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 py-2 @md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
          <Button variant="ghost" className="min-w-0 max-w-full justify-self-start" title={flow.name} disabled={busy !== null} onClick={() => void select(flow)}>
            <span className="truncate">{flow.name}</span>
          </Button>
          <span className="col-start-1 row-start-2 wrap-anywhere px-3 text-muted-foreground @md:col-start-2 @md:row-start-1">{triggers.join(", ") || "No trigger"} · Saved {relativeTime(flow.updatedAt)}{familiar ? ` · ${familiar}` : ""}</span>
          <Button variant="ghost" className="col-start-2 row-span-2 row-start-1 @md:col-start-3 @md:row-span-1" disabled={busy !== null} aria-label={`Delete ${flow.name}`} onClick={() => void select(flow, true)}>Delete</Button>
        </li>;
      })}</ul>
    </section>
  );
}
