import assert from "node:assert/strict";
import test from "node:test";

import {
  childPath,
  compareUtcTimestamps,
  isUtcTimestamp,
  parsePositiveSafeInteger,
  parseResearchContextBindingV1,
  parseSchema,
  retentionDoesNotExceed,
  utcTimestampToProtocolNanoseconds,
} from "./common.ts";

const NS = BigInt(1_000_000_000);
const between = (from: string, to: string) => utcTimestampToProtocolNanoseconds(to) - utcTimestampToProtocolNanoseconds(from);

test("dates that are not on the calendar are refused", () => {
  assert.equal(isUtcTimestamp("2024-02-29T00:00:00Z"), true);
  assert.equal(isUtcTimestamp("2000-02-29T00:00:00Z"), true);
  for (const day of ["2023-02-29", "1900-02-29", "2026-04-31"]) assert.equal(isUtcTimestamp(`${day}T00:00:00Z`), false, day);
});

test("times are ordered to the last fraction, however it is written", () => {
  assert.equal(compareUtcTimestamps("2026-01-01T00:00:00Z", "2026-01-01T00:00:00.000Z"), 0);
  assert.equal(compareUtcTimestamps("2026-01-01T00:00:00.5Z", "2026-01-01T00:00:00.45Z"), 1);
  assert.equal(compareUtcTimestamps("2026-01-01T00:00:00.000000001Z", "2026-01-01T00:00:00.000000002Z"), -1);
  assert.throws(() => compareUtcTimestamps("yesterday", "2026-01-01T00:00:00Z"), TypeError);
});

test("the time between two dates counts leap days and leap seconds", () => {
  assert.equal(between("2026-01-01T00:00:00Z", "2026-01-01T00:00:01.5Z"), (NS * BigInt(3)) / BigInt(2));
  assert.equal(between("2024-02-28T00:00:00Z", "2024-03-01T00:00:00Z"), NS * BigInt(2 * 86_400));
  assert.equal(between("2023-12-31T00:00:00Z", "2024-01-01T00:00:00Z"), NS * BigInt(86_400));
  assert.equal(between("2016-12-31T23:59:59Z", "2016-12-31T23:59:60Z"), NS);
  assert.equal(between("2016-12-31T23:59:60Z", "2017-01-01T00:00:00Z"), NS);
});

test("material may be kept for as long as was agreed, never longer", () => {
  assert.equal(retentionDoesNotExceed("7-days", "7-days"), true);
  assert.equal(retentionDoesNotExceed("run-only", "project"), true);
  assert.equal(retentionDoesNotExceed("project", "7-days"), false);
});

test("a newer format is told apart from nonsense", () => {
  const code = (value: unknown) => {
    const parsed = parseSchema(value, "pack/v1", /^pack\/v(\d+)$/, "$.schema", "schema");
    return parsed.ok ? "ok" : parsed.error.code;
  };
  assert.deepEqual(["pack/v1", "pack/v2", "other", 1].map(code), ["ok", "unknown_major", "invalid_value", "invalid_type"]);
});

test("counts are whole numbers from one up", () => {
  assert.deepEqual(parsePositiveSafeInteger(1, "$.n", "n"), { ok: true, value: 1 });
  for (const value of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN, "1"]) {
    assert.equal(parsePositiveSafeInteger(value, "$.n", "n").ok, false, String(value));
  }
});

test("a context binding keeps fields it does not know and says which field is wrong", () => {
  const binding = { contextPackId: "ctx_1", contextPackDigest: "a".repeat(64), note: { from: "desk" } };
  assert.deepEqual(parseResearchContextBindingV1(binding, "$"), { ok: true, value: binding });

  const wrongField = (value: unknown) => {
    const parsed = parseResearchContextBindingV1(value, "$.binding");
    return parsed.ok ? null : `${parsed.error.code} ${parsed.error.path}`;
  };
  assert.equal(wrongField({ contextPackId: "ctx_1" }), "missing_field $.binding.contextPackDigest");
  assert.equal(wrongField({ ...binding, contextPackId: "ctx_../up" }), "invalid_value $.binding.contextPackId");
  assert.equal(wrongField({ ...binding, contextPackDigest: "A".repeat(64) }), "invalid_value $.binding.contextPackDigest");
  assert.equal(wrongField({ ...binding, topicProposalId: "ctx_1" }), "invalid_value $.binding.topicProposalId");
  assert.equal(wrongField([binding]), "invalid_type $.binding");
  assert.equal(childPath("$", "odd key"), '$["odd key"]');
});
