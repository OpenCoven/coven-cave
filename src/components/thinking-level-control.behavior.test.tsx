// @ts-nocheck — react-test-renderer has no declarations in this repository.
import { act, create } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import {
  ThinkingLevelControl,
  ThinkingMeter,
  thinkingStopForKey,
  thinkingStops,
} from "./thinking-level-control";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let renderer;
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

// Claude Code 2.1.346's Opus 5.5 levels, as the model-state route reports them.
const claude = {
  family: "reasoning",
  label: "Reasoning",
  delivery: "runtime-cli",
  parameter: "CLAUDE_CODE_EFFORT_LEVEL",
  values: ["low", "medium", "high", "xhigh", "max"].map((value) => ({
    value, label: { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" }[value],
  })),
  validation: {},
};

function render(props) {
  const change = vi.fn();
  act(() => {
    renderer = create(<ThinkingLevelControl capability={claude} value={undefined} onChange={change} deliveryNote="Applied by the runtime" {...props} />);
  });
  const slider = () => renderer.root.find((node) => node.props.role === "slider");
  return { change, slider };
}

test("stops are Auto plus exactly the reported levels, in scale order", () => {
  expect(thinkingStops({ ...claude, values: [...claude.values].reverse() })).toEqual(["", "low", "medium", "high", "xhigh", "max"]);
  const { slider } = render();
  expect(slider().props["aria-valuemin"]).toBe(0);
  expect(slider().props["aria-valuemax"]).toBe(5);
  expect(slider().props["aria-valuenow"]).toBe(0);
  expect(slider().props["aria-valuetext"]).toBe("Auto, the model's own default");
});

test("the spoken value names the level and what it changes", () => {
  const { slider } = render({ value: "xhigh" });
  expect(slider().props["aria-valuenow"]).toBe(4);
  expect(slider().props["aria-valuetext"]).toBe("Extra high, deeper reasoning, slower replies");
  const note = renderer.root.find((node) => node.type === "p");
  expect(note.children.join("")).toContain("Deeper reasoning, slower replies");
});

test("arrow, page, Home and End keys step through the stops and Auto clears", () => {
  const { change, slider } = render({ value: "medium" });
  const press = (key) => {
    const event = { key, preventDefault: vi.fn() };
    act(() => slider().props.onKeyDown(event));
    return event;
  };
  expect(press("ArrowRight").preventDefault).toHaveBeenCalled();
  expect(change).toHaveBeenLastCalledWith("high");
  press("ArrowLeft");
  expect(change).toHaveBeenLastCalledWith("low");
  press("End");
  expect(change).toHaveBeenLastCalledWith("max");
  press("Home");
  expect(change).toHaveBeenLastCalledWith(null);
  const calls = change.mock.calls.length;
  expect(press("Tab").preventDefault).not.toHaveBeenCalled();
  expect(change.mock.calls.length).toBe(calls);
  expect(thinkingStopForKey("PageUp", 1, 6)).toBe(3);
  expect(thinkingStopForKey("PageDown", 1, 6)).toBe(0);
});

test("Enter commits and a disabled control ignores keys", () => {
  const commit = vi.fn();
  const { change, slider } = render({ value: "low", onCommit: commit });
  act(() => slider().props.onKeyDown({ key: "Enter", preventDefault: vi.fn() }));
  expect(commit).toHaveBeenCalledTimes(1);
  act(() => renderer.update(<ThinkingLevelControl capability={claude} value="low" onChange={change} deliveryNote="x" disabled />));
  act(() => slider().props.onKeyDown({ key: "ArrowRight", preventDefault: vi.fn() }));
  expect(change).not.toHaveBeenCalled();
  expect(slider().props.tabIndex).toBe(-1);
});

test("pressing and dragging across the track picks the stop under the pointer", () => {
  const change = vi.fn();
  const target = { setPointerCapture: vi.fn(), releasePointerCapture: vi.fn(), focus: vi.fn() };
  // The track measures itself; give its ref a 600px-wide box (six stops).
  const box = { getBoundingClientRect: () => ({ left: 0, width: 600 }), focus: vi.fn() };
  act(() => {
    renderer = create(
      <ThinkingLevelControl capability={claude} value={undefined} onChange={change} deliveryNote="x" />,
      { createNodeMock: () => box },
    );
  });
  const live = renderer.root.find((n) => n.props.role === "slider");
  act(() => live.props.onPointerDown({ button: 0, clientX: 450, pointerId: 1, currentTarget: target }));
  expect(change).toHaveBeenLastCalledWith("xhigh");
  act(() => live.props.onPointerMove({ clientX: 590, currentTarget: target }));
  expect(change).toHaveBeenLastCalledWith("max");
  act(() => live.props.onPointerUp({ pointerId: 1, currentTarget: target }));
  act(() => live.props.onPointerMove({ clientX: 120, currentTarget: target }));
  expect(change).not.toHaveBeenLastCalledWith("low");
  expect(target.setPointerCapture).toHaveBeenCalledWith(1);
});

test("the chip meter lights in proportion to the level, none at Auto", () => {
  const lit = (value) => {
    let meter;
    act(() => { meter = create(<ThinkingMeter capability={claude} value={value} />); });
    const count = meter.root.findAll((node) => node.props["data-lit"] === "").length;
    act(() => meter.unmount());
    return count;
  };
  expect(lit(undefined)).toBe(0);
  expect(lit("low")).toBe(1);
  expect(lit("high")).toBe(2);
  expect(lit("max")).toBe(3);
});
