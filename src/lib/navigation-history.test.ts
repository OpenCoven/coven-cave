import { describe, expect, it, vi } from "vitest";
import {
  createNavigationHistory,
  NAVIGATION_HISTORY_LIMIT,
  type NavigationHistory,
  type NavigationPlace,
} from "./navigation-history";

/** A browser tab: entries with a position stamp and a path, moved synchronously. */
function fakeBrowser() {
  const tab = { entries: [{ pos: null as number | null, path: "/" }], index: 0, onPop: () => {}, reloaded: false, held: null as (() => void)[] | null };
  const at = () => tab.entries[tab.index];
  return {
    tab,
    api: {
      read: () => at().pos,
      stamp: (pos: number) => void (at().pos = pos),
      path: () => at().path,
      length: () => tab.entries.length,
      reloaded: () => tab.reloaded,
      go: (delta: number) => {
        const run = () => {
          const next = tab.index + delta;
          if (next < 0 || next >= tab.entries.length) return;
          tab.index = next;
          tab.onPop();
        };
        if (tab.held) tab.held.push(run);
        else run();
      },
      push: (path: string) => {
        tab.entries = [...tab.entries.slice(0, tab.index + 1), { pos: null, path }];
        tab.index += 1;
      },
    },
  };
}

/** A small app: pages own tabs, tabs mount and unmount with their page. */
const PAGES: Record<string, Record<string, string>> = {
  chat: {},
  board: { "board:tab": "tasks", "board:filter": "all" },
  inbox: { "inbox:tab": "feed" },
  // An alias of Tasks that opens on another tab, under the same level id.
  queue: { "board:tab": "queue" },
  "route:/settings": { "settings:section": "general" },
  "route:/dashboard": {},
};
/** Tabs that exist only while a section is showing. */
const NESTED = { page: "route:/settings", id: "settings:section", when: "queue", child: "settings:tab", initial: "first" };

function mountApp(options: { store?: { value: string | null }; browser?: ReturnType<typeof fakeBrowser>; now?: () => number } = {}) {
  const store = options.store ?? { value: null };
  const browser = options.browser ?? fakeBrowser();
  const clock = { now: 0 };
  const app = {
    page: "", item: null as string | null, levels: {} as Record<string, string>,
    unregister: [] as (() => void)[], gone: new Set<string>(),
  };
  const history: NavigationHistory = createNavigationHistory({
    now: options.now ?? (() => clock.now),
    browser: browser.api,
    store: { read: () => store.value, write: (value) => void (store.value = value) },
  });
  const mount = (page: string, item: string | null) => {
    if (app.page !== page) {
      const old = app.unregister;
      app.page = page;
      app.levels = { ...PAGES[page] };
      app.unregister = [];
      old.forEach((stop) => stop());
      for (const id of Object.keys(PAGES[page] ?? {})) {
        app.unregister.push(history.registerLevel({
          id, value: app.levels[id], apply: (value) => { if (app.page === page) { app.levels[id] = value as string; nest(); } },
        }).unregister);
      }
    }
    app.item = item;
    nest();
  };
  let unnest: (() => void) | null = null;
  const nest = () => {
    const wanted = app.page === NESTED.page && app.levels[NESTED.id] === NESTED.when;
    if (wanted === Boolean(unnest)) return;
    if (!wanted) {
      delete app.levels[NESTED.child];
      const stop = unnest;
      unnest = null;
      stop?.();
      return;
    }
    app.levels[NESTED.child] = NESTED.initial;
    unnest = history.registerLevel({
      id: NESTED.child, value: NESTED.initial, apply: (value) => { app.levels[NESTED.child] = value as string; },
    }).unregister;
  };
  const render = () => {
    const place = history.current();
    mount(place.page, place.item);
  };
  history.setNavigator({ show: (place: NavigationPlace) => mount(place.page, place.item), exists: (place) => !(place.item && app.gone.has(place.item)) });
  browser.tab.onPop = () => {
    history.popped();
    render();
  };
  history.start();
  render();
  history.settled();
  return {
    app, history, browser, store, clock,
    visit(page: string, item: string | null = null) {
      if (page.startsWith("route:") || app.page.startsWith("route:")) {
        const path = page.startsWith("route:") ? page.slice(6) : "/";
        if (path !== browser.api.path()) {
          browser.api.push(path);
          history.routeChanged(path);
        }
        if (path === "/") history.visit(page, item);
        history.settled();
      } else {
        // Opening a chat pushes a browser entry; other pages share one.
        if (page === "chat" && item && !(app.page === "chat" && app.item === item)) {
          browser.api.push("/");
          history.visit(page, item, { pushed: true });
        } else history.visit(page, item);
      }
      render();
    },
    pick(id: string, value: string, coalesceMs = 0) {
      const prev = app.levels[id];
      if (prev === value) return;
      app.levels[id] = value;
      history.record(id, prev, value, coalesceMs);
      nest();
    },
    land(id: string, value: string) {
      if (app.levels[id] === value) return;
      app.levels[id] = value;
      history.sync(id, value);
      nest();
    },
    reload() {
      browser.tab.reloaded = true;
      const next = mountApp({ store, browser });
      next.clock.now = clock.now;
      next.app.gone = app.gone;
      return next;
    },
    where: () => ({ page: app.page, item: app.item, levels: { ...app.levels } }),
  };
}

