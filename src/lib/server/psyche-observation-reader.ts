import { PSYCHE_CAVE_OBSERVATION_PIN, type PsycheObservationRecord, type PsycheObservationReference, type PsycheObservationSchema } from "../psyche-observation.ts";
export { PSYCHE_CAVE_OBSERVATION_PIN };

export type PsycheSourceError = "offline" | "permission_denied" | "expired" | "unavailable" | "empty" | "stale" | "partial_failure";
export type PsycheReadSource = (signal: AbortSignal) => Promise<{ readonly bytes: Uint8Array } | { readonly error: PsycheSourceError }>;
export type PsycheDecodeFailure = "outside_profile" | "unsupported_major" | "invalid_shape" | "unknown_enum_value" | "encoding" | "input" | "decoder";
export type PsycheDecodeResult = { result: "observed"; record: unknown } | { result: "unavailable"; reason: PsycheDecodeFailure };
export type PsycheDecode = (bytes: Uint8Array, signal: AbortSignal) => Promise<PsycheDecodeResult>;
export type PsycheProjection = { readonly pin: typeof PSYCHE_CAVE_OBSERVATION_PIN; readonly reference: string; readonly observedAt: string; readonly record: PsycheObservationRecord; readonly reported: readonly string[]; readonly authority: "none"; readonly redispatch: false };
export type PsycheReadResult = { status: "observed"; observation: PsycheProjection } | { status: "unavailable"; reason: PsycheSourceError | PsycheDecodeFailure | "cancelled" | "timeout" | "too_large" | "wrong_pin" | "wrong_reference" };

const GRAPH_STATES = ["draft", "admitted", "rejected", "running", "waiting_approval", "waiting_evidence", "cancelling", "completed", "failed", "cancelled", "recovery_required"] as const;
const NODE_STATES = ["proposed", "admitted", "rejected", "blocked", "ready", "skipped", "reserved", "dispatching", "adopted", "adoption_unknown", "proven_not_adopted", "failed", "running", "waiting_approval", "candidate", "awaiting_verification", "verified", "escalation_required", "cancelling", "cancelled", "termination_unknown", "recovery_required"] as const;
const ADOPTION_STATES = ["not_submitted", "submitting", "adopted", "proven_not_adopted", "adoption_unknown", "fenced"] as const;
const CANCELLATION_STATES = ["not_requested", "termination_requested", "acknowledged_terminated", "acknowledged_already_terminal", "termination_unknown"] as const;
const DECISIONS = ["approved", "denied", "expired", "withdrawn"] as const;
const DECODE_FAILURES = ["outside_profile", "unsupported_major", "invalid_shape", "unknown_enum_value", "encoding", "input", "decoder"] as const;
const SOURCE_ERRORS = ["offline", "permission_denied", "expired", "unavailable", "empty", "stale", "partial_failure"] as const;
const specs: Record<PsycheObservationSchema, { required: readonly string[]; optional?: readonly string[] }> = {
  "psyche.graph.v1": { required: ["schema_version", "graph_id", "root_intent_id", "owner_principal_id", "policy_revision", "state", "version"] },
  "psyche.graph_node.v1": { required: ["schema_version", "node_id", "graph_id", "familiar_snapshot_id", "dependencies", "budget_id", "required_evidence", "state", "version"], optional: ["delegation_id"] },
  "psyche.execution_binding.v1": { required: ["schema_version", "attempt_id", "revision", "revision_created_at", "familiar_snapshot_id", "project_id", "request_id", "request_digest", "request_created_at", "request_valid_until", "coven_contract_version", "adoption_state", "cancellation_state", "termination_request", "termination_reason_code", "cancellation_acknowledgement", "cancellation_unresolved"], optional: ["previous_revision_digest", "coven_session_id", "event_cursor", "terminal_state"] },
  "psyche.recovery.v1": { required: ["schema_version", "recovery_id", "attempt_id", "lease_id", "ambiguity", "reconciliation_count"], optional: ["fence_token", "operator_disposition"] },
  "psyche.approval.v1": { required: ["schema_version", "approval_id", "node_id", "requester_principal_id", "expires_at"], optional: ["decision"] },
  "psyche.approval_response.v1": { required: ["schema_version", "approval_response_id", "approval_id", "node_id", "responder_principal_id", "decision", "approved_action_digest", "scope_digest", "authority_evidence_digest", "responded_at"] },
};

