import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { memoryStorage, testWindow } from "../../tests/fixtures/memory-storage.ts";
import {
  parseStoredStringArray,
  readStoredObject,
  readStoredStringArray,
  readStoredValue,
  writeStoredValue,
} from "./local-json-storage.ts";

const useStorage = (localStorage: Storage) => {
  globalThis.window = testWindow({ localStorage });
};

afterEach(() => {
  Reflect.deleteProperty(globalThis, "window");
});

test("an emptied list stays apart from one that was never saved or is broken", () => {
  assert.deepEqual(parseStoredStringArray("[]"), []);
  for (const raw of [null, "", "[", "null", '"a"', '{"0":"a"}']) {
    assert.equal(parseStoredStringArray(raw), null, `${raw}`);
  }
});

test("a saved list keeps its text entries and drops the rest", () => {
  useStorage(memoryStorage(new Map([["order", '["b",null,3,{"id":"x"},"a"]'], ["broken", "[oops"]])));
  assert.deepEqual(readStoredStringArray("order"), ["b", "a"]);
  assert.deepEqual(readStoredStringArray("broken"), []);
  assert.deepEqual(readStoredStringArray("never-saved"), []);
});

test("only a saved object reads back as an object", () => {
  useStorage(memoryStorage(new Map([["ok", '{"nova":"#fff"}'], ["list", '["nova"]'], ["null", "null"], ["text", '"nova"'], ["broken", "{"]])));
  assert.deepEqual(readStoredObject<string>("ok"), { nova: "#fff" });
  for (const key of ["list", "null", "text", "broken", "never-saved"]) assert.equal(readStoredObject(key), null, key);
});

test("blocked or full storage reads as nothing saved and never throws on a write", () => {
  const refuse = () => { throw new DOMException("denied", "SecurityError"); };
  useStorage({ ...memoryStorage(), getItem: refuse, setItem: refuse });
  assert.equal(readStoredValue("size"), null);
  assert.doesNotThrow(() => writeStoredValue("size", 12));
});

test("on the server there is no storage to read or write", () => {
  assert.equal(readStoredValue("size"), null);
  assert.doesNotThrow(() => writeStoredValue("size", 12));
});

test("a number is saved as text and reads back", () => {
  useStorage(memoryStorage());
  writeStoredValue("size", 12);
  assert.equal(readStoredValue("size"), "12");
});
