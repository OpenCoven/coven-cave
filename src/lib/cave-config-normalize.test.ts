import assert from "node:assert/strict";
import { test } from "node:test";
import {
  normalizeFamiliarOmnigent,
  normalizeMultiHostConfig,
  normalizeOmnigentConfig,
  normalizeRemoteHosts,
  normalizeTravelState,
} from "./cave-config-normalize.ts";

test("remote hosts drop unsafe, incomplete and repeated entries", () => {
  assert.deepEqual(normalizeRemoteHosts([
    { host: " build-box ", cwd: " /work ", command: "coven" },
    { host: "build-box", cwd: "/other" },
    { host: "gpu", cwd: "/work", command: "/opt/coven" },
    { host: "box; rm -rf /", cwd: "/work" },
    { host: "no-folder", cwd: " " },
  ]), [
    { host: "build-box", cwd: "/work" },
    { host: "gpu", cwd: "/work", command: "/opt/coven" },
  ]);
  // @ts-expect-error a hand-edited config file can hold anything
  assert.deepEqual(normalizeRemoteHosts([null, "box"]), []);
  // @ts-expect-error a hand-edited config file can hold anything
  assert.deepEqual(normalizeRemoteHosts("box"), []);
});

test("an unknown hub mode means this machine, and worker addresses are kept once", () => {
  assert.deepEqual(normalizeMultiHostConfig({
    // @ts-expect-error a newer or hand-edited config can name another mode
    mode: "cluster",
    hubUrl: " http://hub:8787 ",
    executorUrls: [" http://a ", "http://a", "", "http://b"],
  }), { mode: "local", hubUrl: "http://hub:8787", executorUrls: ["http://a", "http://b"] });
});

test("a pasted fleet address is cut back to its server", () => {
  const baseUrl = (value: string) => normalizeOmnigentConfig({ baseUrl: value }).baseUrl;
  assert.equal(baseUrl(" https://fleet.test/runs/1?tab=log "), "https://fleet.test");
  assert.equal(baseUrl("fleet.test:8443/"), "https://fleet.test:8443");
  assert.equal(baseUrl("http://localhost:9000///"), "http://localhost:9000");
  assert.equal(baseUrl("not a url"), "not a url");
  assert.equal(baseUrl(""), "");
});

test("a familiar with only blank fleet settings has none", () => {
  assert.equal(normalizeFamiliarOmnigent({ agentId: " ", hostId: "" }), undefined);
  assert.deepEqual(normalizeFamiliarOmnigent({ agentId: " a1 ", workspace: "" }), { agentId: "a1" });
});

test("waiting offline work survives a reload, and broken entries do not", () => {
  const item = { id: "q1", kind: "job", summary: "Nightly", createdAt: "2026-06-30T10:00:00.000Z", status: "failed", payload: { a: 1 }, lastError: "hub down" } as const;
  const state = normalizeTravelState({
    hubUnreachableSince: "yesterday-ish",
    lastHubReachableAt: "2026-06-30T09:00:00.000Z",
    // @ts-expect-error a saved state must never widen who can connect
    localBindHost: "0.0.0.0",
    offlineQueue: [
      item,
      { ...item, id: " " },
      { ...item, id: "q2", createdAt: "soon" },
      // @ts-expect-error a newer version can save a kind and status this one doesn't know
      { ...item, id: "q3", kind: "flow", status: "paused", lastError: " " },
    ],
  });
  assert.equal(state.hubUnreachableSince, null);
  assert.equal(state.lastHubReachableAt, "2026-06-30T09:00:00.000Z");
  assert.equal(state.localBindHost, "127.0.0.1");
  assert.deepEqual(state.offlineQueue, [
    item,
    { ...item, id: "q3", kind: "chat", status: "pending", lastError: undefined },
  ]);
});
