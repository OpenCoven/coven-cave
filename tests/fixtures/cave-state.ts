import { defaultTravelState } from "../../src/lib/cave-config-normalize.ts";
import type { CaveState } from "../../src/lib/cave-config.ts";

/** Saved chat state with nothing in it, with whatever the test needs changed. */
export const caveState = (over: Partial<CaveState> = {}): CaveState => ({
  sessionFamiliar: {},
  sessionTitles: {},
  sessionTitleAuto: {},
  sessionTitleManual: {},
  sessionTitleRevision: {},
  sessionArchived: {},
  sessionSacrificed: {},
  sessionKeep: {},
  sessionPinned: {},
  sessionRestored: {},
  sessionReflected: {},
  sessionArchiveExtendedUntil: {},
  sessionOwned: {},
  mergedPrAutoArchived: {},
  travel: defaultTravelState(),
  ...over,
});
