"use client";
// Repair view for a familiar whose ward config can't be read (#6744).
//
// R12 still holds: the familiar is blocked, no thread is listed, the sanitized
// daemon error stays in the trace, and no authority action is offered. What
// this view adds is the way out — the cause in plain language, the file to
// change, the shape to change it to, and a re-read to confirm the fix.
//
// Cave never edits ward.toml. It is the familiar's authority configuration, so
// the change belongs to the principal; Cave only shows what to change and
// reads again.
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { useAnnouncer } from "@/components/ui/live-region";
import { TraceDrawer } from "@/components/threads-chrome";
import { DEGRADED_FAMILIAR_PILL, StatusPill } from "@/components/weave-rail";
import { Icon } from "@/lib/icon";
import { repairModel, traceForDegradedFamiliar } from "@/lib/weave-rail";
import type { DegradedFamiliarView, ThreadsMeta } from "@/lib/threads-read";

export function WeaveRepair({
  entry,
  peers,
  meta,
  checking,
  showBack,
  onBack,
  onCheckAgain,
}: {
  entry: DegradedFamiliarView;
  /** Other familiars blocked by the same cause — one fix pattern covers them. */
  peers: string[];
  meta: ThreadsMeta;
  /** A re-read is in flight; the last verified state stays on screen. */
  checking: boolean;
  showBack: boolean;
  onBack: () => void;
  onCheckAgain: () => void;
}) {
  const model = repairModel(entry);
  const { announce } = useAnnouncer();
  const [tracing, setTracing] = useState(false);
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");

  const copyExample = async () => {
    if (!model.example) return;
    try {
      await navigator.clipboard.writeText(model.example);
      setCopy("copied");
      announce("Example copied.");
    } catch {
      setCopy("failed");
      announce("Couldn't copy the example. Select the text instead.", "assertive");
    }
    window.setTimeout(() => setCopy("idle"), 1800);
  };

  return (
    <>
      <div className="wv-detail-head">
        {showBack ? (
          <IconButton
            icon="ph:arrow-left"
            size="md"
            className="wv-only-narrow"
            onClick={onBack}
            aria-label="Back to weaves"
          />
        ) : null}
        <div className="wv-detail-head__main">
          <h2 className="wv-detail-title">
            {entry.familiarId}
            <span className="wv-detail-hash">ward unreadable</span>
          </h2>
          <p className="wv-detail-summary">
            Protection can&apos;t be verified, so no threads are listed. {entry.familiarId}&apos;s
            weave returns once Coven can read its ward config.
          </p>
        </div>
        <StatusPill pill={DEGRADED_FAMILIAR_PILL} explain />
        <Button variant="ghost" size="sm" leadingIcon="ph:path" onClick={() => setTracing(true)}>
          Trace to source
        </Button>
      </div>

      <div className="wv-detail-body">
        {tracing ? (
          <TraceDrawer trace={traceForDegradedFamiliar(entry, meta)} onClose={() => setTracing(false)} />
        ) : null}

        <section aria-label="Cause" className="wv-repair__section">
          <h3 className="wv-eyebrow">Cause</h3>
          <p className="wv-repair__title">{model.cause.title}</p>
          <p className="wv-repair__text">
            {model.cause.explanation}
            {model.declarationCount !== null
              ? ` ${model.declarationCount} declaration${model.declarationCount === 1 ? " still uses" : "s still use"} the old format.`
              : ""}
          </p>
          <p className="wv-repair__reported">
            <span className="wv-repair__label">Coven reported</span>
            <code>{model.reported || "No detail was given."}</code>
          </p>
        </section>

        <section aria-label="How to repair" className="wv-repair__section">
          <h3 className="wv-eyebrow">How to repair</h3>
          <ol className="wv-repair__steps">
            {model.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          {model.example ? (
            <div className="wv-repair__example">
              <div className="wv-repair__example-head">
                <span className="wv-repair__label">Target shape</span>
                <Button
                  variant="ghost"
                  size="sm"
                  leadingIcon={copy === "copied" ? "ph:check" : "ph:copy"}
                  onClick={() => void copyExample()}
                >
                  {copy === "copied" ? "Copied" : "Copy example"}
                </Button>
              </div>
              <pre className="wv-repair__code">
                <code>{model.example}</code>
              </pre>
            </div>
          ) : null}
          {peers.length > 0 ? (
            <p className="wv-repair__peers">
              The same cause blocks {peers.join(", ")}. The same change repairs each of them.
            </p>
          ) : null}
        </section>

        <div className="wv-repair__actions">
          <Button
            variant="primary"
            size="sm"
            leadingIcon="ph:arrows-clockwise"
            disabled={checking}
            onClick={onCheckAgain}
          >
            {checking ? "Checking…" : "Check again"}
          </Button>
          <p className="wv-repair__note">
            <Icon name="ph:lock-simple" aria-hidden />
            Cave never edits ward.toml. It holds this familiar&apos;s authority rules, so the change
            is yours to make.
          </p>
        </div>
      </div>
    </>
  );
}
