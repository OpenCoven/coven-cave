import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import {
  FAMILIAR_OPEN_PROJECTS_EVENT,
  PROJECTS_FOCUS_PROJECT_EVENT,
  consumeFamiliarProjectsPending,
  consumeProjectFocusPending,
  consumeProjectFocusRequest,
  hasFamiliarProjectsPending,
  markFamiliarProjectsPending,
  markProjectFocusPending,
  openFamiliarProjects,
} from "./familiar-projects-events.ts";

// ── the Projects section latch ───────────────────────────────────────────────
// Projects is a section of the Familiar page (#6731). Every entry point fires
// from a surface where that page is not mounted, and the page is lazy, so the
// request is latched before the mode flips and consumed once by the page.

test("a Projects request waits for the Familiar page and is consumed once", () => {
  assert.equal(hasFamiliarProjectsPending(), false);
  markFamiliarProjectsPending();
  assert.equal(hasFamiliarProjectsPending(), true, "a surface that is not the Familiar page can see the request and redirect");
  assert.deepEqual(consumeFamiliarProjectsPending(), { familiarId: null });
  assert.equal(consumeFamiliarProjectsPending(), null, "a consumed latch cannot reopen Projects on a later mount");
  assert.equal(hasFamiliarProjectsPending(), false);
});

test("a Projects request can name whose access it is about", () => {
  markFamiliarProjectsPending(" sage ");
  assert.deepEqual(consumeFamiliarProjectsPending(), { familiarId: "sage" });
  markFamiliarProjectsPending("sage");
  markFamiliarProjectsPending();
  assert.deepEqual(consumeFamiliarProjectsPending(), { familiarId: null }, "a later request without a familiar doesn't inherit one");
});

// ── the one helper every entry point calls ───────────────────────────────────

function withWindow(run: (calls: Array<{ type: string; detail: unknown }>, flush: () => void) => void) {
  const calls: Array<{ type: string; detail: unknown }> = [];
  const timers: Array<() => void> = [];
  const globals = globalThis as Record<string, unknown>;
  const previous = { window: globals.window, CustomEvent: globals.CustomEvent };
  globals.CustomEvent = class {
    type: string;
    detail: unknown;
    constructor(type: string, init?: { detail?: unknown }) {
      this.type = type;
      this.detail = init?.detail;
    }
  };
  globals.window = {
    dispatchEvent: (event: { type: string; detail: unknown }) => { calls.push({ type: event.type, detail: event.detail }); return true; },
    setTimeout: (fn: () => void) => { timers.push(fn); return 0; },
  };
  try {
    run(calls, () => { for (const fn of timers.splice(0)) fn(); });
  } finally {
    globals.window = previous.window;
    globals.CustomEvent = previous.CustomEvent;
    consumeFamiliarProjectsPending();
    consumeProjectFocusRequest();
  }
}

test("openFamiliarProjects latches, navigates to the Familiar page, then repeats the request as events", () => {
  withWindow((calls, flush) => {
    openFamiliarProjects();
    assert.equal(hasFamiliarProjectsPending(), true, "latched before the mode flips");
    assert.deepEqual(calls, [{ type: "cave:navigate-mode", detail: { mode: "familiar" } }], "the destination is the Familiar page, not Chat");
    flush();
    assert.deepEqual(calls.at(-1), { type: FAMILIAR_OPEN_PROJECTS_EVENT, detail: { familiarId: null } });
    assert.equal(calls.length, 2, "no project named, so nothing is asked to scroll");
    assert.equal(consumeProjectFocusRequest(), null);
  });
});

test("openFamiliarProjects carries the project and the familiar on both the latches and the events", () => {
  withWindow((calls, flush) => {
    openFamiliarProjects({ root: " /Users/x/code/thing ", familiarId: "sage" });
    flush();
    assert.deepEqual(calls.map((call) => call.type), ["cave:navigate-mode", FAMILIAR_OPEN_PROJECTS_EVENT, PROJECTS_FOCUS_PROJECT_EVENT]);
    assert.deepEqual(calls[1]!.detail, { familiarId: "sage" });
    assert.deepEqual(calls[2]!.detail, { root: "/Users/x/code/thing", familiarId: "sage" });
    assert.deepEqual(consumeFamiliarProjectsPending(), { familiarId: "sage" });
    assert.deepEqual(consumeProjectFocusRequest(), { root: "/Users/x/code/thing", familiarId: "sage" });
  });
});

