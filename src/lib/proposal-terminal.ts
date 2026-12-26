import { isRecord, isSafeThreadsId } from "./threads-read.ts";
import { isStrictRfc3339 } from "./proposal-authority.ts";

/** Stored names of the owner's close for an outcome nobody can determine
 * (Threads 0.3.0). Read them here only, so a rename stays one edit. */
const OUTCOME_UNKNOWN = { event: "proposal_outcome_unresolved", reason: "recovery_unresolved", method: "owner_command" } as const;

/** Every audit event that ends a proposal. Exactly one may exist per proposal. */
export const PROPOSAL_TERMINAL_EVENTS = ["proposal_approved", "proposal_rejected", "proposal_vetoed", OUTCOME_UNKNOWN.event] as const;

/** Redacted daemon-owned audit receipt. Never carries an approval action. */
export type ProposalTerminalReceipt = {
  auditId: number;
  proposalId: string;
  terminal: "applied" | "vetoed" | "rejected" | "outcome_unknown";
  reason: "applied" | "vetoed" | "evidence_diverged" | "revalidation_failed" | "superseded" | "rejected" | typeof OUTCOME_UNKNOWN.reason;
  decidedAt: string;
  /** Only on `outcome_unknown`: the owner's own statement, kept for display. */
  ownerAttestation?: { owner: string; rationale: string; eligibility: "interrupted_apply" | "pre_marker_history" };
};

/** The receipt in words, one sentence group per entry. */
export function describeProposalTerminal(receipt: ProposalTerminalReceipt): string[] {
  if (receipt.terminal !== "outcome_unknown") {
    return [`The daemon confirmed this proposal as ${receipt.terminal}.${receipt.reason === receipt.terminal ? "" : ` Reason: ${receipt.reason}.`}`];
  }
  const lines = ["Outcome unknown. The target may have been written."];
  const attested = receipt.ownerAttestation;
  if (attested) lines.push(
    `The owner (${attested.owner}) attested that the outcome can’t be determined. ${attested.eligibility === "interrupted_apply"
      ? "A write may have started." : "This proposal’s history predates the store’s durability marker."}`,
    `Owner’s reason: ${attested.rationale}`,
  );
  lines.push("Check the target file before relying on it.");
  return lines;
}

// Threads and Coven call text blank only when it is all space, tab, LF, FF
// or CR (coven-threads audit.rs `is_blank`). JavaScript's trim() strips more,
// which would refuse a row the daemon accepted and block the whole panel.
function isProducerBlank(text: string): boolean {
  return /^[ \t\n\f\r]*$/.test(text);
}

function outcomeUnknownAttestation(row: Record<string, unknown>, close: Record<string, unknown>): ProposalTerminalReceipt["ownerAttestation"] | null {
  const { attestation, rationale } = close;
  if (close.reason !== OUTCOME_UNKNOWN.reason || close.replay_hash_matched !== null || !isRecord(attestation)
    || typeof rationale !== "string" || isProducerBlank(rationale)
    || attestation.method !== OUTCOME_UNKNOWN.method || attestation.proposal_id !== row.proposal_id
    || typeof row.approver !== "string" || isProducerBlank(row.approver) || attestation.owner_principal !== row.approver
    || (attestation.eligibility !== "interrupted_apply" && attestation.eligibility !== "pre_marker_history")) return null;
  return { owner: row.approver, rationale, eligibility: attestation.eligibility };
}

export function normalizeProposalTerminal(row: unknown): ProposalTerminalReceipt | null {
  if (!isRecord(row) || !Number.isSafeInteger(row.id) || Number(row.id) < 1
    || typeof row.proposal_id !== "string" || !isSafeThreadsId(row.proposal_id)
    || !isStrictRfc3339(row.decided_at) || !(row.detail === null || typeof row.detail === "string")) return null;
  let detail: unknown;
  try { detail = row.detail === null ? null : JSON.parse(row.detail as string); } catch { return null; }
  const receipt = (terminal: ProposalTerminalReceipt["terminal"], reason: ProposalTerminalReceipt["reason"]): ProposalTerminalReceipt =>
    ({ auditId: Number(row.id), proposalId: row.proposal_id as string, terminal, reason, decidedAt: row.decided_at as string });
  // Decisions without an opened window have no close detail. Their
  // terminal event is the producer confirmation; no window is invented.
  if (detail === null && row.detail === null) {
    if (row.event_type === "proposal_rejected") return receipt("rejected", "rejected");
    if (row.event_type === "proposal_vetoed") return receipt("vetoed", "vetoed");
    return null;
  }
  if (!isRecord(detail)) return null;
  if (row.event_type === OUTCOME_UNKNOWN.event) {
    const ownerAttestation = outcomeUnknownAttestation(row, detail);
    return ownerAttestation ? { ...receipt("outcome_unknown", OUTCOME_UNKNOWN.reason), ownerAttestation } : null;
  }
  if (row.event_type === "proposal_approved") {
    if (!["auto", "familiar_review", "human_review", "human_required"].includes(String(detail.approval_path_label))
      || !(detail.rationale === null || typeof detail.rationale === "string")
      || (detail.approval_path_label === "human_required" && !(typeof detail.rationale === "string" && detail.rationale.trim()))) return null;
    if (detail.window_close === null) return receipt("applied", "applied");
  }
  // The producer nests the close detail for approvals and emits it directly
  // for veto/rejection. Do not derive a result from absence in pending/.
  const close = row.event_type === "proposal_approved" ? detail.window_close : detail;
  if (!isRecord(close) || !(close.replay_hash_matched === null || typeof close.replay_hash_matched === "boolean")) return null;
  let terminal: ProposalTerminalReceipt["terminal"];
  let reason: ProposalTerminalReceipt["reason"];
  if (row.event_type === "proposal_approved" && close.reason === "applied" && close.replay_hash_matched === true) {
    terminal = "applied"; reason = "applied";
  } else if (row.event_type === "proposal_vetoed" && close.reason === "vetoed" && close.replay_hash_matched === null) {
    terminal = "vetoed"; reason = "vetoed";
  } else if (row.event_type === "proposal_rejected"
    && (close.reason !== "evidence_diverged" || close.replay_hash_matched === false)
    && (close.reason === "evidence_diverged" || close.reason === "revalidation_failed" || close.reason === "superseded")) {
    terminal = "rejected"; reason = close.reason;
  } else return null;
  return receipt(terminal, reason);
}
