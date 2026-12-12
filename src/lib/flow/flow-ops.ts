// Flow ops — the small edit vocabulary a familiar uses to change a workflow
// draft in the builder (#6821).
//
// A familiar writes one fenced `coven:flow-ops` block per reply. Its JSON body
// names the draft it read and a list of operations. This module is the pure
// half of that protocol: it parses the wire format, validates every operation
// against the node catalog and the current draft, and applies the valid ones
// through the FlowDoc helpers. Each operation gets its own plain-language
// result, so a rejected step is shown with its reason rather than dropped.
//
// Ops only ever edit an unsaved draft. Saving, testing, running and
// activation stay human actions in the builder; nothing here can reach them.

import {
  catalogNode,
  createNode,
  type FlowNodeType,
  type FlowParamField,
} from "./flow-catalog.ts";
import {
  changedOutputPorts,
  connect,
  disconnect,
  findNode,
  removeNode,
  renameNode,
  tidyFlowLayout,
  uniqueNodeName,
  type FlowDoc,
  type FlowEdge,
  type FlowNode,
  type FlowParamValue,
} from "./flow-doc.ts";

export { FLOW_OPS_FENCE } from "./flow-ops-fence.ts";
export const MAX_FLOW_OPS = 40;
export const MAX_FLOW_OPS_JSON_BYTES = 64_000;
export const MAX_FLOW_PARAM_CHARS = 4_000;
export const MAX_FLOW_NAME_CHARS = 120;

export type FlowParams = Record<string, FlowParamValue>;

export type FlowOp =
  | { op: "set_name"; name: string }
  | {
      op: "add_node";
      /** Batch-local handle later ops in the same batch can use. */
      ref?: string;
      type: string;
      name?: string;
      params?: FlowParams;
      /** Existing step (or batch ref) the new step follows. */
      after?: string;
      /** Output port on `after`; defaults to its first output. */
      port?: string;
    }
  | { op: "update_params"; node: string; params: FlowParams }
  | { op: "rename_node"; node: string; name: string }
  | { op: "remove_node"; node: string }
  | { op: "connect"; from: string; to: string; port?: string; toPort?: string }
  | { op: "disconnect"; from: string; to: string; port?: string }
  | { op: "set_trigger"; type: string; params?: FlowParams };

export type FlowOpName = FlowOp["op"];

export type FlowOpsPayload = {
  /** Optional familiar-chosen batch id; the content hash is used without one. */
  id?: string;
  flowId: string;
  /** The draft revision the familiar read before writing these ops. */
  baseRevision?: number;
  summary?: string;
  ops: FlowOp[];
};

export type FlowOpsParseResult =
  | { ok: true; payload: FlowOpsPayload }
  | { ok: false; error: string };

export type FlowOpStatus = "applied" | "skipped" | "rejected";

export type FlowOpResult = {
  index: number;
  op: FlowOpName;
  status: FlowOpStatus;
  /** Plain-language description of what the op did or tried to do. */
  label: string;
  /** Why it was skipped or rejected. */
  reason?: string;
};

export type ApplyFlowOpsResult = {
  doc: FlowDoc;
  results: FlowOpResult[];
  /** Ids of nodes added, changed, or removed by applied ops. */
  changedNodeIds: string[];
  appliedCount: number;
};

export type ApplyFlowOpsOptions = {
  /**
   * Steps a person changed after the familiar read the draft. Ops that would
   * change or remove one of them are rejected instead of overwriting the
   * person's edit.
   */
  protectedNodeIds?: ReadonlySet<string>;
  protectName?: boolean;
  protectedOutputPorts?: ReadonlySet<string>;
};

const OP_NAMES: ReadonlySet<FlowOpName> = new Set([
  "set_name",
  "add_node",
  "update_params",
  "rename_node",
  "remove_node",
  "connect",
  "disconnect",
  "set_trigger",
]);

// ---------------------------------------------------------------------------
// Parsing the wire format
// ---------------------------------------------------------------------------

/**
 * Parse the JSON body of a `coven:flow-ops` fence. The wire format uses
 * snake_case keys (`flow_id`, `base_revision`, `to_port`); camelCase is
 * accepted too. Shape errors fail the whole block. Semantic problems (an
 * unknown step, a bad setting) are reported per op when the batch is applied.
 */
