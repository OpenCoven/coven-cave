/**
 * Profile card data — fetch + derive for the Kaito-style profile pages
 * (cave-ujbr). Same never-reject contract as familiar-analytics-data: a
 * failing endpoint degrades to an empty payload and an entry in `errors`, so
 * a daemon-less Cave still renders the card frame with zeroed activity.
 */

import {
  buildProfileCardModel,
  type ProfileCardModel,
  type ProfileKind,
} from "@/lib/profile-card";
import type { UserProfile } from "@/lib/user-profile-shared";
import type { MemoryAvailability } from "@/components/familiars-view-stats";
import type { Familiar, SessionRow } from "@/lib/types";
import {
  fetchResource,
  responseError,
  type FamiliarsResponse,
  type FileMemoryResponse,
  type SessionsResponse,
} from "./familiar-report-data.ts";

type ProfileResponse =
  | { ok: true; profile: UserProfile }
  | { ok: false; profile?: UserProfile; error?: string };

export type ProfileCardData = {
  kind: ProfileKind;
  familiarId?: string;
  familiars: Familiar[];
  sessions: SessionRow[];
  memoryAvailability: MemoryAvailability;
  /** Workspace memory files for the subject familiar; null when unreadable. */
  memoryCount: number | null;
  userProfile: UserProfile | null;
  errors: string[];
};

export async function loadProfileCardData(
  kind: ProfileKind,
  familiarId?: string,
): Promise<ProfileCardData> {
  const [familiarsJson, sessionsJson, profileJson, memoryJson] = await Promise.all([
    fetchResource<FamiliarsResponse>("/api/familiars", { ok: false, familiars: [] }),
    // Classified so automatic workspace runs drop out of the shared session
    // count exactly as they do on the roster and the analytics dock (issue 6357).
    fetchResource<SessionsResponse>("/api/sessions/list?classifyFamiliarWorkspace=1", { ok: false, sessions: [] }),
    kind === "human"
      ? fetchResource<ProfileResponse>("/api/profile", { ok: false })
      : Promise.resolve<ProfileResponse>({ ok: true, profile: {} }),
    // The same workspace-memory source the roster counts.
    kind === "familiar" && familiarId
      ? fetchResource<FileMemoryResponse>(`/api/memory?familiarId=${encodeURIComponent(familiarId)}`, { ok: false, entries: [] })
      : Promise.resolve<FileMemoryResponse>({ ok: false, entries: [] }),
  ]);
  const memoryReady = memoryJson.ok && Array.isArray(memoryJson.entries);

  const errors = [
    responseError(familiarsJson, "familiars unavailable"),
    responseError(sessionsJson, "sessions unavailable"),
    kind === "human" ? responseError(profileJson, "profile unavailable") : null,
  ].filter((error): error is string => Boolean(error));

  return {
    kind,
    familiarId,
    familiars: familiarsJson.familiars ?? [],
    sessions: sessionsJson.sessions ?? [],
    memoryAvailability: memoryReady ? "ready" : "unavailable",
    memoryCount: memoryReady
      ? memoryJson.entries!.filter((entry) => entry.familiarId === familiarId).length
      : null,
    userProfile: profileJson.ok ? profileJson.profile ?? {} : null,
    errors,
  };
}

export type ProfileCardViewModel = {
  kind: ProfileKind;
  /** Subject familiar; null for the human card or an unknown id. */
  familiar: Familiar | null;
  familiars: Familiar[];
  userProfile: UserProfile | null;
  model: ProfileCardModel;
  errors: string[];
  /** Canonical memory's state, when it is not readable. Rendered as a quiet
   *  note rather than an alert — it explains a "—" in the memories tile, it
   *  does not mean anything failed. */
};

export function buildProfileCardViewModel(
  data: ProfileCardData,
  now: number = Date.now(),
): ProfileCardViewModel {
  const familiar =
    data.kind === "familiar"
      ? data.familiars.find((item) => item.id === data.familiarId) ?? null
      : null;
  // A familiar card counts the same workspace memory the roster does; null
  // (memory unreadable) renders as "unavailable", never as zero or a dash.
  const memoryCount = data.kind === "familiar" ? data.memoryCount : 0;

  return {
    kind: data.kind,
    familiar,
    familiars: data.familiars,
    userProfile: data.userProfile,
    model: buildProfileCardModel({
      kind: data.kind,
      familiarId: data.familiarId,
      sessions: data.sessions,
      familiarIds: data.familiars.map((item) => item.id),
      memoryCount,
      familiarCount: data.familiars.length,
      now,
    }),
    errors: data.errors,
  };
}
