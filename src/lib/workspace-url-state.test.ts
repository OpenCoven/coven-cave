import assert from "node:assert/strict";
import test from "node:test";

import { readModeParam, readSplitPageParam, readSplitSideParam } from "./workspace-url-state.ts";

function withSearch(search: string, run: () => void): void {
  const previousWindow = globalThis.window;
  globalThis.window = { location: { search } } as unknown as Window & typeof globalThis;
  try {
    run();
  } finally {
    if (previousWindow === undefined) Reflect.deleteProperty(globalThis, "window");
    else globalThis.window = previousWindow;
  }
}

test("readModeParam accepts generic role-surface deep links", () => {
  withSearch("?mode=surface%3Aresearcher-desk", () => {
    assert.equal(readModeParam(), "surface:researcher-desk");
  });

});

test("Canvas deep links resolve to the gallery as primary or split page", () => {
  withSearch("?mode=canvas&split=canvas", () => {
    assert.equal(readModeParam(), "canvas");
    assert.equal(readSplitPageParam(), "canvas");
  });
});

test("readModeParam still rejects empty and unknown modes", () => {
  withSearch("?mode=surface%3A", () => {
    assert.equal(readModeParam(), null);
  });
  withSearch("?mode=not-a-workspace", () => {
    assert.equal(readModeParam(), null);
  });
});

test("page deep links support supplemental primary and secondary pages", () => {
  withSearch("?mode=settings&split=terminal&splitSide=left", () => {
    assert.equal(readModeParam(), "settings");
    assert.equal(readSplitPageParam(), "terminal");
    assert.equal(readSplitSideParam(), "left");
  });
});

test("legacy Home deep links normalize before opening primary or split panes", () => {
  withSearch("?mode=home&split=home&splitSide=left", () => {
    assert.equal(readModeParam(), "chat");
    assert.equal(readSplitPageParam(), "chat");
    assert.equal(readSplitSideParam(), "left");
  });
});
