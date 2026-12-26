"use client";

// The chat card for a familiar's workflow changes (#6821).
//
// Inside the Workflow builder studio, the card applies its batch to the draft
// once (keyed, so re-renders and reopened chats never apply it twice) and
// then shows what happened as a checklist: applied, skipped or rejected, each
// with its reason. "Undo these changes" reverts the batch while it is still
// the latest change.
//
// Outside the studio it is inert: it lists the proposed changes and says to
// open the builder. It never saves, runs or activates a workflow.

import { useEffect, useMemo, useSyncExternalStore } from "react";
import "@/styles/flow-ops-card.css";
import { Button } from "@/components/ui/button";
import { useAnnouncer } from "@/components/ui/live-region";
import { Icon, type IconName } from "@/lib/icon";
import { canUndoBatch } from "@/lib/flow/flow-builder-state";
import type { FlowBuilderStore } from "@/lib/flow/flow-builder-store";
import {
  flowOpsBatchKey,
  parseFlowOpsPayload,
  type FlowOpResult,
  type FlowOpStatus,
  type FlowOpsPayload,
} from "@/lib/flow/flow-ops";
import { useFlowBuilderBridge } from "./flow-builder-bridge";

const STATUS_ICON: Record<FlowOpStatus, IconName> = {
  applied: "ph:check-circle",
  skipped: "ph:minus-circle",
  rejected: "ph:x-circle",
};

const STATUS_TEXT: Record<FlowOpStatus, string> = {
  applied: "Done",
  skipped: "No change",
  rejected: "Not applied",
};

export function FlowOpsCard({ raw }: { raw: string }) {
  const parsed = useMemo(() => parseFlowOpsPayload(raw), [raw]);
  const store = useFlowBuilderBridge();

  if (!parsed.ok) {
    return (
      <section className="flow-ops-card" data-state="error" aria-label="Workflow change">
        <header className="flow-ops-card__head">
          <Icon name="ph:warning" aria-hidden />
          <span className="flow-ops-card__title">This workflow change couldn’t be read</span>
        </header>
        <p className="flow-ops-card__note">{parsed.error} Ask your familiar to send it again.</p>
      </section>
    );
  }
  if (!store) return <InertFlowOpsCard payload={parsed.payload} />;
  return <LiveFlowOpsCard store={store} payload={parsed.payload} batchKey={flowOpsBatchKey(parsed.payload, raw)} />;
}

function LiveFlowOpsCard({ store, payload, batchKey }: { store: FlowBuilderStore; payload: FlowOpsPayload; batchKey: string }) {
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  const record = state.batches[batchKey];
  const { announce } = useAnnouncer();

  useEffect(() => {
    if (store.getState().batches[batchKey]) return;
    store.applyBatch(batchKey, payload);
    const applied = store.getState().batches[batchKey];
    if (applied?.status === "applied") {
      const count = applied.results.filter((entry) => entry.status === "applied").length;
      announce(`Your familiar made ${count} ${count === 1 ? "change" : "changes"} to the workflow.`);
    }
    // The batch key identifies the payload; applying is keyed and idempotent.
  }, [announce, batchKey, payload, store]);

  if (!record) {
    return (
      <section className="flow-ops-card" data-state="pending" aria-label="Workflow change" aria-busy="true">
        <header className="flow-ops-card__head">
          <Icon name="ph:tree-structure" aria-hidden />
          <span className="flow-ops-card__title">Updating the workflow…</span>
        </header>
      </section>
    );
  }

  const undoable = canUndoBatch(state, batchKey);
  const title = record.status === "not-applied"
    ? "Workflow not changed"
    : record.undone
      ? "Changes undone"
      : payload.summary ?? "Workflow updated";

  return (
    <section className="flow-ops-card" data-state={record.undone ? "undone" : record.status} aria-label="Workflow change">
      <header className="flow-ops-card__head">
        <Icon name="ph:tree-structure" aria-hidden />
        <span className="flow-ops-card__title">{title}</span>
      </header>
      {record.reason ? <p className="flow-ops-card__note">{record.reason}</p> : null}
      <ResultList results={record.results} />
      {record.status === "applied" && !record.undone ? (
        <div className="flow-ops-card__actions">
          <Button
            size="xs"
            variant="ghost"
            leadingIcon="ph:arrow-counter-clockwise"
            disabled={!undoable}
            title={undoable ? undefined : "Undo later changes first"}
            onClick={() => {
              store.undoBatch(batchKey);
              announce("Undid your familiar’s changes to the workflow.");
            }}
          >
            Undo these changes
          </Button>
          {!undoable ? <span className="flow-ops-card__hint">Undo later changes first</span> : null}
        </div>
      ) : null}
    </section>
  );
}

function ResultList({ results }: { results: FlowOpResult[] }) {
  if (results.length === 0) return null;
  return (
    <ul className="flow-ops-card__list">
      {results.map((result) => (
        <li key={result.index} className="flow-ops-card__item" data-status={result.status}>
          <Icon name={STATUS_ICON[result.status]} className="flow-ops-card__status" aria-hidden />
          <span className="sr-only">{STATUS_TEXT[result.status]}: </span>
          <span className="flow-ops-card__label">{result.label}</span>
          {result.reason ? <span className="flow-ops-card__reason">{result.reason}</span> : null}
        </li>
      ))}
    </ul>
  );
}

const OP_VERB: Record<string, string> = {
  set_name: "Name the workflow",
  set_trigger: "Set the trigger",
  add_node: "Add a step",
  update_params: "Change a step’s settings",
  rename_node: "Rename a step",
  remove_node: "Remove a step",
  connect: "Connect two steps",
  disconnect: "Disconnect two steps",
};

function InertFlowOpsCard({ payload }: { payload: FlowOpsPayload }) {
  return (
    <section className="flow-ops-card" data-state="inert" aria-label="Workflow change">
      <header className="flow-ops-card__head">
        <Icon name="ph:tree-structure" aria-hidden />
        <span className="flow-ops-card__title">{payload.summary ?? "Proposed workflow changes"}</span>
      </header>
      <ul className="flow-ops-card__list">
        {payload.ops.map((op, index) => (
          <li key={index} className="flow-ops-card__item" data-status="proposed">
            <span className="flow-ops-card__label">
              {OP_VERB[op.op] ?? op.op}
              {"name" in op && op.name ? `: ${op.name}` : "type" in op && op.type ? `: ${op.type}` : ""}
            </span>
          </li>
        ))}
      </ul>
      <p className="flow-ops-card__note">Open this chat in the workflow builder to apply these changes.</p>
    </section>
  );
}