// ── the project-focus latch (PR #5451 review) ────────────────────────────────
// The Familiar page is lazy, and ProjectsView is lazy inside it, so the
// PROJECTS_FOCUS_PROJECT_EVENT dispatched after the section is requested can
// land before either listener exists. The section latch preserves the SECTION;
// nothing preserved the destination within it, so a cold load arrived on
// Projects without scrolling to the requested row.

test("a pending project focus survives until something consumes it", () => {
  markProjectFocusPending("/Users/x/code/thing");
  assert.equal(consumeProjectFocusPending(), "/Users/x/code/thing");
});

test("the latch is one-shot, so a later mount cannot re-fire it", () => {
  markProjectFocusPending("/tmp/one");
  assert.equal(consumeProjectFocusPending(), "/tmp/one");
  assert.equal(consumeProjectFocusPending(), null, "a consumed latch is empty");
});

test("a blank root never latches", () => {
  markProjectFocusPending("   ");
  assert.equal(
    consumeProjectFocusPending(),
    null,
    "whitespace is not a destination; latching it would strand a pending focus nothing can satisfy",
  );
});

test("the newest request wins rather than queueing", () => {
  markProjectFocusPending("/tmp/first");
  markProjectFocusPending("/tmp/second");
  assert.equal(consumeProjectFocusPending(), "/tmp/second");
  assert.equal(consumeProjectFocusPending(), null);
});

test("a request can name whose access it is about, and both parts clear together", () => {
  // #6451: a refused chat can belong to a different familiar from the
  // sidebar's. The familiar rides with the root and never outlives it.
  markProjectFocusPending("/tmp/home", " sage ");
  assert.deepEqual(consumeProjectFocusRequest(), { root: "/tmp/home", familiarId: "sage" });
  assert.equal(consumeProjectFocusRequest(), null);
  markProjectFocusPending("/tmp/home", "sage");
  markProjectFocusPending("/tmp/other");
  assert.deepEqual(consumeProjectFocusRequest(), { root: "/tmp/other", familiarId: null }, "a later request without a familiar doesn't inherit one");
  markProjectFocusPending("/tmp/home", "sage");
  assert.equal(consumeProjectFocusPending(), "/tmp/home");
  assert.equal(consumeProjectFocusRequest(), null, "the root-only reader clears the familiar too");
});

// ── the consumer ─────────────────────────────────────────────────────────────

const projectsView = await readFile(
  new URL("../components/projects-view.tsx", import.meta.url),
  "utf8",
);

test("ProjectsView waits for its rows before consuming the latch", () => {
  // Consuming on bare mount would discard the root while `projects` is still
  // empty — the same drop, one tick later. Both the project list and grants
  // must settle successfully before Access has a row to focus.
  assert.match(
    projectsView,
/if \(projectsLoading \|\| grantsLoading \|\| grantsError\) return;[\s\S]{0,200}?consumeProjectFocusRequest\(\)/,
    "the latch is consumed only after projects and grants have loaded",
  );
});

test("a direct event hit clears the latch too", () => {
  // Otherwise an already-mounted surface handles the event and leaves the latch
  // set, and the next Projects mount scrolls somewhere the user never asked for.
  assert.match(
    projectsView,
/focusProjectRoot\(detail\.root, detail\.familiarId\)\) consumeProjectFocusPending\(\)/,
    "the event path clears the latch so it cannot fire again later",
  );
});

test("a console locked to the page familiar leaves another familiar's request for the next mount", () => {
  // The Familiar page moves to the named familiar and mounts a new console for
  // it. Taking the request here would flash a row on the page being left.
  assert.match(
    projectsView,
    /if \(lockFamiliar && familiarId !== activeFamiliarId\) return false;/,
    "a mismatched request is not consumed by the locked console",
  );
});
