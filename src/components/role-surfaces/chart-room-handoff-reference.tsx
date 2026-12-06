import type { PreparedTaskHandoff } from "@/lib/cave-board-types";

export function ChartRoomHandoffReference({ handoff }: { handoff: PreparedTaskHandoff }) {
  return <details>
    <summary className="focus-ring">Handoff reference</summary>
    <dl>
      <dt>Handoff ID</dt><dd><code>{handoff.id}</code></dd>
      <dt>Receipt marker</dt><dd>{handoff.marker ? <code>{handoff.marker}</code> : "No marker recorded"}</dd>
      <dt>Prepared</dt><dd><time dateTime={handoff.preparedAt}>{new Date(handoff.preparedAt).toLocaleString()}</time></dd>
    </dl>
  </details>;
}
