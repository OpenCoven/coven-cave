import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { memoryStorage } from "../../tests/fixtures/memory-storage";
import { updateAppPreferences } from "./app-preferences";
import { emptyFlow } from "./flow/flow-doc";
import {
  OPEN_WORKFLOW_BUILDER_EVENT,
  readWorkflowBuilderEnabled,
  requestOpenWorkflowBuilder,
  setWorkflowBuilderEnabled,
  useWorkflowBuilderEnabled,
} from "./workflow-builder-pref";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer | null = null;

beforeEach(() => vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage: memoryStorage() })));
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

test("the builder stays hidden until it is turned on, and hides again when turned off", () => {
  const Entry = () => useWorkflowBuilderEnabled() ? createElement("button", null, "Build a workflow") : null;
  act(() => { renderer = create(createElement(Entry)); });
  expect(renderer!.toJSON()).toBeNull();

  act(() => setWorkflowBuilderEnabled(true));
  expect(renderer!.root.findByType("button").props.children).toBe("Build a workflow");

  act(() => setWorkflowBuilderEnabled(false));
  expect(renderer!.toJSON()).toBeNull();
});

test("changing another setting does not change the choice", () => {
  setWorkflowBuilderEnabled(true);
  updateAppPreferences({ general: { celebrations: false } });
  expect(readWorkflowBuilderEnabled()).toBe(true);
});

test("asking for the builder tells the window which workflow to open", () => {
  const opened: unknown[] = [];
  window.addEventListener(OPEN_WORKFLOW_BUILDER_EVENT, (event) => opened.push((event as CustomEvent).detail));
  const flow = emptyFlow("flow-1", "Nightly", "2026-01-01T00:00:00.000Z");
  requestOpenWorkflowBuilder(flow);
  requestOpenWorkflowBuilder();
  expect(opened).toEqual([flow, null]);

  vi.unstubAllGlobals();
  expect(() => requestOpenWorkflowBuilder(flow)).not.toThrow();
});
