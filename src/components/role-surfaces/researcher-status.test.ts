import assert from "node:assert/strict";
import test from "node:test";
import * as statusModule from "./researcher-status.ts";

test("research status projection contract exists", () => {
  assert.equal(typeof statusModule.researchEngineStatus, "function");
  // The running count comes from the Research package's one attention
  // classifier, published through role-surface state; the host keeps no
  // second status list (#6917).
  assert.equal("researchLiveRunCount" in statusModule, false);
});

test("host status reports daemon readiness with the Desk's running count in its words (#6917)", () => {
  assert.deepEqual(statusModule.researchEngineStatus(true, null), {
    label: "research engine ready",
    tone: "ok",
  });
  assert.deepEqual(statusModule.researchEngineStatus(true, 1), {
    label: "research engine ready · 1 running",
    tone: "ok",
  });
  assert.deepEqual(statusModule.researchEngineStatus(false, 2), {
    label: "Last known activity · 2 running at last sync",
    tone: "warn",
  });
  assert.deepEqual(statusModule.researchEngineStatus(false, 0), {
    label: "Last known activity · 0 running at last sync",
    tone: "warn",
  });
});
