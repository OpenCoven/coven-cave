import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { ChatSpeedResetNotice } from "./chat-speed-reset-notice";

const announce = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/live-region", () => ({ useAnnouncer: () => ({ announce }) }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const TEXT = "Sonnet has no fast mode, so this chat is back on Standard.";
const onClose = vi.fn();
let renderer: ReactTestRenderer;
beforeEach(() => vi.clearAllMocks());
afterEach(() => act(() => renderer.unmount()));

const show = (props: Partial<Parameters<typeof ChatSpeedResetNotice>[0]> = {}) =>
  act(() => { renderer = create(<ChatSpeedResetNotice text={TEXT} onClose={onClose} {...props} />); });
const buttons = () => renderer.root.findAllByType("button");

test("a speed change is shown and read out, and silence shows nothing", () => {
  show();
  expect(textContent(renderer.root.findByProps({ "aria-label": "Speed changed" }))).toContain(TEXT);
  expect(announce.mock.calls).toEqual([[TEXT]]);
  act(() => renderer.update(<ChatSpeedResetNotice text={null} onClose={onClose} />));
  expect(renderer.toJSON()).toBeNull();
  expect(announce).toHaveBeenCalledOnce();
});

test("where the model can't be changed, only keeping Standard is offered", () => {
  show();
  expect(buttons().map((button) => textContent(button))).toEqual(["Keep Standard"]);
  act(() => buttons()[0].props.onClick());
  expect(onClose).toHaveBeenCalledOnce();
});

test("the model menu opens from the pressed button, and waits while the chat is busy", () => {
  const onChangeModel = vi.fn();
  show({ onChangeModel });
  const [change] = buttons();
  act(() => change.props.onClick({ currentTarget: "the button" }));
  expect(onChangeModel).toHaveBeenCalledWith("the button");
  expect(onClose).not.toHaveBeenCalled();
  act(() => renderer.update(<ChatSpeedResetNotice text={TEXT} busy onChangeModel={onChangeModel} onClose={onClose} />));
  expect(buttons().map((button) => Boolean(button.props.disabled))).toEqual([true, false]);
});
