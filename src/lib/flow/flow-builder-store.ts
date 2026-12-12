// Client store for one workflow builder draft (#6821).
//
// Wraps the pure builder reducer with subscription (for useSyncExternalStore)
// and best-effort local persistence, so a draft and its record of applied
// familiar changes survive a reload. Undo history stays in memory.
//
// Persistence is the person's unsaved draft only. Saving a workflow goes
// through POST /api/flows from the builder's Save button and nowhere else.

import { emptyFlow, sameDoc, type FlowDoc } from "./flow-doc.ts";
import type { FlowOpsPayload } from "./flow-ops.ts";
import {
  draftStatus,
  flowBuilderReducer,
  humanEditsSinceSeen,
  initialBuilderState,
  persistBuilderDraft,
  restoreBuilderDraft,
  type FlowBuilderAction,
  type FlowBuilderState,
} from "./flow-builder-state.ts";
import { workflowBuilderContext, type WorkflowBuilderContext } from "./flow-builder-context.ts";

export const BUILDER_DRAFT_KEY_PREFIX = "cave:workflow-builder:draft:";
export const BUILDER_LAST_DRAFT_KEY = "cave:workflow-builder:last";
const PERSIST_DELAY_MS = 250;

export type BuilderStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type FlowBuilderMeta = { familiarId: string | null; sessionId: string | null };

export class FlowBuilderStore {
  private state: FlowBuilderState;
  private meta: FlowBuilderMeta;
  private readonly listeners = new Set<() => void>();
  private readonly storage: BuilderStorage | null;
  private baseline: string | null;
  private conflict = false;
  private pending = true;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(state: FlowBuilderState, meta: FlowBuilderMeta, storage: BuilderStorage | null) {
    this.state = state;
    this.meta = meta;
    this.storage = storage;
    this.baseline = readStorage(storage, BUILDER_DRAFT_KEY_PREFIX + state.doc.id);
  }

  get flowId(): string {
    return this.state.doc.id;
  }

  getState = (): FlowBuilderState => this.state;

  getMeta = (): FlowBuilderMeta => this.meta;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  dispatch = (action: FlowBuilderAction): void => {
    const next = flowBuilderReducer(this.state, action);
    if (next === this.state) return;
    this.state = next;
    if (action.type === "mark-saved") {
      this.pending = true;
      // A delayed response may belong to a studio that has already closed.
      this.persistNow(false);
    } else this.schedulePersist();
    for (const listener of this.listeners) listener();
  };

  /** Apply a familiar batch once. Safe to call on every render of its card. */
  applyBatch = (key: string, payload: FlowOpsPayload): void => {
    if (this.state.batches[key]) return;
    this.dispatch({ type: "apply-batch", key, payload });
  };

  undoBatch = (key: string): void => {
    this.dispatch({ type: "undo-batch", key });
  };

  /**
   * The context the next chat send carries. Reading it marks the current
   * revision as seen, so the person's later edits are protected from a reply
   * written against this snapshot.
   */
  contextForSend = (): WorkflowBuilderContext => {
    const state = this.state;
    const context = workflowBuilderContext(state.doc, {
      revision: state.revision,
      status: draftStatus(state),
      humanEdits: humanEditsSinceSeen(state).map((edit) => edit.label),
    });
    this.dispatch({ type: "mark-seen" });
    return context;
  };

  setMeta = (meta: Partial<FlowBuilderMeta>): void => {
    const next = { ...this.meta, ...meta };
    if (next.familiarId === this.meta.familiarId && next.sessionId === this.meta.sessionId) return;
    this.meta = next;
    this.schedulePersist();
  };

  hasConflict = () => this.conflict;

  markConflict = () => {
    if (this.conflict) return;
    this.conflict = true;
    for (const listener of this.listeners) listener();
  };

  checkCurrent = () => {
    if (this.storage && readStorage(this.storage, BUILDER_DRAFT_KEY_PREFIX + this.flowId) !== this.baseline) {
      this.markConflict();
    }
    return !this.conflict;
  };

