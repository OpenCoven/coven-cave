// A project with no chats yet (issue 7128): who will work here, what they may
// do, and the fix when a chat can't start.
import type { ComponentProps } from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/familiar-avatar", () => ({ FamiliarAvatar: ({ familiar }: { familiar: { id: string } }) => <i data-face={familiar.id} /> }));

import { ProjectFirstChat, type ChatStarter } from "./project-first-chat";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let renderer: ReactTestRenderer | null;
afterEach(() => { act(() => renderer?.unmount()); renderer = null; });

const starter = (id: string, name: string, canEdit = true): ChatStarter => ({
  familiar: { id, display_name: name, role: "Helper", color: "var(--accent-presence)", glyph: { kind: "icon", name: "ph:sparkle" }, archived: false },
  canEdit,
});
const render = (props: Partial<ComponentProps<typeof ProjectFirstChat>>) => {
  act(() => { renderer = create(<ProjectFirstChat starters={[]} blocked={null} onStart={() => {}} {...props} />); });
  return renderer!.root;
};
const buttons = (root: ReactTestInstance) => root.findAll((n) => n.type === "button");
const named = (root: ReactTestInstance, name: string) => buttons(root).find((b) => (b.props["aria-label"] ?? textContent(b).trim()) === name);

test("it names the familiar, what it may do here, and starts with it", () => {
  const onStart = vi.fn();
  const root = render({ starters: [starter("nova", "Nova"), starter("echo", "Echo", false)], onStart });
  expect(textContent(root)).toContain("Start the first chat");
  expect(textContent(root)).toContain("Nova can read and change this project\u2019s files.");
  act(() => named(root, "Chat with Nova")!.props.onClick());
  expect(onStart).toHaveBeenLastCalledWith("nova");
  act(() => named(root, "Chat with Echo instead, read only")!.props.onClick());
  expect(onStart).toHaveBeenLastCalledWith("echo");
});

test("read access is said plainly, and one familiar needs no second choice", () => {
  const root = render({ starters: [starter("echo", "Echo", false)] });
  expect(textContent(root)).toContain("Echo can read this project\u2019s files.");
  expect(buttons(root)).toHaveLength(1);
});

test("a blocked project offers the fix, and says why when the fix fails", async () => {
  const run = vi.fn(async () => "The folder no longer exists.");
  const root = render({ starters: [starter("nova", "Nova")], blocked: { reason: "Confirm this project\u2019s folder first.", label: "Confirm folder", run } });
  expect(textContent(root)).toContain("Confirm this project\u2019s folder first.");
  expect(named(root, "Chat with Nova")).toBeUndefined();
  await act(async () => named(root, "Confirm folder")!.props.onClick());
  expect(run).toHaveBeenCalledTimes(1);
  expect(textContent(root.findByProps({ role: "alert" }))).toBe("The folder no longer exists.");
});

test("a fix already on the page is only pointed to", () => {
  const root = render({ starters: [], blocked: { reason: "Confirm the folder above to start chatting." } });
  expect(buttons(root)).toHaveLength(0);
});
