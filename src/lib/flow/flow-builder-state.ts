// Builder draft state (#6821): the workflow a person and a familiar are
// editing together, with grouped undo and an idempotent record of every
// familiar batch.
//
// Pure and framework-free. The client store wraps this reducer, persists the
// durable parts, and notifies the builder and the chat cards.
//
// Rules this reducer owns:
// - Every change bumps `revision`, so a familiar's batch can name the draft
//   revision it read.
// - A familiar batch is one undo entry. A person's edit is one undo entry.
// - A batch is recorded once by key. Re-rendering the same chat turn, or
//   reopening the chat, never applies it twice.
// - A batch for a different draft is recorded as not applied.
// - Steps a person changed after the familiar's base revision are protected
//   from that batch (flow-ops.ts rejects the op and keeps the person's edit).
// - Nothing here saves, runs or activates a workflow.

import { changedOutputPorts, sameDoc, type FlowDoc } from "./flow-doc.ts";
import { applyFlowOps, type FlowOpResult, type FlowOpsPayload } from "./flow-ops.ts";

export type BuilderActor = "human" | "familiar";

export type BuilderEdit = {
  revision: number;
  actor: BuilderActor;
  label: string;
  nodeIds: string[];
  outputPorts?: string[];
  renamed?: boolean;
};

export type BuilderBatchRecord = {
  key: string;
  status: "applied" | "not-applied";
  results: FlowOpResult[];
  summary?: string;
  /** Why nothing was applied (wrong draft, every op rejected). */
  reason?: string;
  /** The revision the batch produced; undefined when nothing applied. */
  revision?: number;
  undone: boolean;
};

type HistoryEntry = {
  before: FlowDoc;
  after: FlowDoc;
  label: string;
  actor: BuilderActor;
  batchKey?: string;
};

export type FlowBuilderState = {
  doc: FlowDoc;
  /** Last saved document; null until the person first saves. */
  saved: FlowDoc | null;
  savedAt: string | null;
  revision: number;
  /** Revision the familiar last received as context. */
  seenRevision: number;
  past: HistoryEntry[];
  future: HistoryEntry[];
  edits: BuilderEdit[];
  batches: Record<string, BuilderBatchRecord>;
  /** Batch keys in arrival order, for trimming and display. */
  batchOrder: string[];
};

export type FlowBuilderAction =
  | { type: "edit"; next: FlowDoc; label: string; nodeIds: string[] }
  | { type: "apply-batch"; key: string; payload: FlowOpsPayload }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "undo-batch"; key: string }
  | { type: "mark-seen" }
  | { type: "mark-saved"; doc: FlowDoc; at: string; revision?: number }
  | { type: "reset"; doc: FlowDoc };

const HISTORY_LIMIT = 60;
const EDIT_LIMIT = 80;
const BATCH_LIMIT = 80;

export function initialBuilderState(doc: FlowDoc, saved: FlowDoc | null = null): FlowBuilderState {
  return {
    doc,
    saved,
    savedAt: null,
    revision: 0,
    seenRevision: 0,
    past: [],
    future: [],
    edits: [],
    batches: {},
    batchOrder: [],
  };
}

export function flowBuilderReducer(state: FlowBuilderState, action: FlowBuilderAction): FlowBuilderState {
  switch (action.type) {
    case "edit": {
      if (action.next === state.doc || sameDoc(action.next, state.doc)) return state;
      const revision = state.revision + 1;
      return {
        ...state,
        doc: action.next,
        revision,
        past: pushHistory(state.past, { before: state.doc, after: action.next, label: action.label, actor: "human" }),
        future: [],
        edits: pushEdit(state.edits, { revision, actor: "human", label: action.label, nodeIds: action.nodeIds, renamed: state.doc.name !== action.next.name, outputPorts: changedOutputPorts(state.doc, action.next) }),
      };
    }
    case "apply-batch":
      return applyBatch(state, action.key, action.payload);
    case "undo": {
      const entry = state.past[state.past.length - 1];
      if (!entry) return state;
      return {
        ...state,
        doc: entry.before,
        revision: state.revision + 1,
        past: state.past.slice(0, -1),
        future: [entry, ...state.future].slice(0, HISTORY_LIMIT),
        edits: pushEdit(state.edits, { revision: state.revision + 1, actor: "human", label: `Undid: ${entry.label}`, nodeIds: changedIds(entry.after, entry.before), renamed: entry.after.name !== entry.before.name, outputPorts: changedOutputPorts(entry.after, entry.before) }),
        batches: entry.batchKey ? markBatch(state.batches, entry.batchKey, true) : state.batches,
      };
    }
    case "redo": {
      const entry = state.future[0];
      if (!entry) return state;
      return {
        ...state,
        doc: entry.after,
        revision: state.revision + 1,
        past: pushHistory(state.past, entry),
        future: state.future.slice(1),
        edits: pushEdit(state.edits, { revision: state.revision + 1, actor: "human", label: `Redid: ${entry.label}`, nodeIds: changedIds(entry.before, entry.after), renamed: entry.before.name !== entry.after.name, outputPorts: changedOutputPorts(entry.before, entry.after) }),
        batches: entry.batchKey ? markBatch(state.batches, entry.batchKey, false) : state.batches,
      };
    }
    case "undo-batch":
      return canUndoBatch(state, action.key) ? flowBuilderReducer(state, { type: "undo" }) : state;
    case "mark-seen":
      return state.seenRevision === state.revision ? state : { ...state, seenRevision: state.revision };
    case "mark-saved":
      if (action.doc.id !== state.doc.id) return state;
      return {
        ...state,
        doc: action.revision === undefined || action.revision === state.revision ? action.doc : state.doc,
        saved: action.doc,
        savedAt: action.at,
      };
    case "reset":
      return initialBuilderState(action.doc, action.doc);
    default:
      return state;
  }
}

