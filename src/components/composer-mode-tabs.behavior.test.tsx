import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { ComposerModeTabs } from "./composer-mode-tabs";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

const change = vi.fn();
function show(props: Partial<Parameters<typeof ComposerModeTabs>[0]> = {}) {
  act(() => { renderer = create(<ComposerModeTabs value="chat" onChange={change} idPrefix="home" panelId="message-box" {...props} />); });
  return renderer.root.findAll((node) => node.type === "button" && node.props.role === "tab");
}
const off = (tabs: ReturnType<typeof show>) => tabs.filter((tab) => tab.props["aria-disabled"]).map(textContent);

test("Chat, Task and Plan all change the one message box", () => {
  const tabs = show();
  expect(tabs.map(textContent)).toEqual(["Chat", "Task", "Plan"]);
  expect(tabs.map((tab) => tab.props["aria-controls"])).toEqual(["message-box", "message-box", "message-box"]);
  act(() => tabs[2].props.onClick({ nativeEvent: {} }));
  expect(change).toHaveBeenCalledExactlyOnceWith("plan");
});

test("a mode that is not available is off while the others stay on", () => {
  expect(off(show())).toEqual([]);
  act(() => renderer.unmount());
  expect(off(show({ disableTask: true }))).toEqual(["Task"]);
  act(() => renderer.unmount());
  expect(off(show({ disablePlan: true }))).toEqual(["Plan"]);
  act(() => renderer.unmount());
  expect(off(show({ disabled: true }))).toEqual(["Chat", "Task", "Plan"]);
});
