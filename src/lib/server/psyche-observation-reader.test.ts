import assert from "node:assert/strict";
import test from "node:test";
import {
  PSYCHE_CAVE_OBSERVATION_PIN,
  observePsycheRecord,
  psycheObservationReferenceOf,
  rereadPsycheRecord,
  type PsycheDecode,
  type PsycheReadSource,
} from "./psyche-observation-reader.ts";

const signal = new AbortController().signal;
const graph = {
  schema_version: "psyche.graph.v1",
  graph_id: "grf_01J00000000000000000000001",
  root_intent_id: "int_01J00000000000000000000002",
  owner_principal_id: "principal:synthetic-1",
  policy_revision: "policy:synthetic-rev-1",
  state: "waiting_evidence",
  version: 4,
} as const;
const source = (value: unknown): PsycheReadSource => async () => ({ bytes: Buffer.from(JSON.stringify(value)) });
const decode: PsycheDecode = async (bytes) => ({ result: "observed", record: JSON.parse(Buffer.from(bytes).toString("utf8")) });

test("observes the exact pinned shape without deriving authority", async () => {
  const result = await observePsycheRecord(source(graph), decode, signal);
  assert.equal(result.status, "observed");
  assert.deepEqual(result.observation.pin, PSYCHE_CAVE_OBSERVATION_PIN);
  assert.equal(result.observation.reference, graph.graph_id);
  assert.deepEqual(result.observation.reported, [graph.state]);
  assert.equal(result.observation.authority, "none");
  assert.equal(result.observation.redispatch, false);
});

test("projects all six selected record kinds without widening their meaning", async () => {
  const records = [
    [graph, graph.graph_id, [graph.state]],
    [{ schema_version: "psyche.graph_node.v1", node_id: "nod_1", graph_id: "grf_1", familiar_snapshot_id: "ids_1", dependencies: [], budget_id: "bud_1", required_evidence: [], state: "ready", version: 1 }, "nod_1", ["ready"]],
    [{ schema_version: "psyche.execution_binding.v1", attempt_id: "att_1", revision: 1, revision_created_at: "2026-12-14T00:00:00Z", familiar_snapshot_id: "ids_1", project_id: "project:1", request_id: "req_1", request_digest: "sha256:x", request_created_at: "2026-12-14T00:00:00Z", request_valid_until: "2026-12-14T00:01:00Z", coven_contract_version: "coven.execution.v1", adoption_state: "adoption_unknown", cancellation_state: "not_requested", termination_request: null, termination_reason_code: null, cancellation_acknowledgement: null, cancellation_unresolved: null }, "att_1", ["adoption_unknown", "not_requested"]],
    [{ schema_version: "psyche.recovery.v1", recovery_id: "rcv_1", attempt_id: "att_1", lease_id: "lease:1", ambiguity: "adoption_unknown", reconciliation_count: 0 }, "rcv_1", ["adoption_unknown"]],
    [{ schema_version: "psyche.approval.v1", approval_id: "apr_1", node_id: "nod_1", requester_principal_id: "principal:1", expires_at: "2026-12-14T00:01:00Z" }, "apr_1", []],
    [{ schema_version: "psyche.approval_response.v1", approval_response_id: "aps_1", approval_id: "apr_1", node_id: "nod_1", responder_principal_id: "principal:2", decision: "approved", approved_action_digest: "sha256:a", scope_digest: "sha256:b", authority_evidence_digest: "sha256:c", responded_at: "2026-12-14T00:00:00Z" }, "aps_1", ["approved"]],
  ] as const;
  for (const [record, reference, reported] of records) {
    const result = await observePsycheRecord(source(record), decode, signal);
    assert.equal(result.status, "observed");
    assert.equal(result.observation.reference, reference);
    assert.deepEqual(result.observation.reported, reported);
    assert.equal(result.observation.authority, "none");
    assert.equal(result.observation.redispatch, false);
  }
});

