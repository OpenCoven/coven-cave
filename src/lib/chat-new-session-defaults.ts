const NEW_SESSION_DEFAULTS_KEY = "cave:chat:new-session-defaults:v1";

function defaultsKey(familiarId?: string) {
  return familiarId ? `${NEW_SESSION_DEFAULTS_KEY}:${familiarId}` : NEW_SESSION_DEFAULTS_KEY;
}

export type ChatNewSessionDefaults = {
  /** Project id, or null to use the acting familiar's own workspace. */
  projectId: string | null;
};

export function newSessionDefaults(): ChatNewSessionDefaults {
  return { projectId: null };
}

/** A stored value is only honoured while it still names something real — a
 *  deleted project resolves back to the familiar workspace rather than pinning a new
 *  session to something that no longer exists. */
export function readNewSessionDefaults(
  storage: Pick<Storage, "getItem"> | null,
  known?: { projectIds?: readonly string[] },
  familiarId?: string,
): ChatNewSessionDefaults {
  if (!storage) return newSessionDefaults();
  try {
    const raw = storage.getItem(defaultsKey(familiarId));
    if (!raw) return newSessionDefaults();
    const parsed = JSON.parse(raw) as Partial<Record<keyof ChatNewSessionDefaults, unknown>>;
    const projectId = typeof parsed.projectId === "string" && parsed.projectId ? parsed.projectId : null;
    return {
      projectId:
        projectId && (!known?.projectIds || known.projectIds.includes(projectId)) ? projectId : null,
    };
  } catch {
    // Corrupt JSON is the same as "no opinion" — never a thrown boot.
    return newSessionDefaults();
  }
}

export function writeNewSessionDefaults(
  storage: Pick<Storage, "setItem"> | null,
  value: ChatNewSessionDefaults,
  familiarId?: string,
): void {
  if (!storage) return;
  try {
    storage.setItem(defaultsKey(familiarId), JSON.stringify({
      projectId: value.projectId ?? null,
    }));
  } catch {
    /* private mode / quota — the selection still applies to THIS session */
  }
}

export function clearNewSessionDefaults(storage: Pick<Storage, "removeItem"> | null): void {
  if (!storage) return;
  try {
    storage.removeItem(NEW_SESSION_DEFAULTS_KEY);
  } catch {
    /* nothing actionable */
  }
}

/** True when the saved default already matches what is selected — the button
 *  says "Saved" rather than inviting a no-op click. */
export function newSessionDefaultsMatch(
  saved: ChatNewSessionDefaults,
  current: { projectId: string | null },
): boolean {
  return saved.projectId === (current.projectId ?? null);
}
