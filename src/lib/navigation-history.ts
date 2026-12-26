/**
 * The one ordered history behind Back and Forward (#7204).
 *
 * It is a list of places and a position in it. A place is everything needed to
 * return there: the page, the chat open on it, and the value of each tab,
 * section or filter the page registered. Back shows the nearest earlier place
 * that still exists and looks different from this one; Forward the nearest
 * later one. A new move drops everything after the position.
 *
 * Browser entries. Pages of the workspace share one browser entry; opening a
 * chat or another route adds one. Each browser entry carries its position in
 * `history.state` and each place remembers the entry it was shown in, so moving
 * to a place in another entry asks the browser to go exactly that far, and the
 * browser's own Back lands on the place last shown in the entry it reaches.
 *
 * It keeps at most {@link NAVIGATION_HISTORY_LIMIT} places, per window, and
 * stores ids and tab names only. It has no timers or requests of its own: the
 * one timer it sets runs while a browser traversal is outstanding.
 */

export const NAVIGATION_HISTORY_LIMIT = 100;
/** Longer strings are not ids or tab names, so they never reach storage. */
const STORED_STRING_LIMIT = 200;
/** How long the browser may take over a traversal before we stop waiting. */
const TRAVERSAL_TIMEOUT_MS = 1_000;
const ROUTE_PREFIX = "route:";

export type NavigationDirection = -1 | 1;

export type NavigationPlace = {
  /** A workspace page, or `route:<path>` for a page outside the workspace. */
  page: string;
  /** What is open on the page, by id: the chat, on the Chat page. */
  item: string | null;
  /** Tabs, sections and filters, by level id. */
  levels: Record<string, unknown>;
  /** The browser entry the place was last shown in. */
  entry: number;
  /** Order of being shown; the largest in an entry is what that entry shows. */
  seen: number;
};

export type NavigationLevel = {
  id: string;
  /** What it shows now. Omit when only a recorded move will tell. */
  value?: unknown;
  /** Show a value. Must not record: this is a traversal, not a move. */
  apply: (value: unknown) => void;
  /** Whether a value can still be shown. Omit when it always can. */
  exists?: (value: unknown) => boolean;
  /** False keeps the value out of storage: anything a person typed. */
  persist?: boolean;
};

export type NavigationBrowser = {
  /** Position stamped on the current entry, or null when it has none. */
  read: () => number | null;
  stamp: (entry: number) => void;
  go: (delta: number) => void;
  /** Open a path in a new entry, when the browser no longer has the old one. */
  push: (path: string) => void;
  path: () => string;
  length: () => number;
  /** True when this document is a reload of the entry it is on. */
  reloaded: () => boolean;
};

export type NavigationStore = { read: () => string | null; write: (value: string) => void };

export type Navigator = {
  show: (place: NavigationPlace) => void;
  exists?: (place: NavigationPlace) => boolean;
  /** A `#` link opened a new browser entry over the place on screen. */
  linked?: () => void;
};

export type NavigationHistory = ReturnType<typeof createNavigationHistory>;

export const routePage = (path: string) => (path === "/" ? "chat" : `${ROUTE_PREFIX}${path}`);
const pathOf = (place: NavigationPlace) => (place.page.startsWith(ROUTE_PREFIX) ? place.page.slice(ROUTE_PREFIX.length) : "/");

/**
 * Whether moving between two places would change nothing on screen. A level one
 * of them never saw cannot tell them apart.
 */
function looksSame(a: NavigationPlace, b: NavigationPlace): boolean {
  if (a.page !== b.page || a.item !== b.item) return false;
  for (const id in a.levels) if (id in b.levels && !Object.is(a.levels[id], b.levels[id])) return false;
  return true;
}

function storable(value: unknown): boolean {
  if (typeof value === "string") return value.length <= STORED_STRING_LIMIT;
  return value === null || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value));
}

function isPlace(value: unknown): value is NavigationPlace {
  if (!value || typeof value !== "object") return false;
  const place = value as Partial<NavigationPlace>;
  return typeof place.page === "string"
    && (place.item === null || typeof place.item === "string")
    && Boolean(place.levels) && typeof place.levels === "object" && !Array.isArray(place.levels)
    && Number.isInteger(place.entry) && Number.isInteger(place.seen);
}