export function parseFlowOpsPayload(raw: string): FlowOpsParseResult {
  if (raw.length > MAX_FLOW_OPS_JSON_BYTES) {
    return { ok: false, error: "The change is too large to apply." };
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ok: false, error: "The change isn't valid JSON." };
  }
  if (!isRecord(value)) return { ok: false, error: "The change must be a JSON object." };

  const flowId = stringField(value, "flow_id", "flowId");
  if (!flowId) return { ok: false, error: "The change doesn't name a workflow draft (flow_id)." };

  const rawOps = value.ops;
  if (!Array.isArray(rawOps) || rawOps.length === 0) {
    return { ok: false, error: "The change has no operations." };
  }
  if (rawOps.length > MAX_FLOW_OPS) {
    return { ok: false, error: `The change has more than ${MAX_FLOW_OPS} operations.` };
  }

  const ops: FlowOp[] = [];
  for (const [index, entry] of rawOps.entries()) {
    const op = parseOp(entry);
    if (typeof op === "string") {
      return { ok: false, error: `Operation ${index + 1}: ${op}` };
    }
    ops.push(op);
  }

  const payload: FlowOpsPayload = { flowId, ops };
  const id = stringField(value, "id");
  if (id) payload.id = id.slice(0, 120);
  const baseRevision = value.base_revision ?? value.baseRevision;
  if (typeof baseRevision === "number" && Number.isSafeInteger(baseRevision) && baseRevision >= 0) {
    payload.baseRevision = baseRevision;
  }
  const summary = stringField(value, "summary");
  if (summary) payload.summary = summary.slice(0, 240);
  return { ok: true, payload };
}

function parseOp(entry: unknown): FlowOp | string {
  if (!isRecord(entry)) return "each operation must be an object.";
  const name = entry.op;
  if (typeof name !== "string" || !OP_NAMES.has(name as FlowOpName)) {
    return `unknown operation "${String(name)}".`;
  }
  const params = entry.params === undefined ? undefined : parseParams(entry.params);
  if (typeof params === "string") return params;

  switch (name as FlowOpName) {
    case "set_name": {
      const value = stringField(entry, "name");
      return value ? { op: "set_name", name: value } : "set_name needs a name.";
    }
    case "add_node": {
      const type = stringField(entry, "type");
      if (!type) return "add_node needs a step type.";
      const op: FlowOp = { op: "add_node", type };
      const ref = stringField(entry, "ref");
      const nodeName = stringField(entry, "name");
      const after = stringField(entry, "after");
      const port = stringField(entry, "port", "from_port", "fromPort");
      if (ref) op.ref = ref;
      if (nodeName) op.name = nodeName;
      if (params) op.params = params;
      if (after) op.after = after;
      if (port) op.port = port;
      return op;
    }
    case "update_params": {
      const node = stringField(entry, "node");
      if (!node) return "update_params needs a node.";
      if (!params || Object.keys(params).length === 0) return "update_params needs params.";
      return { op: "update_params", node, params };
    }
    case "rename_node": {
      const node = stringField(entry, "node");
      const nodeName = stringField(entry, "name");
      if (!node || !nodeName) return "rename_node needs a node and a name.";
      return { op: "rename_node", node, name: nodeName };
    }
    case "remove_node": {
      const node = stringField(entry, "node");
      return node ? { op: "remove_node", node } : "remove_node needs a node.";
    }
    case "connect":
    case "disconnect": {
      const from = stringField(entry, "from");
      const to = stringField(entry, "to");
      if (!from || !to) return `${name} needs from and to.`;
      const port = stringField(entry, "port", "from_port", "fromPort");
      if (name === "disconnect") {
        return port ? { op: "disconnect", from, to, port } : { op: "disconnect", from, to };
      }
      const op: FlowOp = { op: "connect", from, to };
      if (port) op.port = port;
      const toPort = stringField(entry, "to_port", "toPort");
      if (toPort) op.toPort = toPort;
      return op;
    }
    case "set_trigger": {
      const type = stringField(entry, "type");
      if (!type) return "set_trigger needs a trigger type.";
      return params ? { op: "set_trigger", type, params } : { op: "set_trigger", type };
    }
  }
}

