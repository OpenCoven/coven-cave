import { DisclosurePanel } from "@/components/ui/disclosure";
import { Input } from "@opencoven/ui/components/ui/input";
import { useState, type FormEvent } from "react";
import type { Card } from "@/lib/cave-board-types";
import { Button } from "@/components/ui/button";
import { useAnnouncer } from "@/components/ui/live-region";

export function BoardGateReview({ card, onSaved }: { card: Card; onSaved: (card: Card) => void }) {
  const { announce } = useAnnouncer();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const deps = Array.isArray(card.dependencies) ? card.dependencies : [];
  const gate = deps.find(dep => dep?.id === card.primaryBlockerId && dep.state === "unresolved" && (dep.kind === "human" || dep.kind === "credential"));
  if (!gate || card.primaryBlockerPinned) return null;

  async function resolve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!gate || pending) return;
    const fields = new FormData(event.currentTarget);
    const actor = String(fields.get("actor") ?? "").trim();
    const evidence = String(fields.get("evidence") ?? "").trim();
    if (!actor || actor.toLowerCase() === "system" || !evidence) {
      setError("Enter the recorder’s name and a decision record.");
      return;
    }
    setPending(true);
    setError("");
    try {
      const response = await fetch(`/api/board/${encodeURIComponent(card.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "x-cave-expected-updated-at": card.updatedAt },
        body: JSON.stringify({ dependencies: deps.map(dep => dep.id === gate.id ? {
          ...dep, state: "resolved", resolvedBy: actor, resolvedAt: new Date().toISOString(), evidence,
        } : dep) }),
      });
      const result = await response.json();
      if (!response.ok || !result.card) throw new Error(result.errors?.[0]?.message ?? result.error ?? "Could not record the decision.");
      onSaved(result.card);
      announce("Gate resolution recorded.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not record the decision.");
    } finally {
      setPending(false);
    }
  }

  return <DisclosurePanel summary={<>Review approval gate · {gate.label}</>}>
    <form onSubmit={resolve} aria-label="Record gate decision">
      <label>Recorded by <Input density="compact" name="actor" className="focus-ring" required/></label>
      <label>Decision record <Input density="compact" name="evidence" className="focus-ring" required/></label>
      {error && <p role="alert">{error}</p>}
      <Button type="submit" disabled={pending}>Record approval</Button>
    </form>
  </DisclosurePanel>;
}
