import { DisclosurePanel } from "@/components/ui/disclosure";
import type { PreparedTaskHandoff } from "@/lib/cave-board-types";

export function ChartRoomHandoffReference({ handoff, taskId }: { handoff: PreparedTaskHandoff; taskId: string }) {
  return <DisclosurePanel summary="Handoff reference">
    <dl>
      <dt>Task ID</dt><dd><code>{taskId}</code></dd>
      <dt>Handoff ID</dt><dd><code>{handoff.id}</code></dd>
      <dt>Receipt marker</dt><dd>{handoff.marker ? <code>{handoff.marker}</code> : "No marker recorded"}</dd>
      <dt>Prepared</dt><dd><time dateTime={handoff.preparedAt}>{new Date(handoff.preparedAt).toLocaleString()}</time></dd>
    </dl>
  </DisclosurePanel>;
}
