import { runProcessWrite } from "./server/keyed-transaction-lock.ts";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { caveHome } from "./coven-paths.ts";
import { writeJsonAtomic } from "./server/atomic-write.ts";
import { toggleSetMember } from "./toggle-set-member.ts";
// Shape definitions live in inbox-prefs-shape.ts (pure, no node: imports) so
// client components can import MUTABLE_KINDS without pulling fs/promises into
// the browser bundle. Re-exported here so server consumers keep one import.
import {
  MUTABLE_KINDS,
  type InboxPrefs,
  type MutableKind,
  type SoundMode,
} from "./inbox-prefs-shape.ts";

export { MUTABLE_KINDS };
export type { InboxPrefs, MutableKind, SoundMode };

const PREFS_PATH = path.join(/* turbopackIgnore: true */ caveHome(), "inbox-prefs.json");

const EMPTY: InboxPrefs = {
  version: 1,
  mutedFamiliars: [],
  mutedKinds: [],
  sound: { mode: "default" },
};

async function ensureDir() {
  await mkdir(path.dirname(PREFS_PATH), { recursive: true });
}

export async function loadPrefs(): Promise<InboxPrefs> {
  try {
    const raw = await readFile(PREFS_PATH, "utf8");
    const parsed = JSON.parse(raw) as Partial<InboxPrefs>;
    return {
      version: parsed.version ?? 1,
      mutedFamiliars: Array.isArray(parsed.mutedFamiliars)
        ? parsed.mutedFamiliars.filter((s): s is string => typeof s === "string")
        : [],
      mutedKinds: Array.isArray(parsed.mutedKinds)
        ? parsed.mutedKinds.filter((k): k is MutableKind =>
            (MUTABLE_KINDS as readonly string[]).includes(k as string),
          )
        : [],
      sound:
        parsed.sound && typeof parsed.sound === "object"
          ? {
              mode: ((["default", "silent", "named"] as SoundMode[]).includes(
                parsed.sound.mode as SoundMode,
              )
                ? parsed.sound.mode
                : "default") as SoundMode,
              name:
                typeof parsed.sound.name === "string" ? parsed.sound.name : undefined,
            }
          : { mode: "default" },
    };
  } catch {
    return { ...EMPTY };
  }
}

export async function savePrefs(prefs: InboxPrefs): Promise<void> {
  await ensureDir();
  await writeJsonAtomic(PREFS_PATH, prefs);
}

type PrefsPatch = Partial<Omit<InboxPrefs, "version">>;

// Read, merge, and save each mutation under one hot-reload-safe write lock.
function updatePrefs(update: (current: InboxPrefs) => PrefsPatch): Promise<InboxPrefs> {
  return runProcessWrite("__inboxPrefsWriteChain", async () => {
    const current = await loadPrefs();
    const patch = update(current);
    const next: InboxPrefs = {
      ...current,
      ...patch,
      version: 1,
      sound: patch.sound ? { ...current.sound, ...patch.sound } : current.sound,
      mutedFamiliars: patch.mutedFamiliars
        ? Array.from(new Set(patch.mutedFamiliars.filter(Boolean)))
        : current.mutedFamiliars,
      mutedKinds: patch.mutedKinds
        ? Array.from(
            new Set(
              patch.mutedKinds.filter((k) =>
                (MUTABLE_KINDS as readonly string[]).includes(k as string),
              ),
            ),
          )
        : current.mutedKinds,
    };
    await savePrefs(next);
    return next;
  });
}

export function patchPrefs(patch: PrefsPatch): Promise<InboxPrefs> {
  return updatePrefs(() => patch);
}

export function toggleMute(familiarId: string): Promise<InboxPrefs> {
  return updatePrefs((current) => ({ mutedFamiliars: [...toggleSetMember(current.mutedFamiliars, familiarId)] }));
}

export function toggleMuteKind(kind: MutableKind): Promise<InboxPrefs> {
  return updatePrefs((current) => ({ mutedKinds: [...toggleSetMember(current.mutedKinds, kind)] }));
}

export { PREFS_PATH };
