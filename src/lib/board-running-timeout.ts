/** "running 47m of 2h" for a running row, or null when there is no live
 *  timeout to show. Clock injected for deterministic tests. */
export function runningTimeoutBadge(
  runningSince: string | undefined,
  timeoutMs: number | undefined,
  nowMs: number,
): string | null {
  if (!runningSince) return null;
  if (!timeoutMs || timeoutMs <= 0) return null;
  const elapsed = nowMs - new Date(runningSince).getTime();
  if (!Number.isFinite(elapsed) || elapsed < 0) return null;
  return `running ${formatDuration(elapsed)} of ${formatDuration(timeoutMs)}`;
}

function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}
