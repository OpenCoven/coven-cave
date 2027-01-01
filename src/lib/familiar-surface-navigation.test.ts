import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { testWindow } from "../../tests/fixtures/memory-storage.ts";
import { navigateFamiliarSurface } from "./familiar-surface-navigation.ts";

const realWindow = globalThis.window;
afterEach(() => { globalThis.window = realWindow; });

test("the shell is asked to open the surface the button names", () => {
  const target = new EventTarget();
  const opened: unknown[] = [];
  target.addEventListener("cave:navigate-mode", (event) => opened.push((event as CustomEvent).detail));
  globalThis.window = testWindow({ dispatchEvent: (event: Event) => target.dispatchEvent(event) });

  navigateFamiliarSurface("roles");
  navigateFamiliarSurface("marketplace");

  assert.deepEqual(opened, [{ mode: "roles" }, { mode: "marketplace" }]);
});

test("asking while rendering on the server does nothing", () => {
  assert.doesNotThrow(() => navigateFamiliarSurface("capabilities"));
});