function applyBatch(state: FlowBuilderState, key: string, payload: FlowOpsPayload): FlowBuilderState {
  if (state.batches[key]) return state;
  if (payload.flowId !== state.doc.id) {
    return recordBatch(state, {
      key,
      status: "not-applied",
      results: [],
      ...(payload.summary ? { summary: payload.summary } : {}),
      reason: "This change was written for a different workflow draft.",
      undone: false,
    });
  }

  const base = payload.baseRevision ?? state.seenRevision;
  const laterEdits = state.edits.filter((edit) => edit.actor === "human" && edit.revision > base);
  const result = applyFlowOps(state.doc, payload, {
    protectName: laterEdits.some(edit => edit.renamed),
    protectedNodeIds: new Set(laterEdits.flatMap((edit) => edit.nodeIds)),
    protectedOutputPorts: new Set(laterEdits.flatMap((edit) => edit.outputPorts ?? [])),
  });
  if (result.appliedCount === 0 || result.doc === state.doc) {
    return recordBatch(state, {
      key,
      status: "not-applied",
      results: result.results,
      ...(payload.summary ? { summary: payload.summary } : {}),
      reason: result.results.every((entry) => entry.status === "skipped")
        ? "The draft already matched these changes."
        : "None of these changes could be applied.",
      undone: false,
    });
  }

  const revision = state.revision + 1;
  const label = payload.summary ?? summarizeResults(result.results);
  const next: FlowBuilderState = {
    ...state,
    doc: result.doc,
    revision,
    past: pushHistory(state.past, { before: state.doc, after: result.doc, label, actor: "familiar", batchKey: key }),
    future: [],
    edits: pushEdit(state.edits, { revision, actor: "familiar", label, nodeIds: result.changedNodeIds }),
  };
  return recordBatch(next, {
    key,
    status: "applied",
    results: result.results,
    ...(payload.summary ? { summary: payload.summary } : {}),
    revision,
    undone: false,
  });
}

/** A batch can be undone from its chat card only while it is the latest change. */
export function canUndoBatch(state: FlowBuilderState, key: string): boolean {
  const top = state.past[state.past.length - 1];
  return Boolean(top && top.batchKey === key && state.batches[key]?.status === "applied" && !state.batches[key].undone);
}

export function canUndo(state: FlowBuilderState): boolean {
  return state.past.length > 0;
}

export function canRedo(state: FlowBuilderState): boolean {
  return state.future.length > 0;
}

/** The next undo's label, for the button's accessible name. */
export function undoLabel(state: FlowBuilderState): string | null {
  return state.past[state.past.length - 1]?.label ?? null;
}

export type DraftStatus = "draft" | "saved" | "changed";

export function draftStatus(state: FlowBuilderState): DraftStatus {
  if (!state.saved) return "draft";
  return sameDoc(state.doc, state.saved) ? "saved" : "changed";
}

/** Person edits since the familiar last read the draft, oldest first. */
export function humanEditsSinceSeen(state: FlowBuilderState): BuilderEdit[] {
  return state.edits.filter((edit) => edit.actor === "human" && edit.revision > state.seenRevision);
}

function summarizeResults(results: FlowOpResult[]): string {
  const applied = results.filter((entry) => entry.status === "applied");
  if (applied.length === 1) return applied[0].label;
  return `${applied.length} changes`;
}

function recordBatch(state: FlowBuilderState, record: BuilderBatchRecord): FlowBuilderState {
  const batchOrder = [...state.batchOrder, record.key];
  const batches = { ...state.batches, [record.key]: record };
  while (batchOrder.length > BATCH_LIMIT) {
    const dropped = batchOrder.shift();
    if (dropped) delete batches[dropped];
  }
  return { ...state, batches, batchOrder };
}

function markBatch(batches: Record<string, BuilderBatchRecord>, key: string, undone: boolean): Record<string, BuilderBatchRecord> {
  const record = batches[key];
  return record ? { ...batches, [key]: { ...record, undone } } : batches;
}