function exactObject(value: unknown, required: readonly string[], optional: readonly string[] = []): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value), allowed = new Set([...required, ...optional]);
  return required.every((key) => keys.includes(key)) && keys.every((key) => allowed.has(key));
}
function oneOf(value: unknown, choices: readonly string[]): value is string { return typeof value === "string" && choices.includes(value); }
function validRecord(value: unknown): value is PsycheObservationRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>, schema = record.schema_version as PsycheObservationSchema, spec = specs[schema];
  if (!spec || !exactObject(record, spec.required, spec.optional)) return false;
  switch (schema) {
    case "psyche.graph.v1": return oneOf(record.state, GRAPH_STATES) && typeof record.graph_id === "string" && Number.isSafeInteger(record.version);
    case "psyche.graph_node.v1": return oneOf(record.state, NODE_STATES) && typeof record.node_id === "string" && Array.isArray(record.dependencies) && Array.isArray(record.required_evidence) && Number.isSafeInteger(record.version);
    case "psyche.execution_binding.v1": return oneOf(record.adoption_state, ADOPTION_STATES) && oneOf(record.cancellation_state, CANCELLATION_STATES) && typeof record.attempt_id === "string" && Number.isSafeInteger(record.revision);
    case "psyche.recovery.v1": return typeof record.recovery_id === "string" && typeof record.ambiguity === "string" && Number.isSafeInteger(record.reconciliation_count);
    case "psyche.approval.v1": return typeof record.approval_id === "string" && (record.decision == null || typeof record.decision === "string");
    case "psyche.approval_response.v1": return typeof record.approval_response_id === "string" && oneOf(record.decision, DECISIONS);
  }
}
function project(record: PsycheObservationRecord): PsycheProjection {
  let reference: unknown, reported: unknown[];
  switch (record.schema_version) {
    case "psyche.graph.v1": reference = record.graph_id; reported = [record.state]; break;
    case "psyche.graph_node.v1": reference = record.node_id; reported = [record.state]; break;
    case "psyche.execution_binding.v1": reference = record.attempt_id; reported = [record.adoption_state, record.cancellation_state]; break;
    case "psyche.recovery.v1": reference = record.recovery_id; reported = [record.ambiguity]; break;
    case "psyche.approval.v1": reference = record.approval_id; reported = record.decision == null ? [] : [record.decision]; break;
    case "psyche.approval_response.v1": reference = record.approval_response_id; reported = [record.decision]; break;
  }
  if (typeof reference !== "string" || reference.length < 1 || reference.length > 255 || !reported.every((item) => typeof item === "string")) throw new Error("Invalid pinned projection");
  return { pin: PSYCHE_CAVE_OBSERVATION_PIN, reference, observedAt: new Date().toISOString(), record, reported: reported as string[], authority: "none", redispatch: false };
}
export async function observePsycheRecord(read: PsycheReadSource, decode: PsycheDecode, caller: AbortSignal, timeoutMs = 6000): Promise<PsycheReadResult> {
  const deadline = AbortSignal.timeout(timeoutMs), signal = AbortSignal.any([caller, deadline]);
  const interrupted = (): PsycheReadResult => ({ status: "unavailable", reason: caller.aborted ? "cancelled" : "timeout" });
  if (signal.aborted) return interrupted();
  let resolveAbort!: (value: PsycheReadResult) => void;
  const aborted = new Promise<PsycheReadResult>((resolve) => { resolveAbort = resolve; });
  const onAbort = () => resolveAbort(interrupted());
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    return await Promise.race([(async () => {
      const reply = await read(signal);
      if (signal.aborted) return interrupted();
      if ("error" in reply) return { status: "unavailable", reason: oneOf(reply.error, SOURCE_ERRORS) ? reply.error : "unavailable" } as const;
      if (reply.bytes.byteLength > 1_048_576) return { status: "unavailable", reason: "too_large" } as const;
      const decoded = await decode(Uint8Array.from(reply.bytes), signal);
      if (signal.aborted) return interrupted();
      if (decoded.result !== "observed") return { status: "unavailable", reason: oneOf(decoded.reason, DECODE_FAILURES) ? decoded.reason : "decoder" } as const;
      if (!validRecord(decoded.record)) return { status: "unavailable", reason: "decoder" } as const;
      return { status: "observed", observation: project(decoded.record) } as const;
    })(), aborted]);
  } catch { return signal.aborted ? interrupted() : { status: "unavailable", reason: "unavailable" }; }
  finally { signal.removeEventListener("abort", onAbort); }
}
export function psycheObservationReferenceOf(value: PsycheProjection): PsycheObservationReference {
  return { pin: PSYCHE_CAVE_OBSERVATION_PIN, schema: value.record.schema_version, reference: value.reference, observedAt: value.observedAt };
}
export async function rereadPsycheRecord(expected: PsycheObservationReference, read: PsycheReadSource, decode: PsycheDecode, caller: AbortSignal): Promise<PsycheReadResult> {
  if (Object.entries(PSYCHE_CAVE_OBSERVATION_PIN).some(([key, value]) => expected.pin?.[key as keyof typeof expected.pin] !== value)) return { status: "unavailable", reason: "wrong_pin" };
  const result = await observePsycheRecord(read, decode, caller);
  if (result.status === "observed" && (result.observation.record.schema_version !== expected.schema || result.observation.reference !== expected.reference)) return { status: "unavailable", reason: "wrong_reference" };
  return result;
}
