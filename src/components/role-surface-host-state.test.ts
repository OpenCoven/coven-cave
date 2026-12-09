// @ts-nocheck
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { act, create } from "react-test-renderer";

import { RoleSurfaceHost } from "./role-surface-host.tsx";
import { clearRoleSurfacesForTest, registerRoleSurface } from "../lib/role-surfaces.ts";
import { clearRoleSurfaceStateForTest, readRoleSurfaceState, useRoleSurfaceState } from "../lib/role-surface-state.ts";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

test("a child state patch refreshes host status without a context-owner rerender", async () => {
  clearRoleSurfacesForTest();
  clearRoleSurfaceStateForTest();

  const familiarId = "reactive-familiar";
  const surfaceId = "reactive-room";
  let patchChildState = null;
  let contextOwnerRenders = 0;
  const storage = new Map();
  const originalWindow = globalThis.window;
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => void storage.set(key, value),
      removeItem: (key) => void storage.delete(key),
    },
  };

  function ChildRoom() {
    const [, patch] = useRoleSurfaceState(familiarId, surfaceId, { liveRuns: 0 });
    patchChildState = patch;
    return createElement("child-room");
  }

  const surface = {
    id: surfaceId,
    role: "researcher",
    title: "Reactive room",
    iconName: "ph:detective",
    description: "Reactive contribution test",
    priority: 1,
    shouldDisplay: () => true,
    getContributions() {
      const state = readRoleSurfaceState(familiarId, surfaceId);
      const liveRuns = state?.liveRuns ?? 0;
      return {
        statusIndicators: [{
          id: "reactive.status",
          label: `${liveRuns} run${liveRuns === 1 ? "" : "s"} live`,
          tone: liveRuns > 0 ? "busy" : "muted",
        }],
      };
    },
    render: () => createElement(ChildRoom),
  };
  const unregister = registerRoleSurface(surface);
  const context = {
    activeFamiliar: { id: familiarId, display_name: "Reactive", role: "Researcher" },
    activePerson: null,
    currentThread: null,
    runtimeState: { daemonRunning: true, sessions: [], activeSessionId: null },
    memory: { listEntries: async () => [], readFile: async () => null },
    tools: { listTools: async () => [] },
    plugins: { listPlugins: async () => [] },
    openUrl() {},
    openSession() {},
    focusCard() {},
    refreshTasks() {},
  };

  function ContextOwner() {
    contextOwnerRenders += 1;
    return createElement(RoleSurfaceHost, {
      surfaceId,
      context,
      visibleSurfaces: [surface],
      rolesLoaded: true,
      onLeave() {},
    });
  }

  let renderer = null;
  try {
    await act(async () => {
      renderer = create(createElement(ContextOwner));
    });
    const hostStatus = () => renderer.root.findByProps({ className: "role-surface-status" });
    assert.equal(hostStatus().props["aria-label"], "0 runs live");
    assert.equal(contextOwnerRenders, 1);

    await act(async () => {
      patchChildState({ liveRuns: 2 });
    });

    assert.equal(hostStatus().props["aria-label"], "2 runs live");
    assert.equal(
      contextOwnerRenders,
      1,
      "the external store should update the host contribution directly, not depend on a shell context rerender",
    );
  } finally {
    await act(async () => renderer?.unmount());
    unregister();
    clearRoleSurfacesForTest();
    clearRoleSurfaceStateForTest();
    globalThis.window = originalWindow;
  }
});
