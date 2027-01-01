import { createRef } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import { MergeSection, type MergeSectionProps } from "./merge-section";

vi.mock("@/lib/icon", () => ({ Icon: () => <svg /> }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

function show(over: Partial<MergeSectionProps> = {}) {
  const props: MergeSectionProps = {
    expanded: true, onToggle: vi.fn(), method: "squash", onSelectMethod: vi.fn(), baseRef: "main", commitSummary: "3 commits become 1",
    headRef: "fix/inbox", deleteBranch: true, onToggleDeleteBranch: vi.fn(), commitTitle: "Fix the inbox (#12)",
    arm: "", onArmChange: vi.fn(), armed: false, nudged: false, armRef: createRef(), ...over,
  };
  act(() => { renderer = create(<MergeSection {...props} />); });
  return props;
}
const words = () => textContent(renderer.toJSON());
const button = (name: string) => renderer.root.findAllByType("button").find((entry) => (entry.props["aria-label"] ?? textContent(entry)) === name);

test("closed, it still says how, where to, and what happens to the branch", () => {
  show({ expanded: false, method: "rebase", baseRef: "release" });
  expect(words()).toContain("rebase → release3 commits become 1delete branch");
  act(() => renderer.unmount());
  show({ expanded: false, deleteBranch: false });
  expect(words()).toContain("squash → main3 commits become 1keep branch");
});

test("the three ways to merge show which is chosen and report the one pressed", () => {
  const { onSelectMethod } = show({ method: "merge" });
  const ways = ["Squash", "Merge commit", "Rebase"].map(button);
  expect(ways.map((way) => way?.props["aria-pressed"])).toEqual([false, true, false]);
  ways.forEach((way) => act(() => way?.props.onClick()));
  expect(vi.mocked(onSelectMethod).mock.calls).toEqual([["squash"], ["merge"], ["rebase"]]);
});

test("deleting the branch is offered by name, and not when there is no branch to delete", () => {
  const { onToggleDeleteBranch } = show();
  const tidy = button("Delete fix/inbox after merging");
  expect(tidy?.props["aria-pressed"]).toBe(true);
  act(() => tidy?.props.onClick());
  expect(onToggleDeleteBranch).toHaveBeenCalledOnce();
  act(() => renderer.unmount());
  show({ headRef: null });
  expect(renderer.root.findAllByType("button").some((entry) => String(entry.props["aria-label"]).startsWith("Delete"))).toBe(false);
});

test("typing in the safety field only reports the words; the tick waits for the decision above", () => {
  const ticks = () => renderer.root.findAllByType("svg").length;
  const { onArmChange } = show({ arm: "merg" });
  const field = () => renderer.root.findByProps({ "aria-label": "Type merge to arm the merge button" });
  expect(field().props.value).toBe("merg");
  act(() => field().props.onChange({ target: { value: "merge" } }));
  expect(onArmChange).toHaveBeenCalledWith("merge");
  const before = ticks();
  act(() => renderer.unmount());
  show({ arm: "merge", armed: true });
  expect(ticks()).toBe(before + 1);
});
