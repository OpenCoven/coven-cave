import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { CronPromptBar } from "./cron-prompt-bar";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const onApply = vi.fn();
let renderer: ReactTestRenderer;
beforeEach(() => onApply.mockReset());
afterEach(() => act(() => renderer.unmount()));

const show = (disabled = false) => act(() => { renderer = create(<CronPromptBar onApply={onApply} disabled={disabled} />); });
const field = () => renderer.root.findByType("input");
const button = () => renderer.root.findByType("button");
const feedback = () => textContent(renderer.root.findByProps({ role: "status" }));
const type = (value: string) => act(() => field().props.onChange({ target: { value } }));
const enter = () => act(() => field().props.onKeyDown({ key: "Enter", preventDefault() {} }));

test("a sentence fills the form, says what changed and clears the box for the next one", () => {
  show();
  type("  every weekday at 9am  ");
  act(() => button().props.onClick({}));
  expect(onApply).toHaveBeenCalledOnce();
  expect(onApply.mock.calls[0][0].applied).toContain("schedule");
  expect(feedback()).toBe("Updated schedule — review below, then save.");
  expect(field().props.value).toBe("");
});

test("words it cannot use change nothing, stay in the box, and the hint goes on the next edit", () => {
  show();
  type("??");
  enter();
  expect(onApply).not.toHaveBeenCalled();
  expect(feedback()).toContain("Nothing actionable found");
  expect(field().props.value).toBe("??");
  type("??!");
  expect(feedback()).toBe("");
});

test("Enter applies inside the form without submitting it, and does nothing when empty", () => {
  show();
  enter();
  type("   ");
  enter();
  expect(feedback()).toBe("");
  expect(button().props.disabled).toBe(true);
  type("0 9 * * 1-5");
  const preventDefault = vi.fn();
  act(() => field().props.onKeyDown({ key: "a", preventDefault }));
  expect(onApply).not.toHaveBeenCalled();
  act(() => field().props.onKeyDown({ key: "Enter", preventDefault }));
  expect(preventDefault).toHaveBeenCalledOnce();
  expect(onApply).toHaveBeenCalledOnce();
});

test("while the form is saving nothing can be typed or applied", () => {
  show(true);
  expect(field().props.disabled).toBe(true);
  type("every day at 9am");
  expect(button().props.disabled).toBe(true);
});