type Where = { page: string; item: string | null; levels: Record<string, string> };

describe("navigation history", () => {
  it("returns to the chats in the order they were opened, from another page", () => {
    const t = mountApp();
    t.visit("chat", "a");
    t.visit("chat", "b");
    t.visit("board");
    t.history.move(-1);
    expect(t.where()).toMatchObject({ page: "chat", item: "b" });
    t.history.move(-1);
    expect(t.where()).toMatchObject({ page: "chat", item: "a" });
    t.history.move(1);
    t.history.move(1);
    expect(t.where()).toMatchObject({ page: "board" });
    expect(t.history.canMove(1)).toBe(false);
  });

  it("comes back to the tab a page was left on", () => {
    const t = mountApp();
    t.visit("board");
    t.pick("board:tab", "queue");
    t.visit("inbox");
    t.history.move(-1);
    expect(t.where()).toEqual({ page: "board", item: null, levels: { "board:tab": "queue", "board:filter": "all" } });
    t.history.move(-1);
    expect(t.app.levels["board:tab"]).toBe("tasks");
  });

  it("crosses Settings and back, using the browser's own entries", () => {
    const t = mountApp();
    t.visit("board");
    t.visit("inbox");
    t.visit("route:/settings");
    t.pick("settings:section", "about");
    expect(t.history.canMove(1)).toBe(false);
    t.history.move(-1);
    expect(t.app.levels["settings:section"]).toBe("general");
    t.history.move(-1);
    expect(t.where()).toMatchObject({ page: "inbox" });
    expect(t.browser.tab.entries).toHaveLength(2);
    t.history.move(1);
    expect(t.where()).toEqual({ page: "route:/settings", item: null, levels: { "settings:section": "general" } });
    t.history.move(1);
    expect(t.app.levels["settings:section"]).toBe("about");
  });

  it("a link into a page is one step, not a step through the page it boots on", () => {
    const t = mountApp();
    t.visit("route:/settings");
    t.visit("board");
    t.history.move(-1);
    expect(t.where()).toMatchObject({ page: "route:/settings" });
  });

  it("a filter put back at once is not a step, even if the page changes after", () => {
    const t = mountApp();
    t.visit("board");
    t.pick("board:filter", "mine", 700);
    t.pick("board:filter", "all", 700);
    t.land("board:tab", "queue");
    expect(t.history.move(-1)).toBe(true);
    expect(t.where()).toMatchObject({ page: "chat" });
  });

  it("restoring a section drops the tabs of the one it replaces", () => {
    const t = mountApp();
    t.visit("route:/settings");
    t.pick("settings:section", "queue");
    t.history.move(-1);
    expect(t.app.levels).toEqual({ "settings:section": "general" });
    expect(t.history.current().levels).toEqual({ "settings:section": "general" });
  });

  it("a tab that leaves the page leaves the place too", () => {
    const t = mountApp();
    t.visit("route:/settings");
    t.pick("settings:section", "queue");
    t.pick("settings:tab", "second");
    t.land("settings:section", "general");
    expect(t.history.current().levels).toEqual({ "settings:section": "general" });
  });

  it("survives a reload and stays usable", () => {
    let t = mountApp();
    t.visit("board");
    t.pick("board:tab", "queue");
    t.visit("inbox");
    t = t.reload();
    expect(t.where()).toMatchObject({ page: "inbox" });
    t.history.move(-1);
    expect(t.where()).toMatchObject({ page: "board", levels: { "board:tab": "queue" } });
  });

  it("starts empty in a window opened from this one, though its storage is copied", () => {
    const t = mountApp();
    t.visit("board");
    t.visit("inbox");
    const other = mountApp({ store: { value: t.store.value } });
    expect(other.history.canMove(-1)).toBe(false);
    expect(other.where()).toMatchObject({ page: "chat" });
  });

  it("two quick presses land two places back, whichever arrives first", () => {
    const t = mountApp();
    t.visit("chat", "a");
    t.visit("chat", "b");
    t.visit("chat", "c");
    t.browser.tab.held = [];
    t.history.move(-1);
    t.history.move(-1);
    const held = t.browser.tab.held;
    t.browser.tab.held = null;
    held.forEach((run) => run());
    expect(t.where()).toMatchObject({ page: "chat", item: "a" });
    t.history.move(1);
    expect(t.where()).toMatchObject({ item: "b" });
  });

  it("a traversal the browser drops cannot mislabel the next one", () => {
    vi.useFakeTimers({ now: 0 });
    try {
      const t = mountApp({ now: () => Date.now() });
      t.visit("chat", "a");
      t.visit("chat", "b");
      t.browser.tab.held = [];
      t.history.move(-1); // the browser never delivers this one
      t.browser.tab.held = null;
      vi.advanceTimersByTime(1_500);
      expect(t.where()).toMatchObject({ item: "a" });
      t.history.move(1);
      expect(t.where()).toMatchObject({ item: "b" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens the page again when the browser no longer has its entry", () => {
    vi.useFakeTimers({ now: 0 });
    try {
      let t = mountApp({ now: () => Date.now() });
      t.visit("board");
      t.visit("route:/settings");
      t.browser.tab.held = [];
      t.history.move(-1);
      vi.advanceTimersByTime(1_500);
      t.browser.tab.held = null;
      expect(t.browser.api.path()).toBe("/"); // a new document, opened for Tasks
      t = mountApp({ store: t.store, browser: t.browser, now: () => Date.now() });
      expect(t.where()).toMatchObject({ page: "board" });
      expect(t.history.canMove(1)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a page's own arrows step through the same list", () => {
    const t = mountApp();
    t.visit("board");
    t.pick("board:tab", "one");
    t.pick("board:tab", "two");
    expect(t.history.stepTo("board:tab", "one")).toBe(true);
    expect(t.app.levels["board:tab"]).toBe("one");
    expect(t.history.stepTo("board:tab", "two")).toBe(true);
    expect(t.history.stepTo("board:tab", "never seen")).toBe(false);
    t.history.move(-1);
    expect(t.app.levels["board:tab"]).toBe("one");
  });

  it("carries on past a place found to be gone, and never ends on it", () => {
    const t = mountApp();
    t.visit("board");
    t.visit("chat", "c");
    t.visit("inbox");
    t.history.move(-1);
    expect(t.where()).toMatchObject({ page: "chat", item: "c" });
    t.app.gone.add("c");
    t.history.missing();
    expect(t.where()).toMatchObject({ page: "board" });
    t.history.move(1);
    expect(t.where()).toMatchObject({ page: "inbox" });
    expect(t.history.canMove(1)).toBe(false);
  });

  it("stays on the page when the last place that way is gone", () => {
    const store = { value: JSON.stringify({ v: 1, index: 1, entry: 0, entries: [
      { page: "chat", item: "d", levels: {}, entry: 0, seen: 1 },
      { page: "board", item: null, levels: { "board:tab": "tasks" }, entry: 0, seen: 2 },
    ] }) };
    const browser = fakeBrowser();
    browser.tab.entries[0].pos = 0;
    const t = mountApp({ store, browser });
    t.history.move(-1);
    t.app.gone.add("d");
    t.history.missing();
    expect(t.where()).toEqual({ page: "chat", item: null, levels: {} });
    expect(t.history.canMove(-1)).toBe(false);
    t.history.move(1);
    expect(t.where()).toMatchObject({ page: "board", levels: { "board:tab": "tasks" } });
  });

  it("the tab a page was left on wins over the one it opens with", () => {
    const t = mountApp();
    // A level that stays mounted across pages, and a page that sets it itself.
    let tab = "list";
    t.history.setNavigator({ show: () => { tab = "list"; t.history.sync("always:tab", "list"); } });
    t.history.registerLevel({ id: "always:tab", value: tab, apply: (value) => { tab = value as string; } });
    t.history.record("always:tab", "list", "graph");
    t.history.visit("inbox");
    t.history.sync("always:tab", "list");
    t.history.move(-1);
    expect(tab).toBe("graph");
    expect(t.history.current().levels["always:tab"]).toBe("graph");
  });

  it("records a move in under 1 ms at p95 with a full list", () => {
    let saved: string | null = null;
    let at: number | null = 0;
    const history = createNavigationHistory({
      now: () => performance.now(),
      store: { read: () => saved, write: (value) => { saved = value; } },
      browser: {
        read: () => at, stamp: (entry) => { at = entry; }, go: () => {}, push: () => {},
        path: () => "/", length: () => 5, reloaded: () => false,
      },
    });
    history.start();
    history.settled();
    const ids = Array.from({ length: 12 }, (_, i) => `level:${i}`);
    for (const id of ids) history.registerLevel({ id, value: "first", apply: () => {} });
    const chat = (n: number) => `3f0c2a9e-0000-4000-8000-${String(n).padStart(12, "0")}`;
    for (let i = 0; i < NAVIGATION_HISTORY_LIMIT * 2; i += 1) {
      history.visit("chat", chat(i));
      for (const id of ids) history.sync(id, `tab-${i}`);
    }
    const took: number[] = [];
    for (let i = 0; i < 2000; i += 1) {
      const started = performance.now();
      if (i % 2) history.record(ids[i % ids.length], `tab-${i}`, `tab-${i + 1}`);
      else history.visit("chat", chat(i + 1000));
      took.push(performance.now() - started);
    }
    took.sort((a, b) => a - b);
    expect(JSON.parse(saved!).entries).toHaveLength(NAVIGATION_HISTORY_LIMIT);
    expect(took[Math.floor(took.length * 0.95)]).toBeLessThan(1);
  });

  it("stores ids and tab names only", () => {
    const t = mountApp();
    t.visit("board");
    const stop = t.history.registerLevel({ id: "secret:search", value: "", apply: () => {}, persist: false });
    t.history.record("secret:search", "", "my private words");
    t.history.record("board:tab", "tasks", { body: "an object is never written" });
    t.history.record("board:tab", "tasks", "x".repeat(5_000));
    stop.unregister();
    expect(t.store.value).not.toMatch(/private words|never written|xxxx/);
    expect(t.store.value).toContain("board");
  });

  it("ignores storage it cannot read", () => {
    for (const value of ["{", "null", "[]", '{"v":1,"entries":[{}],"index":9}', '{"v":1,"entries":[],"index":0}']) {
      const t = mountApp({ store: { value } });
      expect(t.history.canMove(-1)).toBe(false);
      t.visit("board");
      expect(t.history.move(-1)).toBe(true);
    }
  });

  it("does no work while nobody navigates", () => {
    vi.useFakeTimers();
    try {
      const t = mountApp();
      t.visit("board");
      t.visit("inbox");
      t.history.move(-1);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("records a move in under 1 ms at p95 with a full history", () => {
    const t = mountApp();
    t.visit("board");
    const spent: number[] = [];
    for (let i = 0; i < 2_100; i += 1) {
      const from = performance.now();
      t.pick("board:tab", `tab-${i}`);
      if (i >= 100) spent.push(performance.now() - from);
    }
    spent.sort((a, b) => a - b);
    expect(spent[Math.floor(spent.length * 0.95)]).toBeLessThan(1);
  });
});

// ── Reference model ─────────────────────────────────────────────────────────
// Plain on purpose: whole snapshots in a list, whole browser entries in a list,
// every rule written out the slow way. The engine must agree with it.
type Entry = { at: Where; tab: number; seen: number };

function reference() {
  const model = { list: [] as Entry[], index: 0, tab: 0, tabs: ["/"], seen: 0, burst: null as null | { id: string; at: number } };
  const copy = (at: Where): Where => ({ page: at.page, item: at.item, levels: { ...at.levels } });
  const nested = (at: Where): Where => {
    if (at.page === NESTED.page && at.levels[NESTED.id] === NESTED.when) at.levels[NESTED.child] ??= NESTED.initial;
    else delete at.levels[NESTED.child];
    return at;
  };
  const pathOf = (page: string) => (page.startsWith("route:") ? page.slice(6) : "/");
  const equal = (a: Where, b: Where) => JSON.stringify([a.page, a.item, Object.entries(a.levels).sort()]) === JSON.stringify([b.page, b.item, Object.entries(b.levels).sort()]);
  model.list.push({ at: { page: "chat", item: null, levels: {} }, tab: 0, seen: 0 });
  const here = () => model.list[model.index];
  const push = (at: Where) => {
    model.list = [...model.list.slice(0, model.index + 1), { at, tab: model.tab, seen: ++model.seen }];
    if (model.list.length > NAVIGATION_HISTORY_LIMIT) model.list.shift();
    model.index = model.list.length - 1;
  };
  const target = (direction: -1 | 1, gone: Set<string>) => {
    for (let i = model.index + direction; i >= 0 && i < model.list.length; i += direction) {
      const entry = model.list[i];
      if (entry.at.item && gone.has(entry.at.item)) continue;
      if (!equal(entry.at, here().at)) return i;
    }
    return -1;
  };
  const enter = (i: number) => {
    model.index = i;
    model.tab = here().tab;
    here().seen = ++model.seen;
    model.burst = null;
  };
  return {
    where: () => copy(here().at),
    can: (direction: -1 | 1, gone: Set<string>) => target(direction, gone) !== -1,
    visit(page: string, item: string | null) {
      const from = here().at;
      if (from.page === page && from.item === item) return;
      model.burst = null;
      const opensTab = pathOf(page) !== pathOf(from.page) || (page === "chat" && item !== null);
      if (opensTab) {
        model.tabs = [...model.tabs.slice(0, model.tab + 1), pathOf(page)];
        model.tab += 1;
      }
      push({ page, item, levels: { ...PAGES[page] } });
    },
    pick(id: string, value: string, coalesceMs: number, now: number) {
      const at = copy(here().at);
      if (at.levels[id] === value) return;
      at.levels[id] = value;
      nested(at);
      const joins = coalesceMs > 0 && model.burst?.id === id && now - model.burst.at <= coalesceMs && model.index === model.list.length - 1 && model.index > 0;
      if (joins) {
        here().at = at;
        model.burst = { id, at: now };
        if (equal(model.list[model.index - 1].at, at)) {
          model.list.pop();
          model.index -= 1;
          here().seen = ++model.seen;
          model.burst = null;
        }
        return;
      }
      push(at);
      model.burst = { id, at: now };
    },
    land(id: string, value: string) {
      if (here().at.levels[id] === value) return;
      here().at.levels[id] = value;
      nested(here().at);
      model.burst = null;
    },
    move(direction: -1 | 1, gone: Set<string>) {
      const i = target(direction, gone);
      if (i !== -1) enter(i);
    },
    /** The browser's own Back: whatever was last on screen in that entry. */
    browser(direction: -1 | 1) {
      const tab = model.tab + direction;
      if (tab < 0 || tab >= model.tabs.length) return;
      const shown = model.list.map((entry, i) => ({ entry, i })).filter(({ entry }) => entry.tab === tab).sort((a, b) => b.entry.seen - a.entry.seen)[0];
      if (shown) enter(shown.i);
    },
    hasBrowser: (direction: -1 | 1, gone: Set<string>) => {
      const shown = model.list.filter((entry) => entry.tab === model.tab + direction).sort((a, b) => b.seen - a.seen)[0];
      return Boolean(shown) && !(shown.at.item && gone.has(shown.at.item));
    },
    reload() { model.burst = null; },
    size: () => model.list.length,
  };
}

/** mulberry32, so a failure names a seed that reproduces it. */
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("against the reference model", () => {
  it.each(Array.from({ length: 60 }, (_, i) => 7204 + i))("agrees over a long random run (seed %i)", (seed) => {
    const next = random(seed);
    const pick = <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)];
    let t = mountApp();
    const model = reference();
    const trail: string[] = [];
    let fullest = 0;
    // Every fourth run mostly moves on, so the list fills and drops its oldest.
    const restless = seed % 4 === 0 ? 0.89 : 0.42;
    for (let step = 0; step < 400; step += 1) {
      t.clock.now += pick([10, 300, 900, 5_000]);
      const roll = next();
      const levels = Object.keys(t.app.levels);
      if (roll < 0.22) {
        const page = pick(Object.keys(PAGES));
        const item = page === "chat" ? pick([null, "a", "b", "c", "d"].filter((id) => !id || !t.app.gone.has(id))) : null;
        trail.push(`visit ${page} ${item}`);
        t.visit(page, item);
        model.visit(page, item);
      } else if (roll < restless && levels.length) {
        const id = pick(levels);
        const value = seed % 4 === 0 ? pick(["queue", `t${step}`]) : pick(["tasks", "queue", "queue", "all", "general"]);
        const coalesceMs = id === "board:filter" ? 700 : 0;
        trail.push(`pick ${id}=${value}`);
        t.pick(id, value, coalesceMs);
        model.pick(id, value, coalesceMs, t.clock.now);
      } else if (roll < restless + 0.05 && levels.length) {
        const id = pick(levels);
        trail.push(`land ${id}=mine`);
        t.land(id, "mine");
        model.land(id, "mine");
      } else if (roll < 0.88 || (seed % 4 === 0 && roll < 0.97)) {
        const direction = next() < 0.62 ? -1 : 1;
        trail.push(`move ${direction}`);
        t.history.move(direction);
        model.move(direction, t.app.gone);
      } else if (roll < 0.94) {
        const direction = next() < 0.6 ? -1 : 1;
        if (!model.hasBrowser(direction, t.app.gone)) continue;
        trail.push(`browser ${direction}`);
        t.browser.api.go(direction);
        model.browser(direction);
      } else if (roll < 0.98) {
        trail.push("reload");
        t = t.reload();
        model.reload();
      } else if (t.app.gone.size < 2) {
        const id = pick(["c", "d"]);
        if (t.app.item === id) continue;
        trail.push(`delete ${id}`);
        t.app.gone.add(id);
      }
      fullest = Math.max(fullest, model.size());
      const tail = `seed ${seed}, step ${step}: ${trail.slice(-12).join(" · ")}`;
      expect(t.where(), tail).toEqual(model.where());
      expect([t.history.canMove(-1), t.history.canMove(1)], tail).toEqual([model.can(-1, t.app.gone), model.can(1, t.app.gone)]);
    }
    if (seed % 4 === 0) expect(fullest).toBe(NAVIGATION_HISTORY_LIMIT);
    expect((JSON.parse(t.store.value!) as { entries: unknown[] }).entries.length).toBeLessThanOrEqual(NAVIGATION_HISTORY_LIMIT);
  });
});
