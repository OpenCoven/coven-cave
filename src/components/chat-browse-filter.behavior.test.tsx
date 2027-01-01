import type { ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { ChatBrowseFilter } from "./chat-browse-filter";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/familiar-switcher", () => ({ FamiliarSwitcher: () => <div>Familiar list</div> }));
vi.mock("@/components/ui/popover", () => ({
  Popover: ({ open, ariaLabel, children }: { open: boolean; ariaLabel: string; children: ReactNode }) =>
    open ? <div role="dialog" aria-label={ariaLabel}>{children}</div> : null,
  usePopoverInitialFocus: () => {},
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const familiar = (id: string, display_name: string): ResolvedFamiliar => ({
  id, display_name, role: "Maker", color: "violet", archived: false,
  glyph: { kind: "icon", name: "ph:cat" },
});
const onSelectFamiliar = vi.fn();
let renderer: ReactTestRenderer;
afterEach(() => {
  act(() => renderer.unmount());
  onSelectFamiliar.mockReset();
});

function show(...selected: string[]) {
  act(() => {
    renderer = create(
      <ChatBrowseFilter allFamiliars={[familiar("nova", "Nova"), familiar("astra", "Astra")]} activeFamiliarId={null}
        selectedFamiliarIds={new Set(selected)} onSelectFamiliar={onSelectFamiliar} sessions={[]} />,
    );
  });
}
const trigger = () => renderer.root.findAllByType("button")[0];
const clear = () => renderer.root.findAll((node) => node.type === "button" && textContent(node) === "Clear filters");

test.each([
  [[], "All familiars"],
  [["astra"], "Astra"],
  [["nova", "astra"], "2 familiars"],
])("with %j chosen the button reads %s", (selected, label) => {
  show(...selected);
  expect(textContent(trigger())).toBe(label);
  expect(trigger().props["aria-label"]).toBe(`Filter chats: ${label}`);
});

test("the button opens and closes the filter and says which it is", () => {
  show();
  expect(renderer.root.findAllByProps({ role: "dialog" })).toHaveLength(0);
  act(() => trigger().props.onClick());
  expect(trigger().props["aria-expanded"]).toBe(true);
  expect(textContent(renderer.root.findByProps({ role: "dialog" }))).toContain("Familiar list");
  act(() => trigger().props.onClick());
  expect(trigger().props["aria-expanded"]).toBe(false);
  expect(renderer.root.findAllByProps({ role: "dialog" })).toHaveLength(0);
});

test("Clear filters is offered only when something is filtered, and goes back to everyone", () => {
  show();
  act(() => trigger().props.onClick());
  expect(clear()).toHaveLength(0);
  act(() => renderer.unmount());
  show("nova");
  act(() => trigger().props.onClick());
  act(() => clear()[0].props.onClick());
  expect(onSelectFamiliar).toHaveBeenCalledExactlyOnceWith(null);
});
