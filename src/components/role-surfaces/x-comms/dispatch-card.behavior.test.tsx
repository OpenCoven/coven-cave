import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { textContent } from "../../../../tests/fixtures/react-rendered-text.ts";
import { DispatchCard } from "./dispatch-card";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

const toggle = vi.fn();
const card = (open: boolean, headAction?: React.ReactNode) => (
  <DispatchCard id="queue" title="Queue" subtitle="3 posts wait" iconName="ph:clock" open={open} onToggle={toggle} headAction={headAction}>
    <p>Post one</p>
  </DispatchCard>
);
const trigger = () => renderer.root.findAllByType("button")[0];

test("a closed card shows its summary but not its contents", () => {
  act(() => { renderer = create(card(false)); });
  expect(trigger().props["aria-label"]).toBe("Expand Queue");
  expect(textContent(renderer.toJSON())).toContain("3 posts wait");
  expect(renderer.root.findAllByType("p")).toHaveLength(0);
  expect(trigger().props["aria-controls"]).toBeUndefined();
  act(() => trigger().props.onClick({}));
  expect(toggle).toHaveBeenCalledOnce();
});

test("an open card's button points at the contents and the summary it describes", () => {
  act(() => { renderer = create(card(true)); });
  expect(trigger().props["aria-label"]).toBe("Collapse Queue");
  const named = (id: string) => textContent(renderer.root.find((node) => typeof node.type === "string" && node.props.id === id));
  expect(named(trigger().props["aria-controls"])).toBe("Post one");
  expect(named(trigger().props["aria-describedby"])).toBe("3 posts wait");
});

test("a card's own action is a separate button, so pressing it does not fold the card", () => {
  toggle.mockClear();
  const refresh = vi.fn();
  act(() => { renderer = create(card(true, <button onClick={refresh}>Refresh</button>)); });
  expect(trigger().findAllByType("button")).toHaveLength(1);
  act(() => renderer.root.findAllByType("button")[1].props.onClick());
  expect(refresh).toHaveBeenCalledOnce();
  expect(toggle).not.toHaveBeenCalled();
});