function parseParams(value: unknown): FlowParams | string {
  if (!isRecord(value)) return "params must be an object.";
  const params: FlowParams = {};
  for (const [key, raw] of Object.entries(value)) {
    if (typeof raw === "string") {
      if (raw.length > MAX_FLOW_PARAM_CHARS) return `the value for "${key}" is too long.`;
      params[key] = raw;
    } else if (typeof raw === "number") {
      if (!Number.isFinite(raw)) return `the value for "${key}" isn't a finite number.`;
      params[key] = raw;
    } else if (typeof raw === "boolean") {
      params[key] = raw;
    } else {
      return `the value for "${key}" must be text, a number, or true/false.`;
    }
  }
  return params;
}

// ---------------------------------------------------------------------------
// Applying ops
// ---------------------------------------------------------------------------

const STRUCTURAL_OPS: ReadonlySet<FlowOpName> = new Set([
  "add_node",
  "remove_node",
  "connect",
  "disconnect",
  "set_trigger",
]);

/**
 * Apply a batch to a draft. Each op is validated against the draft as the
 * earlier ops left it; a rejected op leaves the draft unchanged and later ops
 * still run. Structural changes re-run the vertical tidy layout so the run
 * order (which follows canvas position) matches what the builder shows.
 */
export function applyFlowOps(
  doc: FlowDoc,
  payload: FlowOpsPayload,
  options: ApplyFlowOpsOptions = {},
): ApplyFlowOpsResult {
  let refs = new Map<string, string>();
  const changed = new Set<string>();
  const results: FlowOpResult[] = [];
  const protectedIds = options.protectedNodeIds ?? new Set<string>();
  let current = doc;
  let structural = false;

  payload.ops.forEach((op, index) => {
    // Structural ops can rewire ports indirectly (inserting a step or healing
    // a removed node). Only publish new batch refs once the rewiring is accepted.
    const guarded = options.protectedOutputPorts;
    const nextRefs = guarded?.size ? new Map(refs) : refs;
    let outcome = options.protectName && op.op === "set_name"
      ? protectedOutcome("Rename the workflow")
      : applyOne(current, op, nextRefs, protectedIds);
    if (outcome.status === "applied" && guarded?.size && changedOutputPorts(current, outcome.doc).some((port) => guarded.has(port))) {
      outcome = protectedOutcome(outcome.label);
    }
    results.push({ index, op: op.op, status: outcome.status, label: outcome.label, ...(outcome.reason ? { reason: outcome.reason } : {}) });
    if (outcome.status !== "applied") return;
    refs = nextRefs;
    current = outcome.doc;
    for (const id of outcome.changed) changed.add(id);
    if (STRUCTURAL_OPS.has(op.op)) structural = true;
  });

  if (structural) current = tidyFlowLayout(current, "vertical");
  return {
    doc: current,
    results,
    changedNodeIds: [...changed],
    appliedCount: results.filter((result) => result.status === "applied").length,
  };
}

type OpOutcome =
  | { status: "applied"; doc: FlowDoc; label: string; changed: string[]; reason?: undefined }
  | { status: "skipped" | "rejected"; label: string; reason: string };

function applyOne(
  doc: FlowDoc,
  op: FlowOp,
  refs: Map<string, string>,
  protectedIds: ReadonlySet<string>,
): OpOutcome {
  switch (op.op) {
    case "set_name":
      return applySetName(doc, op.name);
    case "add_node":
      return applyAddNode(doc, op, refs, protectedIds);
    case "update_params":
      return applyUpdateParams(doc, op, refs, protectedIds);
    case "rename_node":
      return applyRename(doc, op, refs, protectedIds);
    case "remove_node":
      return applyRemove(doc, op, refs, protectedIds);
    case "connect":
      return applyConnect(doc, op, refs, protectedIds);
    case "disconnect":
      return applyDisconnect(doc, op, refs, protectedIds);
    case "set_trigger":
      return applySetTrigger(doc, op, protectedIds);
  }
}

