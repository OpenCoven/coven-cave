import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { textContent } from "../../../../tests/fixtures/react-rendered-text";
import { ToolChips } from "./ToolChips";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let renderer: ReactTestRenderer;
beforeEach(() => {
  vi.useFakeTimers();
  act(() => { renderer = create(<ToolChips />); });
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
});

const steps = (count: number) => { for (let i = 0; i < count; i += 1) act(() => vi.advanceTimersByTime(700)); };
const toggles = () => renderer.root.findAll((node) => node.type === "button" && node.props["aria-expanded"] !== undefined);
const open = () => toggles().map((button) => button.props["aria-expanded"]);

test("tool calls appear one at a time, then the changed files, and then it stops", () => {
  expect(toggles()).toHaveLength(1);
  steps(1);
  expect(toggles()).toHaveLength(2);
  steps(3);
  expect(toggles()).toHaveLength(5);
  expect(textContent(renderer.toJSON())).not.toContain("flavors.css");
  steps(1);
  expect(textContent(renderer.toJSON())).toContain("flavors.css+13ChurnSchedule.tsx+74−41");
  expect(vi.getTimerCount()).toBe(0);
});

test("each row opens and closes on its own", () => {
  steps(5);
  act(() => toggles()[1].props.onClick());
  act(() => toggles()[3].props.onClick());
  expect(open()).toEqual([true, true, false, true, false]);
  act(() => toggles()[1].props.onClick());
  expect(open()).toEqual([true, false, false, true, false]);
});
