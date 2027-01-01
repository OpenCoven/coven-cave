import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";

import { testWindow } from "../../tests/fixtures/memory-storage.ts";
import {
  consumeSummonPending,
  hasSummonPending,
  requestSummonFamiliar,
  SUMMON_FAMILIAR_EVENT,
} from "./summon-events.ts";

const realWindow = globalThis.window;
let target: EventTarget;

beforeEach(() => {
  target = new EventTarget();
  globalThis.window = testWindow({ dispatchEvent: (event: Event) => target.dispatchEvent(event) });
});
afterEach(() => { globalThis.window = realWindow; });

test("a Familiars page that opens after the request still finds it, once", () => {
  assert.equal(hasSummonPending(), false);
  requestSummonFamiliar();
  assert.equal(hasSummonPending(), true);
  assert.equal(consumeSummonPending(), true);
  assert.equal(consumeSummonPending(), false);
  assert.equal(hasSummonPending(), false);
});

test("the request is already waiting when the page changes, and an open page hears it next", () => {
  const heard: unknown[] = [];
  target.addEventListener("cave:navigate-mode", (event) =>
    heard.push([(event as CustomEvent).detail.mode, hasSummonPending()]));
  target.addEventListener(SUMMON_FAMILIAR_EVENT, () => heard.push("summon"));
  requestSummonFamiliar();
  assert.deepEqual(heard, [["agents", true], "summon"]);
});

test("nothing is pending, and nothing breaks, on the server", () => {
  globalThis.window = realWindow;
  assert.doesNotThrow(requestSummonFamiliar);
  assert.equal(hasSummonPending(), false);
  assert.equal(consumeSummonPending(), false);
});