function pushHistory(past: HistoryEntry[], entry: HistoryEntry): HistoryEntry[] {
  return [...past, entry].slice(-HISTORY_LIMIT);
}

function pushEdit(edits: BuilderEdit[], edit: BuilderEdit): BuilderEdit[] {
  return [...edits, edit].slice(-EDIT_LIMIT);
}

function changedIds(from: FlowDoc, to: FlowDoc): string[] {
  const before = new Map(from.nodes.map((node) => [node.id, JSON.stringify(node)]));
  const after = new Map(to.nodes.map((node) => [node.id, JSON.stringify(node)]));
  const ids = new Set<string>();
  for (const [id, value] of after) if (before.get(id) !== value) ids.add(id);
  for (const id of before.keys()) if (!after.has(id)) ids.add(id);
  return [...ids];
}

// ---------------------------------------------------------------------------
// Persistence: the durable part of a draft. Undo history stays in memory.
// ---------------------------------------------------------------------------

export const BUILDER_PERSIST_VERSION = 1;

export type PersistedBuilderDraft = {
  version: number;
  doc: FlowDoc;
  saved: FlowDoc | null;
  savedAt: string | null;
  revision: number;
  seenRevision: number;
  edits: BuilderEdit[];
  batches: Record<string, BuilderBatchRecord>;
  batchOrder: string[];
  familiarId: string | null;
  sessionId: string | null;
  updatedAt: string;
};

export function persistBuilderDraft(
  state: FlowBuilderState,
  meta: { familiarId: string | null; sessionId: string | null; now: string },
): PersistedBuilderDraft {
  return {
    version: BUILDER_PERSIST_VERSION,
    doc: state.doc,
    saved: state.saved,
    savedAt: state.savedAt,
    revision: state.revision,
    seenRevision: state.seenRevision,
    edits: state.edits.slice(-EDIT_LIMIT),
    batches: state.batches,
    batchOrder: state.batchOrder,
    familiarId: meta.familiarId,
    sessionId: meta.sessionId,
    updatedAt: meta.now,
  };
}

/**
 * Restore a persisted draft. Anything malformed yields null so the builder
 * starts a fresh draft instead of rendering a half-valid one.
 */
export function restoreBuilderDraft(value: unknown): { state: FlowBuilderState; familiarId: string | null; sessionId: string | null } | null {
  if (!value || typeof value !== "object") return null;
  const draft = value as Partial<PersistedBuilderDraft>;
  if (draft.version !== BUILDER_PERSIST_VERSION || !isFlowDoc(draft.doc)) return null;
  if (draft.saved !== null && draft.saved !== undefined && (!isFlowDoc(draft.saved) || draft.saved.id !== draft.doc.id)) return null;
  const revision = safeCount(draft.revision);
  const batches = draft.batches && typeof draft.batches === "object" ? draft.batches : {};
  const batchOrder = Array.isArray(draft.batchOrder) ? draft.batchOrder.filter((key): key is string => typeof key === "string" && key in batches) : [];
  // Undo history is not persisted, so no restored batch can still be undone.
  return {
    state: {
      doc: draft.doc,
      saved: draft.saved ?? null,
      savedAt: typeof draft.savedAt === "string" ? draft.savedAt : null,
      revision,
      seenRevision: Math.min(safeCount(draft.seenRevision), revision),
      past: [],
      future: [],
      edits: Array.isArray(draft.edits) ? draft.edits.filter(isEdit).slice(-EDIT_LIMIT) : [],
      batches,
      batchOrder,
    },
    familiarId: typeof draft.familiarId === "string" ? draft.familiarId : null,
    sessionId: typeof draft.sessionId === "string" ? draft.sessionId : null,
  };
}

function safeCount(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function isEdit(value: unknown): value is BuilderEdit {
  if (!value || typeof value !== "object") return false;
  const edit = value as Partial<BuilderEdit>;
  return typeof edit.revision === "number" && (edit.actor === "human" || edit.actor === "familiar") &&
    typeof edit.label === "string" && Array.isArray(edit.nodeIds) &&
    (edit.outputPorts === undefined || (Array.isArray(edit.outputPorts) && edit.outputPorts.every((port) => typeof port === "string")));
}

export function isFlowDoc(value: unknown): value is FlowDoc {
  if (!value || typeof value !== "object") return false;
  const doc = value as Partial<FlowDoc>;
  return typeof doc.id === "string" && typeof doc.name === "string" && Array.isArray(doc.nodes) && Array.isArray(doc.edges) &&
    doc.nodes.every((node) => node && typeof node.id === "string" && typeof node.type === "string" && typeof node.name === "string" && node.params !== null && typeof node.params === "object" && !Array.isArray(node.params) && node.position && Number.isFinite(node.position.x) && Number.isFinite(node.position.y)) &&
    doc.edges.every((edge) => edge && typeof edge.id === "string" && typeof edge.source === "string" && typeof edge.target === "string" && typeof edge.sourceHandle === "string" && typeof edge.targetHandle === "string");
}
