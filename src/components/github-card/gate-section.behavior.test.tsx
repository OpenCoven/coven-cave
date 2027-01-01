import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import { GateSection, type GateSectionProps } from "./gate-section";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

const blocked: GateSectionProps = {
  expanded: true, onToggle: () => {}, gateOk: false, checksLabel: "1/3 failing", reviewLabel: "changes requested",
  threadLabel: "2 open", threadNote: "2 open, first in app.ts", unresolvedCount: 2, failedChecks: 1, changesRequested: 1,
  canRerunChecks: true, checksBusy: false, threadBusy: false, onRerunFailedChecks: () => {}, onResolveFirstThread: () => {},
};
const clear: GateSectionProps = {
  ...blocked, gateOk: true, checksLabel: "no checks", reviewLabel: "", threadLabel: "none open", threadNote: "None open",
  unresolvedCount: 0, failedChecks: 0, changesRequested: 0, canRerunChecks: false,
};
const show = (props: GateSectionProps) => act(() => { renderer = create(<GateSection {...props} />); });
const panel = () => renderer.root.findAllByProps({ role: "group" }).filter((node) => node.type === "div");
const actions = () => panel()[0].findAllByType("button");

test("a closed gate still says what stands in the way", () => {
  const onToggle = vi.fn();
  show({ ...blocked, expanded: false, onToggle });
  expect(panel()).toHaveLength(0);
  for (const label of ["1/3 failing", "changes requested", "2 open"]) expect(textContent(renderer.toJSON())).toContain(label);
  act(() => renderer.root.findByType("button").props.onClick());
  expect(onToggle).toHaveBeenCalledOnce();
});

test("failing checks and open threads each have their own action", () => {
  const onRerunFailedChecks = vi.fn();
  const onResolveFirstThread = vi.fn();
  show({ ...blocked, onRerunFailedChecks, onResolveFirstThread });
  expect(textContent(panel()[0])).toContain("2 open, first in app.ts");
  const [rerun, resolve] = actions();
  expect([textContent(rerun), textContent(resolve)]).toEqual(["Re-run", "Resolve"]);
  act(() => rerun.props.onClick());
  expect([onRerunFailedChecks.mock.calls.length, onResolveFirstThread.mock.calls.length]).toEqual([1, 0]);
  act(() => resolve.props.onClick());
  expect(onResolveFirstThread).toHaveBeenCalledOnce();
});

test("only the action that is running waits", () => {
  const waiting = () => actions().map((button) => Boolean(button.props.disabled));
  show({ ...blocked, checksBusy: true });
  expect(waiting()).toEqual([true, false]);
  act(() => renderer.update(<GateSection {...blocked} threadBusy />));
  expect(waiting()).toEqual([false, true]);
});

test("a clear gate offers nothing to do and leaves out reviews nobody gave", () => {
  show(clear);
  expect(actions()).toHaveLength(0);
  expect(textContent(panel()[0])).toBe("Checksno checksThreadsNone open");
});