  /** Write any pending change now (on unmount or before discarding). */
  flush = (): void => {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = null;
    this.persistNow();
  };

  private schedulePersist(): void {
    this.pending = true;
    if (!this.storage) return;
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persistNow();
    }, PERSIST_DELAY_MS);
  }

  private persistNow(select = true): void {
    if (!this.storage || !this.pending || !this.checkCurrent()) return;
    try {
      const record = persistBuilderDraft(this.state, { ...this.meta, now: new Date().toISOString() });
      const previous = readBuilderDraft(this.storage, this.flowId) && this.baseline ? JSON.parse(this.baseline) : null;
      if (!previous || JSON.stringify({ ...previous, updatedAt: record.updatedAt }) !== JSON.stringify(record)) {
        const raw = JSON.stringify(record);
        this.storage.setItem(BUILDER_DRAFT_KEY_PREFIX + this.flowId, raw);
        this.baseline = raw;
      }
      this.pending = false;
      if (select) this.storage.setItem(BUILDER_LAST_DRAFT_KEY, this.flowId);
    } catch {
      // Storage full or unavailable: the draft still lives in this tab.
    }
  }
}

export function newDraftId(now = Date.now(), random = Math.random): string {
  return `wf-${now.toString(36)}-${Math.floor(random() * 36 ** 4).toString(36).padStart(4, "0")}`;
}

export function newBuilderStore(storage: BuilderStorage | null, meta: FlowBuilderMeta, now = new Date()): FlowBuilderStore {
  const doc: FlowDoc = emptyFlow(newDraftId(now.getTime()), "Untitled workflow", now.toISOString());
  return new FlowBuilderStore(initialBuilderState(doc), meta, storage);
}

/**
 * Reopen the last draft (or `draftId`), or start a fresh one. A missing or
 * malformed record starts fresh rather than half-restoring.
 */
export function openBuilderStore(
  storage: BuilderStorage | null,
  options: { draftId?: string | null; familiarId?: string | null; savedFlow?: FlowDoc } = {},
): FlowBuilderStore {
  const saved = options.savedFlow;
  const draftId = saved?.id ?? options.draftId ?? readStorage(storage, BUILDER_LAST_DRAFT_KEY);
  const local = draftId ? readBuilderDraft(storage, draftId) : null;
  const meta = { familiarId: local?.familiarId ?? options.familiarId ?? null, sessionId: local?.sessionId ?? null };
  if (local) {
    const state = local.state;
    // Keep pending human edits and the record of batches already applied in chat.
    if (saved && draftStatus(state) === "saved" && !sameDoc(state.doc, saved)) {
      return new FlowBuilderStore({ ...state, doc: saved, saved, savedAt: saved.updatedAt, revision: state.revision + 1 }, meta, storage);
    }
    return new FlowBuilderStore(state, meta, storage);
  }
  if (saved) return new FlowBuilderStore(initialBuilderState(saved, saved), meta, storage);
  return newBuilderStore(storage, { familiarId: options.familiarId ?? null, sessionId: null });
}

export function readBuilderDraft(storage: BuilderStorage | null, draftId: string) {
  const raw = readStorage(storage, `${BUILDER_DRAFT_KEY_PREFIX}${draftId}`);
  if (!raw) return null;
  try {
    const local = restoreBuilderDraft(JSON.parse(raw));
    return local?.state.doc.id === draftId ? local : null;
  } catch {
    return null;
  }
}

/** Forget a draft locally. A saved workflow in ~/.coven/flows is untouched. */
export function discardBuilderDraft(storage: BuilderStorage | null, draftId: string): void {
  if (!storage) return;
  try {
    storage.removeItem(`${BUILDER_DRAFT_KEY_PREFIX}${draftId}`);
    if (storage.getItem(BUILDER_LAST_DRAFT_KEY) === draftId) storage.removeItem(BUILDER_LAST_DRAFT_KEY);
  } catch {
    // ignore
  }
}

function readStorage(storage: BuilderStorage | null, key: string): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

/** localStorage when it is usable, else null (private mode, SSR). */
export function browserBuilderStorage(): BuilderStorage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}