function applySetName(doc: FlowDoc, rawName: string): OpOutcome {
  const name = rawName.trim().slice(0, MAX_FLOW_NAME_CHARS);
  const label = `Named the workflow “${name}”`;
  if (!name) return { status: "rejected", label: "Name the workflow", reason: "The name is empty." };
  if (name === doc.name) return { status: "skipped", label, reason: "It already has that name." };
  return { status: "applied", doc: { ...doc, name }, label, changed: [] };
}

function applyAddNode(
  doc: FlowDoc,
  op: Extract<FlowOp, { op: "add_node" }>,
  refs: Map<string, string>,
  protectedIds: ReadonlySet<string>,
): OpOutcome {
  const def = catalogNode(op.type);
  const typeLabel = def?.label ?? op.type;
  const pendingLabel = `Add ${op.name?.trim() || typeLabel}`;
  if (!def || def.sticky) {
    return { status: "rejected", label: pendingLabel, reason: `“${op.type}” isn't a step type this builder offers.` };
  }
  if (def.isTrigger) {
    return { status: "rejected", label: pendingLabel, reason: "Use set_trigger to choose how the workflow starts." };
  }
  if (op.ref && refs.has(op.ref)) {
    return { status: "rejected", label: pendingLabel, reason: `The ref “${op.ref}” is already used in this change.` };
  }

  let after: FlowNode | undefined;
  let port: string | undefined;
  if (op.after) {
    after = resolveNode(doc, op.after, refs);
    if (!after) return { status: "rejected", label: pendingLabel, reason: `There's no step “${op.after}” to add it after.` };
    const afterDef = catalogNode(after.type);
    const outputs = afterDef?.outputs ?? [];
    if (outputs.length === 0) {
      return { status: "rejected", label: pendingLabel, reason: `${after.name} ends the workflow, so nothing can follow it.` };
    }
    port = op.port ?? outputs[0].id;
    if (!outputs.some((output) => output.id === port)) {
      return { status: "rejected", label: pendingLabel, reason: `${after.name} has no “${port}” branch. Branches: ${outputs.map((o) => o.id).join(", ")}.` };
    }
  }

  const params = op.params ? validateParams(def, op.params) : { ok: true as const, params: {} };
  if (!params.ok) return { status: "rejected", label: pendingLabel, reason: params.reason };

  const created = createNode(doc, def.type, { x: 0, y: 0 });
  if (!created) return { status: "rejected", label: pendingLabel, reason: `“${op.type}” couldn't be created.` };
  const name = op.name?.trim() ? uniqueNodeName(doc, op.name.trim().slice(0, MAX_FLOW_NAME_CHARS)) : created.name;
  const node: FlowNode = { ...created, name, params: { ...created.params, ...params.params } };

  let next: FlowDoc = { ...doc, nodes: [...doc.nodes, node] };
  const label = after ? `Added ${name} after ${after.name}${port && port !== "main" ? ` (${port})` : ""}` : `Added ${name}`;
  if (after && port) {
    const anchor = after;
    const anchorPort = port;
    const input = def.inputs[0]?.id;
    const output = def.outputs[0]?.id;
    // Insert rather than branch: whatever followed `after` on this port now
    // follows the new step, so "add an approval before sending" reads right.
    const displaced = next.edges.filter((edge) => edge.source === anchor.id && edge.sourceHandle === anchorPort);
    if (output && displaced.some((edge) => protectedIds.has(edge.source) || protectedIds.has(edge.target))) return protectedOutcome(label);
    if (output) {
      for (const edge of displaced) next = disconnect(next, edge.id);
    }
    if (input) next = connect(next, anchor.id, anchorPort, node.id, input);
    if (output) {
      for (const edge of displaced) next = connect(next, node.id, output, edge.target, edge.targetHandle);
    }
  }
  if (op.ref) refs.set(op.ref, node.id);
  return { status: "applied", doc: next, label, changed: [node.id] };
}

