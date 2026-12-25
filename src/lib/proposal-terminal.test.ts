import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { describeProposalTerminal, normalizeProposalTerminal, PROPOSAL_TERMINAL_EVENTS } from "./proposal-terminal.ts";
import { DaemonThreadsAdapter } from "./threads-adapters.ts";

const proposalId = "cccccccc-0001-4001-8001-000000000001";
function row(event = "proposal_approved", reason = "applied") {
  const close = { reason, replay_hash_matched: reason === "applied" ? true : reason === "vetoed" ? null : false, rationale: "PRIVATE RATIONALE" };
  return { id: 1, proposal_id: proposalId, event_type: event, decided_at: "2099-01-01T02:00:01Z",
    detail: JSON.stringify(event === "proposal_approved" ? { approval_path_label: "familiar_review", rationale: null, window_close: close } : close) };
}
test("terminal receipts use the producer's event-specific close shape and redact private data", () => {
  for (const [event, reason, terminal] of [["proposal_approved", "applied", "applied"], ["proposal_vetoed", "vetoed", "vetoed"], ["proposal_rejected", "evidence_diverged", "rejected"]]) {
    const result = normalizeProposalTerminal(row(event, reason));
    assert.equal(result?.terminal, terminal);
    assert.equal(result?.reason, reason);
    assert.equal(JSON.stringify(result).includes("PRIVATE"), false);
  }
});
test("unknown, malformed and contradictory close evidence stays blocked", () => {
  for (const invalid of [{ ...row(), detail: "{" }, { ...row(), detail: "null" }, { ...row(), proposal_id: "bad" },
    { ...row(), decided_at: "not a date" }, row("proposal_approved", "vetoed"), row("proposal_vetoed", "applied"),
    row("proposal_rejected", "future_reason"), row("unknown", "applied"),
    { ...row(), detail: JSON.stringify({ window_close: { reason: "applied", replay_hash_matched: false } }) }]) {
    assert.equal(normalizeProposalTerminal(invalid), null);
  }
});

test("terminal timestamps reject impossible calendar dates and normalized overflow", () => {
  for (const decided_at of ["2099-02-30T02:00:01Z", "2100-02-29T02:00:01Z", "2099-01-01T24:00:00Z"]) {
    assert.equal(normalizeProposalTerminal({ ...row(), decided_at }), null);
  }
  assert.equal(normalizeProposalTerminal({ ...row(), decided_at: "2000-02-29T02:00:01+01:30" })?.terminal, "applied");
});

test("evidence divergence requires the producer's failed replay comparison", () => {
  for (const replay_hash_matched of [true, null]) {
    assert.equal(normalizeProposalTerminal({ ...row("proposal_rejected", "evidence_diverged"),
      detail: JSON.stringify({ reason: "evidence_diverged", replay_hash_matched, rationale: null }) }), null);
  }
});
test("persisted outcomes require a live daemon and exactly one terminal audit row", async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "cave-terminal-test-"));
  const db = new DatabaseSync(path.join(home, "coven.sqlite3"));
  try {
    db.exec("CREATE TABLE ward_audit (id INTEGER PRIMARY KEY, proposal_id TEXT, event_type TEXT, detail TEXT, approver TEXT, decided_at TEXT)");
    const value = row();
    const insert = db.prepare("INSERT INTO ward_audit(proposal_id,event_type,detail,decided_at) VALUES (?,?,?,?)");
    insert.run(value.proposal_id, value.event_type, value.detail, value.decided_at);
    let available = true;
    const adapter = new DaemonThreadsAdapter({ covenHomeDir: home, call: async <T>() => available
      ? { ok: true, status: 200, data: { proposals: [] } as T }
      : { ok: false, status: 503, data: null, error: "synthetic offline" } });
    const confirmed = await adapter.proposalOutcomes();
    assert.equal(confirmed.blocked, false);
    assert.equal(confirmed.data?.[0].terminal, "applied");
    available = false;
    assert.equal((await adapter.proposalOutcomes()).blocked, true);
    available = true;
    insert.run(value.proposal_id, value.event_type, value.detail, value.decided_at);
    assert.equal((await adapter.proposalOutcomes()).why, "unparseable");
  } finally { db.close(); rmSync(home, { recursive: true, force: true }); }
});

test("all accepted paths retain terminal receipts without fabricated window evidence", () => {
  for (const label of ["human_review", "human_required", "auto", "familiar_review"]) {
    const value = { ...row(), detail: JSON.stringify({ approval_path_label: label, rationale: "Private approval", window_close: null }) };
    assert.equal(normalizeProposalTerminal(value)?.terminal, "applied");
  }
  assert.equal(normalizeProposalTerminal({ ...row("proposal_rejected"), detail: null })?.terminal, "rejected");
  assert.equal(normalizeProposalTerminal({ ...row(), detail: JSON.stringify({ approval_path_label: "human_required", rationale: null, window_close: null }) }), null);
  assert.equal(normalizeProposalTerminal({ ...row(), detail: JSON.stringify({ approval_path_label: "future", rationale: null, window_close: null }) }), null);
});