test("refuses unknown schemas, enum values, and fields even when a decoder claims success", async () => {
  const cases = [
    { ...graph, schema_version: "psyche.graph.v2" },
    { ...graph, state: "widened_state" },
    { ...graph, zz_unknown_field: true },
  ];
  for (const value of cases) {
    const result = await observePsycheRecord(source(value), decode, signal);
    assert.deepEqual(result, { status: "unavailable", reason: "decoder" });
  }
});

test("does not reflect an untyped decoder diagnostic", async () => {
  const badDecoder = async () => ({ result: "unavailable", reason: "private decoder diagnostic" }) as never;
  assert.deepEqual(await observePsycheRecord(source(graph), badDecoder, signal), { status: "unavailable", reason: "decoder" });
  const badSource = async () => ({ error: "private transport diagnostic" }) as never;
  assert.deepEqual(await observePsycheRecord(badSource, decode, signal), { status: "unavailable", reason: "unavailable" });
});

test("keeps ambiguous states observable but never retries them", async () => {
  let reads = 0;
  const node = {
    schema_version: "psyche.graph_node.v1",
    node_id: "nod_01J00000000000000000000001",
    graph_id: graph.graph_id,
    familiar_snapshot_id: "ids_01J00000000000000000000003",
    dependencies: [],
    budget_id: "bud_01J00000000000000000000007",
    required_evidence: [],
    state: "termination_unknown",
    version: 2,
  };
  const result = await observePsycheRecord(async () => { reads += 1; return source(node)(signal); }, decode, signal);
  assert.equal(result.status, "observed");
  assert.deepEqual(result.observation.reported, ["termination_unknown"]);
  assert.equal(result.observation.redispatch, false);
  assert.equal(reads, 1);
});

test("preserves typed degraded reads, bounds input, and hides diagnostics", async () => {
  for (const reason of ["offline", "permission_denied", "expired", "unavailable", "empty", "stale", "partial_failure"] as const) {
    assert.deepEqual(await observePsycheRecord(async () => ({ error: reason }), decode, signal), { status: "unavailable", reason });
  }
  assert.deepEqual(
    await observePsycheRecord(async () => ({ bytes: new Uint8Array(1_048_577) }), decode, signal),
    { status: "unavailable", reason: "too_large" },
  );
  assert.deepEqual(
    await observePsycheRecord(async () => { throw new Error("private transport diagnostic"); }, decode, signal),
    { status: "unavailable", reason: "unavailable" },
  );
});

test("honors cancellation and a non-cooperative source timeout", async () => {
  let reads = 0;
  assert.deepEqual(
    await observePsycheRecord(async () => { reads += 1; return { error: "offline" }; }, decode, AbortSignal.abort()),
    { status: "unavailable", reason: "cancelled" },
  );
  assert.equal(reads, 0);
  assert.deepEqual(
    await observePsycheRecord(async () => new Promise(() => undefined), decode, signal, 1),
    { status: "unavailable", reason: "timeout" },
  );
});

test("round-trips opaque references and rejects shifted pins and records before reuse", async () => {
  const first = await observePsycheRecord(source(graph), decode, signal);
  assert.equal(first.status, "observed");
  const saved = JSON.parse(JSON.stringify(psycheObservationReferenceOf(first.observation)));
  assert.equal((await rereadPsycheRecord(saved, source(graph), decode, signal)).status, "observed");
  let reads = 0;
  assert.deepEqual(
    await rereadPsycheRecord({ ...saved, pin: { ...saved.pin, producer: "changed" } }, async () => { reads += 1; return { error: "offline" }; }, decode, signal),
    { status: "unavailable", reason: "wrong_pin" },
  );
  assert.equal(reads, 0);
  assert.deepEqual(
    await rereadPsycheRecord(saved, source({ ...graph, graph_id: "grf_01J00000000000000000000003" }), decode, signal),
    { status: "unavailable", reason: "wrong_reference" },
  );
});
