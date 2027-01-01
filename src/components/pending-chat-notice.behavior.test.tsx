import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { PENDING_CHAT_NEEDS_FAMILIAR, PendingChatNotice, pendingChatCarriesWork } from "./pending-chat-notice";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/familiar-avatar", () => ({ FamiliarAvatar: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

const familiar = (id: string, display_name: string): ResolvedFamiliar => ({ id, display_name, role: "Helper", color: "red", glyph: { kind: "icon", name: "ph:cat" }, archived: false });
const actions = { onRetry: vi.fn(), onUseSavedDefault: vi.fn(), onEditDefaults: vi.fn(), onDiscard: vi.fn() };
const savedDefault = { familiarId: "echo", projectRoot: "/work/cave", projectName: "Cave" };

function show(props: Partial<Parameters<typeof PendingChatNotice>[0]>) {
  act(() => {
    renderer = create(<PendingChatNotice request={{}} problem={PENDING_CHAT_NEEDS_FAMILIAR} familiars={[familiar("nova", "Nova"), familiar("echo", "Echo")]} projects={[{ root: "/work/cave", name: "Cave" }]} savedDefault={null} {...actions} {...props} />);
  });
}
const buttons = () => renderer.root.findAllByType("button").map((button) => textContent(button).trim());
const facts = () => renderer.root.findAllByType("li").map(textContent);
const words = () => textContent(renderer.toJSON());

test("a chat with no familiar asks who should take it and repeats the message", () => {
  show({ request: { initialPrompt: "  Fix the chart  " } });
  expect(words()).toContain("Who should take this chat?");
  expect(words()).toContain("the chat starts with your message");
  expect(renderer.root.findAllByType("p").map(textContent)).toContain("Fix the chart");
  expect(buttons()).toEqual(["Choose familiar", "Edit defaults", "Discard"]);
});

test("any other problem is shown in its own words and can be tried again", () => {
  show({ problem: "Coven is not running. Start it, then try again." });
  expect(renderer.root.findAllByType("p").map(textContent)).toEqual(["Coven is not running.", "Start it, then try again."]);
  act(() => renderer.root.findAllByType("button")[0].props.onClick({}));
  expect(buttons()[0]).toBe("Try again");
  expect(actions.onRetry).toHaveBeenCalledOnce();
});

test("the chips name the familiar and project, even ones no longer listed", () => {
  show({ request: { familiarId: "nova", projectRoot: "/work/cave" } });
  expect(facts()).toEqual(["Familiar:Nova", "Project:Cave"]);
  act(() => renderer.unmount());
  show({ request: { familiarId: "gone", projectRoot: "C:\\code\\old-app\\" } });
  expect(facts()).toEqual(["Familiar:gone", "Project:old-app"]);
});

test("the saved choice is offered only when it would change something", () => {
  show({ request: { familiarId: "nova", projectRoot: "/work/cave" }, savedDefault });
  expect(buttons()).toContain("Use Echo in Cave");
  act(() => renderer.unmount());
  show({ request: { familiarId: "echo", projectRoot: "/work/cave" }, savedDefault });
  expect(buttons().join()).not.toContain("Use Echo");
  act(() => renderer.unmount());
  show({ savedDefault: { ...savedDefault, familiarId: "gone" } });
  expect(buttons().join()).not.toContain("Use ");
});

test("only a chat with words or a waiting caller has something to lose", () => {
  show({});
  expect(pendingChatCarriesWork({ familiarId: "nova", initialPrompt: "  ", initialDraft: "" })).toBe(false);
  expect(pendingChatCarriesWork({ initialDraft: "half a thought" })).toBe(true);
  expect(pendingChatCarriesWork({ requestId: "r1" })).toBe(true);
});
