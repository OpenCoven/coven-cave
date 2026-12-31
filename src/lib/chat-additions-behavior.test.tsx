// @ts-nocheck
import { createElement } from "react";
import { act, create } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { sendToChat, useChatAdditions } from "./chat-additions";
import { requestAgentsNewChat } from "./agents-new-chat";

vi.mock("@/lib/agents-new-chat", () => ({ requestAgentsNewChat: vi.fn(() => ({ ok: true, destination: "workspace" })) }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const picture = new File(["image"], "page.jpg", { type: "image/jpeg" });
const box = (over = {}) => ({ current: { disabled: false, getClientRects: () => [{}], ...over } });
let open = [];
function Chat(props) { useChatAdditions({ enabled: true, ...props }); return null; }
async function chat(over = {}) {
  const props = { inputRef: box(), addText: vi.fn(), addFiles: vi.fn(), ...over };
  await act(async () => { open.push(create(createElement(Chat, props))); });
  await act(async () => { await new Promise((done) => setTimeout(done, 5)); });
  return props;
}
beforeEach(() => { vi.stubGlobal("window", Object.assign(new EventTarget(), { setTimeout, clearTimeout })); vi.mocked(requestAgentsNewChat).mockClear(); });
afterEach(async () => { for (const each of open) await act(async () => each.unmount()); open = []; vi.unstubAllGlobals(); });

test("the chat on screen takes the text and picture, and no new chat opens", async () => {
  const { addText, addFiles } = await chat();
  expect(sendToChat({ text: "About this page", files: [picture] })).toEqual({ ok: true, chat: "open" });
  expect(addText).toHaveBeenCalledExactlyOnceWith("About this page");
  expect(addFiles).toHaveBeenCalledExactlyOnceWith([picture]);
  expect(requestAgentsNewChat).not.toHaveBeenCalled();
});

test("with two chats side by side, only one takes it", async () => {
  const first = await chat();
  const second = await chat();
  sendToChat({ text: "Once" });
  expect(first.addText.mock.calls.length + second.addText.mock.calls.length).toBe(1);
});

test.each([
  ["hidden", { inputRef: box({ getClientRects: () => [] }) }],
  ["locked", { inputRef: box({ disabled: true }) }],
  ["offline", { enabled: false }],
])("a %s chat takes nothing, and a new chat opens with an editable draft", async (_, over) => {
  const { addText } = await chat(over);
  expect(sendToChat({ text: "About this page" })).toEqual({ ok: true, chat: "new" });
  expect(addText).not.toHaveBeenCalled();
  expect(requestAgentsNewChat).toHaveBeenCalledExactlyOnceWith({ initialDraft: "About this page" });
});

test("a picture follows its own draft into the new chat, once", async () => {
  sendToChat({ text: "About this page", files: [picture] });
  const other = await chat({ initialDraft: "Something else" });
  expect(other.addFiles).not.toHaveBeenCalled();
  const started = await chat({ initialDraft: "About this page" });
  expect(started.addFiles).toHaveBeenCalledExactlyOnceWith([picture]);
  const again = await chat({ initialDraft: "About this page" });
  expect(again.addFiles).not.toHaveBeenCalled();
});

test("a picture is dropped when the new chat could not open", async () => {
  vi.mocked(requestAgentsNewChat).mockReturnValueOnce({ ok: false, error: "Chat is still loading. Try again." });
  expect(sendToChat({ text: "About this page", files: [picture] })).toEqual({ ok: false, error: "Chat is still loading. Try again." });
  const later = await chat({ initialDraft: "About this page" });
  expect(later.addFiles).not.toHaveBeenCalled();
});
