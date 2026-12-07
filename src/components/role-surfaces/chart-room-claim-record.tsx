import { DisclosurePanel } from "@/components/ui/disclosure";
import type { TaskClaim } from "@/lib/cave-board-types";

const stateLabel = {
  claimed: "Claimed · reported by a source",
  acknowledged: "Acknowledged · receipt confirmed",
  verified: "Verified · primary record inspected",
} satisfies Record<TaskClaim["state"], string>;

export function ChartRoomClaimRecord({ claim }: { claim: TaskClaim }) {
  return <DisclosurePanel summary={<><strong>{claim.subject}</strong> · {claim.operatorVerifiedWithoutSource ? "Claimed · verified by operator, no source attached" : stateLabel[claim.state]}</>}>
    <dl>
      <dt>Source record</dt><dd>{claim.source || "No source attached"}</dd>
      <dt>Observed by</dt><dd>{claim.observer}</dd>
      <dt>Recorded</dt><dd><time dateTime={claim.observedAt}>{new Date(claim.observedAt).toLocaleString()}</time></dd>
    </dl>
  </DisclosurePanel>;
}
