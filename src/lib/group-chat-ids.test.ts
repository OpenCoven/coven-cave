import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { newId, nowIso } from "./group-chat-ids.ts";

afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
});

test("messages still get separate ids where the browser withholds randomUUID", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  assert.ok(original);
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: {} });
  try {
    const rolls = [0.25, 0.5];
    mock.method(Math, "random", () => rolls.shift() ?? 0);
    const first = newId();
    const second = newId();
    assert.match(first, /^id-\d+$/);
    assert.match(second, /^id-\d+$/);
    assert.notEqual(first, second);
  } finally {
    Object.defineProperty(globalThis, "crypto", original);
  }
});

test("a secure page gets a full random id", () => {
  assert.match(newId(), /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  assert.notEqual(newId(), newId());
});

test("message times are UTC, so they sort the same in every time zone", () => {
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-03-01T01:30:00+05:00") });
  assert.equal(nowIso(), "2026-02-28T20:30:00.000Z");
});