function applyUpdateParams(
  doc: FlowDoc,
  op: Extract<FlowOp, { op: "update_params" }>,
  refs: Map<string, string>,
  protectedIds: ReadonlySet<string>,
): OpOutcome {
  const node = resolveNode(doc, op.node, refs);
  const keys = Object.keys(op.params);
  if (!node) return { status: "rejected", label: `Update ${op.node}`, reason: `There's no step “${op.node}”.` };
  const def = catalogNode(node.type);
  const label = `Updated ${keys.map((key) => fieldLabel(def, key)).join(", ")} on ${node.name}`;
  if (protectedIds.has(node.id)) return protectedOutcome(label);
  if (!def) return { status: "rejected", label, reason: `${node.name} has an unknown step type.` };
  const params = validateParams(def, op.params);
  if (!params.ok) return { status: "rejected", label, reason: params.reason };
  const unchanged = Object.entries(params.params).every(([key, value]) => node.params[key] === value);
  if (unchanged) return { status: "skipped", label, reason: "Those settings already had these values." };
  const next = mapNodeById(doc, node.id, (target) => ({ ...target, params: { ...target.params, ...params.params } }));
  return { status: "applied", doc: next, label, changed: [node.id] };
}

function applyRename(
  doc: FlowDoc,
  op: Extract<FlowOp, { op: "rename_node" }>,
  refs: Map<string, string>,
  protectedIds: ReadonlySet<string>,
): OpOutcome {
  const node = resolveNode(doc, op.node, refs);
  const name = op.name.trim().slice(0, MAX_FLOW_NAME_CHARS);
  if (!node) return { status: "rejected", label: `Rename ${op.node}`, reason: `There's no step “${op.node}”.` };
  const label = `Renamed ${node.name} to ${name}`;
  if (protectedIds.has(node.id)) return protectedOutcome(label);
  if (!name) return { status: "rejected", label, reason: "The new name is empty." };
  if (node.name === name) return { status: "skipped", label, reason: "It already has that name." };
  return { status: "applied", doc: renameNode(doc, node.id, name), label, changed: [node.id] };
}

function applyRemove(
  doc: FlowDoc,
  op: Extract<FlowOp, { op: "remove_node" }>,
  refs: Map<string, string>,
  protectedIds: ReadonlySet<string>,
): OpOutcome {
  const node = resolveNode(doc, op.node, refs);
  if (!node) return { status: "rejected", label: `Remove ${op.node}`, reason: `There's no step “${op.node}”.` };
  const label = `Removed ${node.name}`;
  if (protectedIds.has(node.id)) return protectedOutcome(label);
  return { status: "applied", doc: removeNodeAndHeal(doc, node.id), label, changed: [node.id] };
}

function applyConnect(
  doc: FlowDoc,
  op: Extract<FlowOp, { op: "connect" }>,
  refs: Map<string, string>,
  protectedIds: ReadonlySet<string>,
): OpOutcome {
  const from = resolveNode(doc, op.from, refs);
  const to = resolveNode(doc, op.to, refs);
  const pending = `Connect ${from?.name ?? op.from} to ${to?.name ?? op.to}`;
  if (!from) return { status: "rejected", label: pending, reason: `There's no step “${op.from}”.` };
  if (!to) return { status: "rejected", label: pending, reason: `There's no step “${op.to}”.` };
  if (protectedIds.has(from.id) || protectedIds.has(to.id)) return protectedOutcome(pending);
  if (from.id === to.id) return { status: "rejected", label: pending, reason: "A step can't connect to itself." };
  const outputs = catalogNode(from.type)?.outputs ?? [];
  const inputs = catalogNode(to.type)?.inputs ?? [];
  if (outputs.length === 0) return { status: "rejected", label: pending, reason: `${from.name} ends the workflow, so nothing can follow it.` };
  if (inputs.length === 0) return { status: "rejected", label: pending, reason: `${to.name} starts the workflow, so nothing can lead into it.` };
  const port = op.port ?? outputs[0].id;
  const toPort = op.toPort ?? inputs[0].id;
  if (!outputs.some((output) => output.id === port)) {
    return { status: "rejected", label: pending, reason: `${from.name} has no “${port}” branch. Branches: ${outputs.map((o) => o.id).join(", ")}.` };
  }
  if (!inputs.some((input) => input.id === toPort)) {
    return { status: "rejected", label: pending, reason: `${to.name} has no “${toPort}” input.` };
  }
  const label = `Connected ${from.name}${port !== "main" ? ` (${port})` : ""} to ${to.name}`;
  const next = connect(doc, from.id, port, to.id, toPort);
  if (next === doc) return { status: "skipped", label, reason: "They were already connected." };
  return { status: "applied", doc: next, label, changed: [from.id, to.id] };
}