test("terminal audit rows with null proposal IDs fail closed rather than disappearing", async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "cave-terminal-null-id-"));
  const db = new DatabaseSync(path.join(home, "coven.sqlite3"));
  try {
    db.exec("CREATE TABLE ward_audit (id INTEGER PRIMARY KEY, proposal_id TEXT, event_type TEXT, detail TEXT, approver TEXT, decided_at TEXT)");
    const value = row();
    const insert = db.prepare("INSERT INTO ward_audit(proposal_id,event_type,detail,decided_at) VALUES (?,?,?,?)");
    insert.run(value.proposal_id, value.event_type, value.detail, value.decided_at);
    insert.run(null, value.event_type, value.detail, value.decided_at);
    const adapter = new DaemonThreadsAdapter({ covenHomeDir: home,
      call: async <T>() => ({ ok: true, status: 200, data: { proposals: [] } as T }) });
    const result = await adapter.proposalOutcomes();
    assert.equal(result.blocked, true);
    assert.equal(result.why, "unparseable");
    assert.equal(result.meta.verified, false);
    assert.equal(result.data, null);
  } finally { db.close(); rmSync(home, { recursive: true, force: true }); }
});

test("an empty local queue cannot establish a live daemon connection", async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "cave-empty-offline-"));
  try {
    const adapter = new DaemonThreadsAdapter({ covenHomeDir: home,
      call: async () => ({ ok: false, status: 503, data: null, error: "synthetic offline" }) });
    assert.equal((await adapter.proposals()).blocked, true);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("empty and absent pending directories require matching live empty summaries", async () => {
  for (const directory of [false, true]) {
    const home = mkdtempSync(path.join(os.tmpdir(), "cave-empty-summary-"));
    try {
      if (directory) mkdirSync(path.join(home, "pending"));
      for (const [data, blocked] of [[{ proposals: [] }, false], [{ proposals: [{ proposalId }] }, true],
        [{ proposals: [{ degraded: { file: "unparseable.json" } }] }, true], [{ unexpected: [] }, true]] as const) {
        const adapter = new DaemonThreadsAdapter({ covenHomeDir: home,
          call: async <T>() => ({ ok: true, status: 200, data: data as T }) });
        const result = await adapter.proposals();
        assert.equal(result.blocked, blocked);
        assert.equal(result.meta.verified, !blocked);
        if (blocked) assert.equal(result.why, "unparseable");
      }
    } finally { rmSync(home, { recursive: true, force: true }); }
  }
});

const owner = "owner:local-ipc";
function unknownOutcome(attestation: Record<string, unknown> = {}, close: Record<string, unknown> = {}) {
  return { id: 2, proposal_id: proposalId, event_type: "proposal_outcome_unresolved", approver: owner, decided_at: "2099-01-01T02:00:01Z",
    detail: JSON.stringify({ reason: "recovery_unresolved", replay_hash_matched: null, rationale: "The disk failed during the write.",
      attestation: { proposal_id: proposalId, owner_principal: owner, method: "owner_command", evidence_sha256: "a".repeat(64),
        opening_evidence_replay_hash: "b".repeat(64), eligibility: "interrupted_apply", apply_intent_present: true,
        applying_sidecar_retained: false, staged_at: "2099-01-01T00:00:00Z", store_marker_audit_id: null, ...attestation }, ...close }) };
}

test("an owner-attested close is its own outcome: unknown, never rejected", () => {
  const receipt = normalizeProposalTerminal(unknownOutcome());
  assert.deepEqual(receipt, { auditId: 2, proposalId, terminal: "outcome_unknown", reason: "recovery_unresolved", decidedAt: "2099-01-01T02:00:01Z",
    ownerAttestation: { owner, rationale: "The disk failed during the write.", eligibility: "interrupted_apply" } });
});

test("an unknown outcome needs the owner attestation fields Cave shows, for this proposal", () => {
  for (const invalid of [
    unknownOutcome({}, { reason: "revalidation_failed" }), unknownOutcome({}, { replay_hash_matched: false }),
    unknownOutcome({}, { rationale: null }), unknownOutcome({}, { rationale: "  " }), unknownOutcome({}, { attestation: null }),
    unknownOutcome({ method: "daemon" }), unknownOutcome({ owner_principal: "owner:other" }),
    unknownOutcome({ proposal_id: "cccccccc-0001-4001-8001-000000000002" }), unknownOutcome({ eligibility: "future" }),
    { ...unknownOutcome(), approver: null }, { ...unknownOutcome({ owner_principal: "" }), approver: "" },
    { ...unknownOutcome(), event_type: "proposal_rejected" }, { ...unknownOutcome(), detail: null },
    row("proposal_outcome_unresolved", "evidence_diverged"),
  ]) assert.equal(normalizeProposalTerminal(invalid), null);
});

test("unknown-outcome copy keeps both halves and names who decided", () => {
  const texts = ["interrupted_apply", "pre_marker_history"].map(eligibility => {
    const receipt = normalizeProposalTerminal(unknownOutcome({ eligibility }));
    assert.ok(receipt);
    return describeProposalTerminal(receipt).join(" ");
  });
  for (const text of texts) {
    assert.match(text, /outcome unknown/i);
    assert.match(text, /may have been written/i);
    assert.match(text, /owner \(owner:local-ipc\) attested/);
    assert.match(text, /The disk failed during the write\./);
    assert.doesNotMatch(text, /reject|veto|applied|approved|recovery_unresolved/i);
  }
  for (const text of texts) assert.match(text, /Check the target file before relying on it\./);
  assert.match(texts[0], /A write may have started/);
  assert.match(texts[1], /predates the store’s durability marker/);
  assert.notEqual(texts[0], texts[1]);
});

test("copy for the three familiar outcomes is unchanged", () => {
  const text = (event: string, reason: string) => describeProposalTerminal(normalizeProposalTerminal(row(event, reason))!);
  assert.deepEqual(text("proposal_approved", "applied"), ["The daemon confirmed this proposal as applied."]);
  assert.deepEqual(text("proposal_vetoed", "vetoed"), ["The daemon confirmed this proposal as vetoed."]);
  assert.deepEqual(text("proposal_rejected", "evidence_diverged"), ["The daemon confirmed this proposal as rejected. Reason: evidence_diverged."]);
});

test("the outcomes read includes an unknown outcome and counts it toward the one-terminal rule", async () => {
  assert.deepEqual([...PROPOSAL_TERMINAL_EVENTS].sort(), ["proposal_approved", "proposal_outcome_unresolved", "proposal_rejected", "proposal_vetoed"]);
  const home = mkdtempSync(path.join(os.tmpdir(), "cave-outcome-unknown-"));
  const db = new DatabaseSync(path.join(home, "coven.sqlite3"));
  try {
    db.exec("CREATE TABLE ward_audit (id INTEGER PRIMARY KEY, proposal_id TEXT, event_type TEXT, detail TEXT, approver TEXT, decided_at TEXT)");
    const insert = db.prepare("INSERT INTO ward_audit(proposal_id,event_type,detail,approver,decided_at) VALUES (?,?,?,?,?)");
    const unknown = unknownOutcome();
    insert.run(unknown.proposal_id, unknown.event_type, unknown.detail, unknown.approver, unknown.decided_at);
    const adapter = new DaemonThreadsAdapter({ covenHomeDir: home,
      call: async <T>() => ({ ok: true, status: 200, data: { proposals: [] } as T }) });
    const shown = await adapter.proposalOutcomes();
    assert.equal(shown.blocked, false);
    assert.equal(shown.data?.length, 1);
    assert.equal(shown.data?.[0].terminal, "outcome_unknown");
    // A second terminal of another kind contradicts it. Today this row would
    // hide the unknown outcome and read as a clean rejection.
    const rejected = row("proposal_rejected", "evidence_diverged");
    insert.run(rejected.proposal_id, rejected.event_type, rejected.detail, null, rejected.decided_at);
    const contradicted = await adapter.proposalOutcomes();
    assert.equal(contradicted.why, "unparseable");
    assert.equal(contradicted.data, null);
  } finally { db.close(); rmSync(home, { recursive: true, force: true }); }
});

test("a rationale Coven accepts is shown, whatever whitespace or escaping it carries", async () => {
  // Coven and Threads call a rationale blank only when it is all space, tab,
  // LF, FF or CR. Other whitespace is a real (if odd) owner rationale.
  for (const rationale of ["\u000b", " ", "﻿", " "]) {
    const receipt = normalizeProposalTerminal(unknownOutcome({}, { rationale }));
    assert.equal(receipt?.terminal, "outcome_unknown", JSON.stringify(rationale));
  }
  for (const rationale of [" \t\n\f\r", ""]) assert.equal(normalizeProposalTerminal(unknownOutcome({}, { rationale })), null);
  // A 4096-byte rationale of control characters is valid for Coven and
  // escapes to six JSON characters each; the read must not cut its detail.
  const home = mkdtempSync(path.join(os.tmpdir(), "cave-outcome-escaped-"));
  const db = new DatabaseSync(path.join(home, "coven.sqlite3"));
  try {
    db.exec("CREATE TABLE ward_audit (id INTEGER PRIMARY KEY, proposal_id TEXT, event_type TEXT, detail TEXT, approver TEXT, decided_at TEXT)");
    const long = unknownOutcome({}, { rationale: "\u0001".repeat(4096) });
    assert.ok(long.detail.length > 16384);
    db.prepare("INSERT INTO ward_audit(proposal_id,event_type,detail,approver,decided_at) VALUES (?,?,?,?,?)")
      .run(long.proposal_id, long.event_type, long.detail, long.approver, long.decided_at);
    const adapter = new DaemonThreadsAdapter({ covenHomeDir: home,
      call: async <T>() => ({ ok: true, status: 200, data: { proposals: [] } as T }) });
    const shown = await adapter.proposalOutcomes();
    assert.equal(shown.blocked, false, shown.why ?? "");
    assert.equal(shown.data?.[0].terminal, "outcome_unknown");
  } finally { db.close(); rmSync(home, { recursive: true, force: true }); }
});
