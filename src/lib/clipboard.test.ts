import assert from "node:assert/strict";
import { copyText } from "./clipboard.ts";

const origNavigator = globalThis.navigator;
const origDocument = globalThis.document;

function restore() {
  if (origNavigator === undefined) Reflect.deleteProperty(globalThis, "navigator");
  else Object.defineProperty(globalThis, "navigator", { value: origNavigator, configurable: true });
  if (origDocument === undefined) Reflect.deleteProperty(globalThis, "document");
  else globalThis.document = origDocument;
}

function setNavigator(value: object) {
  // navigator is a getter-only global in Node; redefine it for the test.
  Object.defineProperty(globalThis, "navigator", { value, configurable: true });
}

function setDocument(document: object | undefined) {
  Object.assign(globalThis, { document });
}

// 1. Secure-context path: uses navigator.clipboard.writeText, returns true.
{
  let wrote: string | null = null;
  setNavigator({ clipboard: { writeText: async (t: string) => { wrote = t; } } });
  setDocument(undefined);
  const ok = await copyText("hello secure");
  assert.equal(ok, true, "secure path resolves true");
  assert.equal(wrote, "hello secure", "secure path writes via navigator.clipboard");
  restore();
}

// 2. Non-secure fallback: no navigator.clipboard → execCommand path, returns true.
{
  setNavigator({});
  let copiedValue: string | null = null;
  let appended = 0;
  let removed = 0;
  let focused: object | null = null;
  const copyButton = {
    isConnected: true,
    focus() { focused = copyButton; },
  };
  const fakeTextarea = {
    value: "",
    style: {},
    setAttribute() {},
    select() { focused = fakeTextarea; },
    setSelectionRange() {},
  };
  focused = copyButton;
  setDocument({
    createElement: () => fakeTextarea,
    body: { appendChild() { appended++; }, removeChild() { removed++; } },
    get activeElement() { return focused; },
    getSelection: () => ({ rangeCount: 0 }),
    execCommand: (cmd: string) => { if (cmd === "copy") { copiedValue = fakeTextarea.value; return true; } return false; },
  });
  const ok = await copyText("hello fallback");
  assert.equal(ok, true, "fallback resolves true when execCommand succeeds");
  assert.equal(copiedValue, "hello fallback", "fallback copies the text via a textarea");
  assert.equal(appended, 1, "fallback appends exactly one textarea");
  assert.equal(removed, 1, "fallback removes the textarea it added");
  assert.equal(focused, copyButton, "fallback restores focus to the triggering control");
  restore();
}

// 3. Fallback failure: execCommand returns false → copyText returns false.
{
  setNavigator({});
  setDocument({
    createElement: () => ({ value: "", style: {}, setAttribute() {}, select() {}, setSelectionRange() {} }),
    body: { appendChild() {}, removeChild() {} },
    getSelection: () => null,
    execCommand: () => false,
  });
  const ok = await copyText("nope");
  assert.equal(ok, false, "fallback resolves false when execCommand fails");
  restore();
}

// 4. Secure-context write rejects (e.g. permission) → falls back to execCommand.
{
  setNavigator({ clipboard: { writeText: async () => { throw new Error("denied"); } } });
  let fellBack = false;
  setDocument({
    createElement: () => ({ value: "", style: {}, setAttribute() {}, select() {}, setSelectionRange() {} }),
    body: { appendChild() {}, removeChild() {} },
    getSelection: () => null,
    execCommand: () => { fellBack = true; return true; },
  });
  const ok = await copyText("retry");
  assert.equal(ok, true, "a rejected secure write still succeeds via fallback");
  assert.equal(fellBack, true, "rejected secure write falls through to execCommand");
  restore();
}

// 5. A throwing legacy copy still removes its transient control and restores focus.
{
  setNavigator({});
  let focused: object | null = null;
  let removed = 0;
  const copyButton = {
    isConnected: true,
    focus() { focused = copyButton; },
  };
  const fakeTextarea = {
    value: "",
    style: {},
    setAttribute() {},
    select() { focused = fakeTextarea; },
    setSelectionRange() {},
  };
  focused = copyButton;
  setDocument({
    get activeElement() { return focused; },
    createElement: () => fakeTextarea,
    body: { appendChild() {}, removeChild() { removed++; } },
    getSelection: () => null,
    execCommand: () => { throw new Error("webview copy failed"); },
  });
  const ok = await copyText("throwing fallback");
  assert.equal(ok, false, "a throwing fallback reports failure");
  assert.equal(removed, 1, "a throwing fallback removes its transient textarea");
  assert.equal(focused, copyButton, "a throwing fallback restores the triggering control");
  restore();
}

console.log("clipboard.test.ts OK");
