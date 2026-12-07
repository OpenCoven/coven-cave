import assert from "node:assert/strict";
import test from "node:test";

import { shouldAutoOpenOnboardingBootstrap } from "./onboarding-gate.ts";

test("bootstrap auto-opens when setup is needed or an interrupted setup was confirmed", () => {
  assert.equal(shouldAutoOpenOnboardingBootstrap({ needsSetup: true, confirmed: false }), true);
  assert.equal(shouldAutoOpenOnboardingBootstrap({ needsSetup: false, confirmed: true }), true);
  assert.equal(shouldAutoOpenOnboardingBootstrap({ needsSetup: false, confirmed: false }), false);
  assert.equal(shouldAutoOpenOnboardingBootstrap({}), false);
});

test("completed bootstrap stays closed even when old flags request setup", () => {
  assert.equal(shouldAutoOpenOnboardingBootstrap({
    complete: true,
    needsSetup: true,
    confirmed: true,
  }), false);
});
