import type { ComponentProps } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import type { ChatModelState } from "@/lib/chat-model-state";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { ChatModelReplacedNotice } from "./chat-model-replaced-notice";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

const replaced: ChatModelState = {
  familiarId: "nova", harness: "codex", runtime: null, effectiveModel: "gpt-5.5", source: "session",
  familiarDefaultModel: null, applicationState: "saved", replacedModel: { model: "claude-opus-4-8" },
};

function show(over: Partial<ComponentProps<typeof ChatModelReplacedNotice>> = {}) {
  const calls = { onChangeModel: vi.fn(), onClosed: vi.fn() };
  act(() => {
    renderer = create(
      <ChatModelReplacedNotice state={replaced} models={[{ id: "gpt-5.5", label: "House model" }]} busy={false} {...calls} {...over} />,
    );
  });
  return calls;
}
const button = (label: string) => renderer.root.findAllByType("button").filter((node) => textContent(node) === label)[0];

test("nothing is said while the saved model still runs", () => {
  show({ state: { ...replaced, replacedModel: undefined } });
  expect(renderer.toJSON()).toBeNull();
});

test("keeping the model saves it, closes the notice, and hands focus back", () => {
  const onKeep = vi.fn();
  const { onClosed, onChangeModel } = show({ onKeep });
  expect(textContent(renderer.root.findByProps({ role: "status" }))).toContain("this chat now uses House model");
  act(() => button("Keep this model").props.onClick());
  expect(onKeep).toHaveBeenCalledOnce();
  expect(onClosed).toHaveBeenCalledOnce();
  expect(onChangeModel).not.toHaveBeenCalled();
  expect(renderer.toJSON()).toBeNull();
});

test("where the model can't be saved, the notice only offers to be dismissed", () => {
  const { onClosed } = show();
  expect(button("Keep this model")).toBeUndefined();
  act(() => button("Dismiss").props.onClick());
  expect(onClosed).toHaveBeenCalledOnce();
  expect(renderer.toJSON()).toBeNull();
});

test("changing the model opens the chooser from the pressed button and leaves the notice up", () => {
  const { onChangeModel, onClosed } = show();
  const pressed = { focus() {} };
  act(() => button("Change model").props.onClick({ currentTarget: pressed }));
  expect(onChangeModel).toHaveBeenCalledExactlyOnceWith(pressed);
  expect(onClosed).not.toHaveBeenCalled();
  expect(button("Change model")).toBeDefined();
});

test("neither choice can be made while the chat is busy", () => {
  show({ busy: true, onKeep: () => {} });
  expect(renderer.root.findAllByType("button").map((node) => node.props.disabled)).toEqual([true, true]);
});