export function createNavigationHistory({ now, browser, store }: {
  now: () => number;
  browser: NavigationBrowser;
  store: NavigationStore;
}) {
  type Level = NavigationLevel & { epoch: number };
  const levels = new Map<string, Level>();
  const typed = new Set<string>();
  const overlays: { id: string; close: () => void }[] = [];
  const listeners = new Set<() => void>();

  let places: NavigationPlace[] = [{ page: "", item: null, levels: {}, entry: 0, seen: 0 }];
  let index = 0;
  let navigator: Navigator | null = null;
  /** The browser entry on screen, or being travelled to. */
  let entry = 0;
  /** Counts pages shown. A level seen in this one belongs to the current place. */
  let epoch = 0;
  /** The page being opened has not finished choosing where to land. */
  let arriving = false;
  /** The current place came from history, so its values win over defaults. */
  let returning = false;
  let direction: NavigationDirection = -1;
  let burst: { id: string; at: number } | null = null;
  let traversal: { entry: number; at: number; from: number; timer: ReturnType<typeof setTimeout> } | null = null;

  const current = () => places[index];
  const notify = () => {
    for (const listener of listeners) listener();
  };

  /** `opening`: the next document is opening the current place in a new entry. */
  function save(opening = false) {
    const entries = places.map((place) => {
      const kept: Record<string, unknown> = {};
      for (const id in place.levels) {
        if (!typed.has(id) && storable(place.levels[id])) kept[id] = place.levels[id];
      }
      return { ...place, levels: kept };
    });
    store.write(JSON.stringify({ v: 1, entries, index, entry, ...(opening ? { opening } : {}) }));
  }

  function load(): false | { opening: boolean } {
    try {
      const saved = JSON.parse(store.read() ?? "null") as { v?: unknown; entries?: unknown; index?: unknown; entry?: unknown; opening?: unknown } | null;
      if (saved?.v !== 1 || !Array.isArray(saved.entries) || !saved.entries.length || !saved.entries.every(isPlace)) return false;
      if (!Number.isInteger(saved.index) || !Number.isInteger(saved.entry)) return false;
      const at = saved.index as number;
      if (at < 0 || at >= saved.entries.length) return false;
      places = saved.entries.slice(-NAVIGATION_HISTORY_LIMIT);
      index = Math.max(0, at - (saved.entries.length - places.length));
      entry = saved.entry as number;
      return { opening: saved.opening === true };
    } catch {
      return false;
    }
  }

  const nextSeen = () => places.reduce((most, place) => Math.max(most, place.seen), 0) + 1;

  function exists(place: NavigationPlace): boolean {
    if (navigator?.exists && !navigator.exists(place)) return false;
    if (place.page !== current().page) return true;
    for (const id in place.levels) {
      if (levels.get(id)?.exists?.(place.levels[id]) === false) return false;
    }
    return true;
  }

  function find(direction: NavigationDirection): number {
    for (let i = index + direction; i >= 0 && i < places.length; i += direction) {
      if (!looksSame(places[i], current()) && exists(places[i])) return i;
    }
    return -1;
  }

  /** Put the current place on screen: its page first, then its tabs. */
  function show(samePage: boolean) {
    const place = current();
    // Showing a page can set its own default tab. The remembered ones win.
    const remembered = { ...place.levels };
    if (pathOf(place) === "/" && browser.path() === "/") {
      try {
        navigator?.show(place);
      } catch (error) {
        console.error("[navigation] this page could not be shown", error);
      }
    }
    for (const level of [...levels.values()]) {
      // Restoring a section can unmount the tabs inside it.
      if (levels.get(level.id) !== level) continue;
      if (samePage) level.epoch = epoch;
      if (level.id in remembered) {
        place.levels[level.id] = remembered[level.id];
        restore(level, remembered[level.id]);
      } else if (samePage) {
        place.levels[level.id] = level.value;
      }
    }
  }

  function restore(level: Level, value: unknown) {
    if (Object.is(level.value, value)) return;
    level.value = value;
    try {
      level.apply(value);
    } catch (error) {
      // One surface that cannot restore must not leave Back stuck on it.
      console.error(`[navigation] ${level.id} could not be restored`, error);
    }
  }

  function settle(next: number): boolean {
    const samePage = places[next].page === current().page;
    index = next;
    epoch += 1;
    burst = null;
    arriving = false;
    returning = true;
    current().seen = nextSeen();
    return samePage;
  }

  function endTraversal() {
    if (traversal) clearTimeout(traversal.timer);
    traversal = null;
  }

  function travel(samePage: boolean) {
    const delta = current().entry - entry;
    const from = traversal?.from ?? entry;
    endTraversal();
    entry = current().entry;
    const timer = setTimeout(() => {
      // The browser no longer has that entry. Show the place without it.
      traversal = null;
      entry = from;
      current().entry = from;
      if (pathOf(current()) === browser.path()) {
        show(samePage);
        save();
        notify();
        return;
      }
      save(true);
      browser.push(pathOf(current()));
    }, TRAVERSAL_TIMEOUT_MS);
    traversal = { entry, at: now(), from, timer };
    save();
    notify();
    browser.go(delta);
  }

  /** A new browser entry opened for the place already on screen. */
  function adoptEntry() {
    entry += 1;
    browser.stamp(entry);
    current().entry = entry;
    save();
  }

  /** The person moved to a page, or opened something on it. */
  function visit(page: string, item: string | null = null, { pushed = false }: { pushed?: boolean } = {}) {
    const from = current();
    if (from.page === page && from.item === item) {
      if (pushed) adoptEntry();
      return;
    }
    if (pushed) {
      entry += 1;
      browser.stamp(entry);
    }
    epoch += 1;
    burst = null;
    returning = false;
    const place = { page, item, levels: {}, entry, seen: nextSeen() };
    if (arriving) {
      places[index] = place;
    } else {
      places = [...places.slice(0, index + 1), place].slice(-NAVIGATION_HISTORY_LIMIT);
      index = places.length - 1;
    }
    save();
    notify();
  }

  /** Move inside the page: a tab, a section, a filter. */
  function record(id: string, prev: unknown, next: unknown, coalesceMs = 0) {
    if (Object.is(prev, next)) return;
    const from = current();
    const level = levels.get(id);
    if (level) {
      level.value = next;
      level.epoch = epoch;
    }
    from.levels[id] = prev;
    const at = now();
    returning = false;
    if (coalesceMs > 0 && burst?.id === id && at - burst.at <= coalesceMs && index > 0 && index === places.length - 1) {
      // One intent: Back lands where the burst began. If it ends there too,
      // nothing moved. The copy has to go: a value that changes on its own
      // later would make it a step of its own.
      from.levels[id] = next;
      burst = { id, at };
      if (looksSame(from, places[index - 1])) {
        places.pop();
        index -= 1;
        current().seen = nextSeen();
        burst = null;
      }
    } else {
      const kept: Record<string, unknown> = {};
      for (const known in from.levels) if (levels.has(known)) kept[known] = from.levels[known];
      kept[id] = next;
      places = [...places.slice(0, index + 1), { page: from.page, item: from.item, levels: kept, entry, seen: nextSeen() }]
        .slice(-NAVIGATION_HISTORY_LIMIT);
      index = places.length - 1;
      burst = { id, at };
    }
    save();
    notify();
  }

  /** A value changed without the person moving. The place follows it. */
  function sync(id: string, value: unknown) {
    const level = levels.get(id);
    if (level) level.value = value;
    if (traversal || Object.is(current().levels[id], value)) return;
    if (level) level.epoch = epoch;
    current().levels[id] = value;
    burst = null;
    save();
    notify();
  }

  function registerLevel(definition: NavigationLevel): { unregister: () => void; restored: boolean } {
    const level: Level = { ...definition, epoch };
    levels.set(level.id, level);
    if (level.persist === false) typed.add(level.id);
    let restored = false;
    if (!traversal) {
      const place = current();
      if (level.id in place.levels) {
        restored = returning;
        restore(level, place.levels[level.id]);
      } else if ("value" in definition) {
        place.levels[level.id] = level.value;
      }
    }
    notify();
    return {
      restored,
      unregister: () => {
        // A remount can register its replacement before this cleanup runs.
        if (levels.get(level.id) !== level) return;
        levels.delete(level.id);
        // Gone from a page still on screen, so it is no longer part of the
        // place. A page that was left keeps it: that is the way back.
        if (level.epoch === epoch && !traversal) delete current().levels[level.id];
        notify();
      },
    };
  }

  function openOverlay(id: string, close: () => void) {
    dropOverlay(id);
    overlays.push({ id, close });
    notify();
  }

  function dropOverlay(id: string) {
    const at = overlays.findIndex((overlay) => overlay.id === id);
    if (at === -1) return;
    overlays.splice(at, 1);
    notify();
  }

  function canMove(towards: NavigationDirection): boolean {
    return (towards === -1 && overlays.length > 0) || find(towards) !== -1;
  }

  function move(towards: NavigationDirection): boolean {
    const overlay = towards === -1 ? overlays.pop() : undefined;
    if (overlay) {
      notify();
      overlay.close();
      return true;
    }
    const next = find(towards);
    if (next === -1) return false;
    direction = towards;
    enter(next);
    return true;
  }

  /**
   * A page's own control moved a level to a value one step away. Move there,
   * rather than recording the way back as something new.
   */
  function stepTo(id: string, value: unknown): boolean {
    for (const towards of [-1, 1] as const) {
      const next = find(towards);
      if (next === -1 || places[next].levels[id] !== value) continue;
      if (!looksSame({ ...current(), levels: { ...current().levels, [id]: value } }, places[next])) continue;
      direction = towards;
      enter(next);
      return true;
    }
    return false;
  }

  function enter(next: number, samePage = places[next].page === current().page) {
    settle(next);
    if (current().entry !== entry) {
      travel(samePage);
      return;
    }
    show(samePage);
    save();
    notify();
  }

  /**
   * The place history brought back turned out not to exist any more. Carry on
   * the same way, and with nothing left there, stay on its page.
   */
  function missing() {
    if (!returning) return;
    const gone = current();
    places.splice(index, 1);
    let next = direction === -1 ? index - 1 : index;
    while (places[next] && !exists(places[next])) next += direction;
    if (!places[next]) {
      next = Math.min(index, places.length);
      places.splice(next, 0, { ...gone, item: null, levels: {} });
    }
    index = next;
    enter(next, false);
  }

  /** What the browser entry `at` last showed. */
  function shownIn(at: number): number {
    let best = -1;
    places.forEach((place, i) => {
      if (place.entry === at && (best === -1 || place.seen > places[best].seen)) best = i;
    });
    return best;
  }

  function nearest(matches: (place: NavigationPlace) => boolean): number {
    for (let distance = 1; distance < places.length; distance += 1) {
      for (const i of [index - distance, index + distance]) if (places[i] && matches(places[i])) return i;
    }
    return -1;
  }

  /** The browser moved to another entry, or added one for a `#` link. */
  function popped() {
    const at = browser.read();
    const path = browser.path();
    if (traversal) {
      if (at === traversal.entry || (at === null && path === pathOf(current()))) {
        endTraversal();
        if (at === null) browser.stamp(entry);
        show(false);
        save();
        notify();
        return;
      }
      // An earlier press landing on its way to a later one.
      if (now() - traversal.at < TRAVERSAL_TIMEOUT_MS) return;
      endTraversal();
    }
    if (at === null && path === pathOf(current())) {
      adoptEntry();
      navigator?.linked?.();
      return;
    }
    if (at === entry) return;
    const next = at === null ? nearest((place) => pathOf(place) === path) : shownIn(at);
    if (at !== null) entry = at;
    if (next === -1 || pathOf(places[next]) !== path) {
      // Older than this list, or never in it. Start again from what is shown.
      if (path === pathOf(current())) return;
      visit(routePage(path));
      arriving = path === "/";
      return;
    }
    direction = next < index ? -1 : 1;
    const samePage = settle(next);
    if (at === null) {
      entry = current().entry;
      browser.stamp(entry);
    }
    show(samePage);
    save();
    notify();
  }

  /** The document is now showing `path`. */
  function routeChanged(path: string) {
    const at = browser.read();
    if (pathOf(current()) === path) {
      if (at === null) browser.stamp(entry);
      return;
    }
    if (at !== null) entry = at;
    visit(routePage(path), null, { pushed: at === null });
    arriving = path === "/";
  }

  /** Read this window's history and find where the document belongs in it. */
  function start() {
    const at = browser.read();
    const path = browser.path();
    endTraversal();
    epoch += 1;
    burst = null;
    // A window opened from this one copies its storage but not its entries.
    const copied = at === null && browser.length() === 1 && !browser.reloaded();
    const saved = copied ? false : load();
    if (saved) {
      const here = at ?? (browser.reloaded() ? entry : null);
      if (here === null) {
        if (saved.opening && pathOf(current()) === path) {
          settle(index);
          adoptEntry();
          show(false);
          notify();
          return;
        }
        // A link that loaded a new document.
        visit(routePage(path), null, { pushed: true });
        arriving = path === "/";
        return;
      }
      if (at === null) browser.stamp(here);
      const next = current().entry === here ? index : shownIn(here);
      entry = here;
      if (next !== -1 && pathOf(places[next]) === path) {
        settle(next);
        show(false);
        save();
        notify();
        return;
      }
      visit(routePage(path));
      arriving = path === "/";
      return;
    }
    entry = at ?? 0;
    if (at === null) browser.stamp(entry);
    places = [{ page: routePage(path), item: null, levels: {}, entry, seen: 0 }];
    index = 0;
    arriving = path === "/";
    returning = false;
    save();
    notify();
  }

  return {
    start,
    popped,
    routeChanged,
    visit,
    record,
    sync,
    move,
    canMove,
    missing,
    stepTo,
    registerLevel,
    openOverlay,
    dropOverlay,
    current,
    /** True until the person moves on from a place history brought back. */
    isReturning: () => returning,
    /** The page has landed: from here on, a visit is a move. */
    settled: () => {
      arriving = false;
    },
    setNavigator(next: Navigator): () => void {
      navigator = next;
      return () => {
        if (navigator === next) navigator = null;
      };
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
