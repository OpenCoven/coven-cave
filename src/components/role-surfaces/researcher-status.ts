/**
 * Compose the single shared-host status without dropping either live signal.
 * The count is the Desk's "Running" group, published by the Research room,
 * and the status uses that group's word (#6917).
 */
export function researchEngineStatus(
  daemonRunning: boolean,
  liveRunCount: number | null,
): { label: string; tone: "ok" | "warn" } {
  const readiness = daemonRunning ? "research engine ready" : "Last known activity";
  const runStatus = liveRunCount == null
    ? ""
    : ` · ${liveRunCount} running${daemonRunning ? "" : " at last sync"}`;
  return {
    label: `${readiness}${runStatus}`,
    tone: daemonRunning ? "ok" : "warn",
  };
}