function applyDisconnect(
  doc: FlowDoc,
  op: Extract<FlowOp, { op: "disconnect" }>,
  refs: Map<string, string>,
  protectedIds: ReadonlySet<string>,
): OpOutcome {
  const from = resolveNode(doc, op.from, refs);
  const to = resolveNode(doc, op.to, refs);
  const label = `Disconnected ${from?.name ?? op.from} from ${to?.name ?? op.to}`;
  if (!from) return { status: "rejected", label, reason: `There's no step “${op.from}”.` };
  if (!to) return { status: "rejected", label, reason: `There's no step “${op.to}”.` };
  if (protectedIds.has(from.id) || protectedIds.has(to.id)) return protectedOutcome(label);
  const edges = doc.edges.filter(
    (edge) => edge.source === from.id && edge.target === to.id && (!op.port || edge.sourceHandle === op.port),
  );
  if (edges.length === 0) return { status: "skipped", label, reason: "They weren't connected." };
  let next = doc;
  for (const edge of edges) next = disconnect(next, edge.id);
  return { status: "applied", doc: next, label, changed: [from.id, to.id] };
}

function applySetTrigger(
  doc: FlowDoc,
  op: Extract<FlowOp, { op: "set_trigger" }>,
  protectedIds: ReadonlySet<string>,
): OpOutcome {
  const def = catalogNode(op.type);
  const label = `Set the trigger to ${def?.label ?? op.type}`;
  if (!def?.isTrigger) {
    return { status: "rejected", label, reason: `“${op.type}” isn't a trigger. Triggers: ${triggerTypes().join(", ")}.` };
  }
  const params = op.params ? validateParams(def, op.params) : { ok: true as const, params: {} };
  if (!params.ok) return { status: "rejected", label, reason: params.reason };

  const triggers = doc.nodes.filter((node) => catalogNode(node.type)?.isTrigger);
  const existing = triggers[0];
  if (existing && protectedIds.has(existing.id)) return protectedOutcome(label);

  if (existing && existing.type === def.type) {
    const unchanged = Object.entries(params.params).every(([key, value]) => existing.params[key] === value);
    if (unchanged) return { status: "skipped", label, reason: "The workflow already starts this way." };
    const next = mapNodeById(doc, existing.id, (node) => ({ ...node, params: { ...node.params, ...params.params } }));
    return { status: "applied", doc: next, label, changed: [existing.id] };
  }

  const created = createNode(doc, def.type, { x: 0, y: 0 });
  if (!created) return { status: "rejected", label, reason: `“${op.type}” couldn't be created.` };
  const trigger: FlowNode = { ...created, params: { ...created.params, ...params.params } };
  let next: FlowDoc = { ...doc, nodes: [...doc.nodes, trigger] };
  const changed = [trigger.id];

  if (existing) {
    // Replace: the new trigger takes over everything the old one started.
    for (const edge of doc.edges.filter((candidate) => candidate.source === existing.id)) {
      next = connect(next, trigger.id, def.outputs[0]?.id ?? "main", edge.target, edge.targetHandle);
    }
    for (const other of triggers) {
      next = removeNode(next, other.id);
      changed.push(other.id);
    }
  } else {
    // A first trigger leads into the first step that nothing else leads into.
    const root = firstRoot(doc);
    const input = root ? catalogNode(root.type)?.inputs[0]?.id : undefined;
    if (root && input) next = connect(next, trigger.id, def.outputs[0]?.id ?? "main", root.id, input);
  }
  return { status: "applied", doc: next, label, changed };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function protectedOutcome(label: string): OpOutcome {
  return {
    status: "rejected",
    label,
    reason: "You changed this step after your familiar read the draft, so your edit was kept.",
  };
}

/** Resolve a batch ref, a node id, or a unique step name (case-insensitive). */
export function resolveNode(doc: FlowDoc, handle: string, refs?: ReadonlyMap<string, string>): FlowNode | undefined {
  const fromRef = refs?.get(handle);
  if (fromRef) return findNode(doc, fromRef);
  const byId = findNode(doc, handle);
  if (byId) return byId;
  const wanted = handle.trim().toLowerCase();
  const byName = doc.nodes.filter((node) => node.name.toLowerCase() === wanted);
  return byName.length === 1 ? byName[0] : undefined;
}

type ParamsValidation = { ok: true; params: FlowParams } | { ok: false; reason: string };

/** Validate (and lightly coerce) setting values against a node type's fields. */
export function validateParams(def: FlowNodeType, params: FlowParams): ParamsValidation {
  const out: FlowParams = {};
  for (const [key, value] of Object.entries(params)) {
    const field = def.params.find((candidate) => candidate.key === key);
    if (!field) {
      const known = def.params.map((candidate) => candidate.key);
      return {
        ok: false,
        reason: known.length
          ? `${def.label} has no “${key}” setting. Settings: ${known.join(", ")}.`
          : `${def.label} has no settings.`,
      };
    }
    const coerced = coerceParam(field, value);
    if (!coerced.ok) return { ok: false, reason: `${field.label}: ${coerced.reason}` };
    out[key] = coerced.value;
  }
  return { ok: true, params: out };
}

function coerceParam(
  field: FlowParamField,
  value: FlowParamValue,
): { ok: true; value: FlowParamValue } | { ok: false; reason: string } {
  switch (field.control) {
    case "number": {
      const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
      return Number.isFinite(number) ? { ok: true, value: number } : { ok: false, reason: "needs a number." };
    }
    case "boolean": {
      if (typeof value === "boolean") return { ok: true, value };
      if (value === "true" || value === "false") return { ok: true, value: value === "true" };
      return { ok: false, reason: "needs true or false." };
    }
    case "select": {
      const text = String(value);
      const options = field.options ?? [];
      return options.some((option) => option.value === text)
        ? { ok: true, value: text }
        : { ok: false, reason: `choose one of ${options.map((option) => option.value).join(", ")}.` };
    }
    case "json": {
      const text = String(value);
      try {
        JSON.parse(text);
        return { ok: true, value: text };
      } catch {
        return { ok: false, reason: "needs valid JSON." };
      }
    }
    default:
      return { ok: true, value: typeof value === "string" ? value : String(value) };
  }
}

function fieldLabel(def: FlowNodeType | undefined, key: string): string {
  const field = def?.params.find((candidate) => candidate.key === key);
  return field ? field.label.replace(/\s*\(.*\)$/, "").toLowerCase() : key;
}

function triggerTypes(): string[] {
  return ["trigger.manual", "trigger.schedule", "trigger.webhook", "trigger.chat"];
}

function firstRoot(doc: FlowDoc): FlowNode | undefined {
  const targets = new Set(doc.edges.map((edge) => edge.target));
  return [...doc.nodes]
    .filter((node) => !node.sticky && !targets.has(node.id) && !catalogNode(node.type)?.isTrigger)
    .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x || a.id.localeCompare(b.id))[0];
}

/**
 * Remove a step and keep the flow joined: when it had exactly one step
 * leading into it, that step now leads to whatever the removed step led to.
 */
export function removeNodeAndHeal(doc: FlowDoc, id: string): FlowDoc {
  const incoming = doc.edges.filter((edge) => edge.target === id);
  const outgoing = doc.edges.filter((edge) => edge.source === id);
  let next = removeNode(doc, id);
  if (incoming.length !== 1) return next;
  const parent: FlowEdge = incoming[0];
  for (const edge of outgoing) {
    next = connect(next, parent.source, parent.sourceHandle, edge.target, edge.targetHandle);
  }
  return next;
}

function mapNodeById(doc: FlowDoc, id: string, fn: (node: FlowNode) => FlowNode): FlowDoc {
  return { ...doc, nodes: doc.nodes.map((node) => (node.id === id ? fn(node) : node)) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringField(record: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

/** A short, stable hash for deduplicating a batch without its own id. */
export function flowOpsContentHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** The idempotency key a builder records a batch under. */
export function flowOpsBatchKey(payload: FlowOpsPayload, raw: string): string {
  return `${payload.flowId}:${payload.id ?? flowOpsContentHash(raw.trim())}`;
}
