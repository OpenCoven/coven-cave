import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { LiveRunView } from "@/lib/automations/live-run";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import { LiveRunCard } from "./live-run-card";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const running: LiveRunView = {
  runId: "run-1", automationId: "digest", name: "Morning digest", phase: "running", elapsedMs: 64_000,
  headline: "Running…", summary: null, settled: false,
};
const finished: LiveRunView = { ...running, phase: "succeeded", headline: "Finished in 1m 04s", summary: "Wrote 3 files", settled: true };

let renderer: ReactTestRenderer;
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
});

const show = (view: LiveRunView, onOpenCron?: () => void, onDismiss = () => {}) =>
  act(() => { renderer = create(<LiveRunCard view={view} onDismiss={onDismiss} onOpenCron={onOpenCron} />); });

test("the card names the run, how long it has taken and what it left behind", () => {
  show(finished);
  const shown = textContent(renderer.toJSON());
  for (const part of ["Morning digest", "1m 04s", "Finished in 1m 04s", "Wrote 3 files"]) expect(shown).toContain(part);
});

test("the clock stops once the run is over, or the card is gone", () => {
  show(running);
  expect(vi.getTimerCount()).toBe(1);
  act(() => renderer.update(<LiveRunCard view={finished} onDismiss={() => {}} />));
  expect(vi.getTimerCount()).toBe(0);
  act(() => renderer.update(<LiveRunCard view={running} onDismiss={() => {}} />));
  act(() => renderer.unmount());
  expect(vi.getTimerCount()).toBe(0);
});

test("details open the routine where there is one to open, and dismissing is separate", () => {
  const onOpenCron = vi.fn();
  const onDismiss = vi.fn();
  show(finished, onOpenCron, onDismiss);
  const [details, dismiss] = renderer.root.findAllByType("button");
  act(() => details.props.onClick());
  expect([onOpenCron.mock.calls.length, onDismiss.mock.calls.length]).toEqual([1, 0]);
  expect(dismiss.props["aria-label"]).toBe("Dismiss run card for Morning digest");
  act(() => dismiss.props.onClick());
  expect(onDismiss).toHaveBeenCalledOnce();
  act(() => renderer.update(<LiveRunCard view={finished} onDismiss={onDismiss} />));
  expect(renderer.root.findAllByType("button")).toHaveLength(1);
});

test("the time of a running run moves on every second, and a new reading corrects it", () => {
  const time = () => textContent(renderer.root.findByProps({ className: "live-run-card__elapsed" }));
  show({ ...running, elapsedMs: 40_000 });
  act(() => { vi.advanceTimersByTime(2000); });
  expect(time()).toBe("42s");
  act(() => renderer.update(<LiveRunCard view={{ ...running, elapsedMs: 50_000 }} onDismiss={() => {}} />));
  expect(time()).toBe("50s");
  act(() => renderer.update(<LiveRunCard view={finished} onDismiss={() => {}} />));
  act(() => { vi.advanceTimersByTime(5000); });
  expect(time()).toBe("1m 04s");
});

test("a screen reader can reach the buttons, but does not hear the run a second time", () => {
  show(finished, () => {});
  const hidden = (node: ReactTestInstance | null): boolean => node !== null && (Boolean(node.props["aria-hidden"]) || hidden(node.parent));
  expect(renderer.root.findAllByType("button").map(hidden)).toEqual([false, false]);
  for (const part of ["mark", "body"]) expect(hidden(renderer.root.findByProps({ className: `live-run-card__${part}` }))).toBe(true);
});
