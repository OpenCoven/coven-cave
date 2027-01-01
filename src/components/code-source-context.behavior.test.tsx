import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { CodeSourceContext, type CodeSourceContextProps } from "./code-source-context";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

const onDismiss = vi.fn();
function show(props: Omit<CodeSourceContextProps, "onDismiss">) {
  act(() => { renderer = create(<CodeSourceContext {...props} onDismiss={onDismiss} />); });
  return textContent(renderer.toJSON());
}
const buttons = () => renderer.root.findAll((node) => node.type === "button");

test("it says which familiar, chat, message and lines the file came from", () => {
  const shown = show({
    origin: { familiar: " Nova ", sessionTitle: "Fix the parser", messageIndex: 4, selectionLabel: "lines 14–19" },
    path: "src/parse.ts",
  });
  expect(shown).toBe("from Nova · “Fix the parser”msg 4src/parse.ts · lines 14–19");
});

test.each([0, -1, null, undefined])("a message position of %s is not shown, and blank names fall back to the chat", (messageIndex) => {
  expect(show({ origin: { familiar: "  ", sessionTitle: " ", messageIndex }, path: null })).toBe("from chat");
});

test("there is a way back only when there is a chat to return to", () => {
  const onBack = vi.fn();
  show({ origin: { familiar: "Nova" }, onBack });
  const back = buttons().find((button) => textContent(button) === "Back to chat");
  act(() => back?.props.onClick());
  expect(onBack).toHaveBeenCalledOnce();
  expect(onDismiss).not.toHaveBeenCalled();

  act(() => renderer.update(<CodeSourceContext origin={{ familiar: "Nova" }} onDismiss={onDismiss} />));
  expect(buttons().map((button) => button.props["aria-label"])).toEqual(["Dismiss the source context"]);
  act(() => buttons()[0].props.onClick());
  expect(onDismiss).toHaveBeenCalledOnce();
});
