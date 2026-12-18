import type { RetroRunsSnapshot } from "@/lib/retro-runs";
import type { Familiar, SessionRow } from "@/lib/types";
import type { FamiliarFileMemoryStat } from "./familiars-view-stats.ts";

export type FamiliarsResponse =
  | { ok: true; familiars: Familiar[] }
  | { ok: false; familiars?: Familiar[]; error?: string };

export type SessionsResponse =
  | { ok: true; sessions: SessionRow[] }
  | { ok: false; sessions?: SessionRow[]; error?: string };

export type FileMemoryResponse =
  | { ok: true; entries: FamiliarFileMemoryStat[] }
  | { ok: false; entries?: FamiliarFileMemoryStat[]; error?: string };

export type RetroApiResponse =
  | { ok: true; snapshot: RetroRunsSnapshot }
  | { ok: false; snapshot?: RetroRunsSnapshot; error?: string };

export const EMPTY_RETRO_SNAPSHOT: RetroRunsSnapshot = {
  generatedAt: new Date(0).toISOString(),
  summary: {
    totalRuns: 0,
    accepted: 0,
    reverted: 0,
    runningFamiliars: 0,
    familiarsWithData: 0,
    trackCounts: { synthesis: 0, prompt: 0, memory: 0 },
    lastRun: null,
  },
  familiars: [],
  runs: [],
};

type ApiEnvelope = { ok: boolean; error?: string };

/** A reporting endpoint can fail independently while the other tiles still load. */
export async function fetchResource<T extends ApiEnvelope>(
  url: string,
  fallback: T,
  { allowEmpty = false } = {},
): Promise<T> {
  try {
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) return { ...fallback, error: `HTTP ${response.status}` };
    return (await response.json()) ?? (allowEmpty ? fallback : { ...fallback, error: "empty response" });
  } catch (error) {
    return { ...fallback, error: error instanceof Error ? error.message : "request failed" };
  }
}

export function responseError(response: ApiEnvelope, fallback: string): string | null {
  return response.ok ? null : response.error ?? fallback;
}
