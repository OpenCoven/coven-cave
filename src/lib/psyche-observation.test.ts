import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizePsycheObservationReference, PSYCHE_CAVE_OBSERVATION_PIN } from "./psyche-observation.ts";

const ID = "01J00000000000000000000001";
const saved = {
  pin: { ...PSYCHE_CAVE_OBSERVATION_PIN },
  schema: "psyche.graph.v1",
  reference: `grf_${ID}`,
  observedAt: "2026-12-14T00:00:00.000Z",
};

test("a saved reference comes back whole for every kind of record", () => {
  for (const [schema, prefix] of [
    ["psyche.graph.v1", "grf_"],
    ["psyche.graph_node.v1", "nod_"],
    ["psyche.execution_binding.v1", "att_"],
    ["psyche.recovery.v1", "rcv_"],
    ["psyche.approval.v1", "apr_"],
    ["psyche.approval_response.v1", "aps_"],
  ]) {
    const reference = { ...saved, schema, reference: `${prefix}${ID}` };
    assert.deepEqual(normalizePsycheObservationReference(reference), reference, schema);
  }
});

test("a reference from another producer version is dropped", () => {
  for (const pin of [
    undefined,
    { ...saved.pin, producer: "0".repeat(40) },
    { ...saved.pin, extra: true },
    { profile: saved.pin.profile },
  ]) {
    assert.equal(normalizePsycheObservationReference({ ...saved, pin }), undefined);
  }
});

test("a reference must be a whole id of its own record kind", () => {
  for (const reference of [
    `nod_${ID}`,
    "grf_",
    `grf_${ID}0`,
    `grf_${ID.toLowerCase()}`,
    `grf_8${ID.slice(1)}`,
    `grf_${ID.slice(0, -1)}U`,
    `grf_${ID}/../secret`,
    7,
  ]) {
    assert.equal(normalizePsycheObservationReference({ ...saved, reference }), undefined, String(reference));
  }
});

test("unknown kinds, loose dates and extra fields are dropped", () => {
  for (const damaged of [
    null,
    [saved],
    "psyche.graph.v1",
    { ...saved, schema: "psyche.graph.v2" },
    { ...saved, observedAt: "2026-12-14" },
    { ...saved, observedAt: "2026-02-30T00:00:00.000Z" },
    { ...saved, observedAt: "yesterday" },
    { ...saved, approved: true },
  ]) {
    assert.equal(normalizePsycheObservationReference(damaged), undefined, JSON.stringify(damaged));
  }
});
