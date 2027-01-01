import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { memoryStorage } from "../../tests/fixtures/memory-storage.ts";
import { ChatLinkContext, useChatLink } from "./chat-link-context";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => {
  act(() => renderer.unmount());
  vi.unstubAllGlobals();
});

function Link() {
  const open = useChatLink();
  return <button onClick={() => open("https://example.com/a")}>Open</button>;
}

const press = () => act(() => renderer.root.findByType("button").props.onClick());

function stubWindow() {
  const opened: string[] = [];
  vi.stubGlobal("window", {
    sessionStorage: memoryStorage(),
    location: { pathname: "/" },
    dispatchEvent: (event: CustomEvent<{ url: string }>) => opened.push(event.detail.url),
  });
  return opened;
}

test("a link outside a chat opens in the app's own browser", () => {
  const opened = stubWindow();
  act(() => { renderer = create(<Link />); });
  press();
  expect(opened).toEqual(["https://example.com/a"]);
});

test("a chat that handles its own links gets them instead", () => {
  const opened = stubWindow();
  const inChat = vi.fn();
  act(() => { renderer = create(<ChatLinkContext.Provider value={inChat}><Link /></ChatLinkContext.Provider>); });
  press();
  expect(inChat).toHaveBeenCalledExactlyOnceWith("https://example.com/a");
  expect(opened).toEqual([]);
});
