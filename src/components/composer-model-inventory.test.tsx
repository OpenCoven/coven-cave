import { createElement, type ReactNode } from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { ComposerModelPopover } from "./composer-runtime-chip";
import type { ComposerModelInventory } from "./model-inventory-feedback";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/runtime-logo", () => ({ RuntimeLogo: () => null, runtimeDisplayName: (runtime: string) => runtime }));
vi.mock("@/components/ui/popover", () => ({
  Popover: ({ open, children }: { open: boolean; children: ReactNode }) => open ? children : null,
  PopoverBody: ({ children }: { children: ReactNode }) => children,
  PopoverLabel: ({ children }: { children: ReactNode }) => createElement("span", null, children),
  PopoverItem: ({ children, onSelect, disabled }: { children: ReactNode; onSelect?: () => void; disabled?: boolean }) => createElement("button", { onClick: onSelect, disabled }, children),
  PopoverSeparator: () => null,
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let renderer: ReactTestRenderer;
afterEach(async () => { if (renderer) await act(async () => renderer.unmount()); });
const text = () => JSON.stringify(renderer.toJSON());
async function render(runtime: string, inventory: Partial<ComposerModelInventory> = {}) {
  const onPickModel = vi.fn();
  const onOpenChange = vi.fn();
  const refresh = vi.fn();
  await act(async () => {
    renderer = create(createElement(ComposerModelPopover, {
      open: true, runtime, modelValue: "selected-model", modelOptions: [],
      anchorRef: { current: null }, onPickModel, onOpenChange,
      modelInventory: { loading: false, provenance: "unavailable", refresh, ...inventory },
    }));
  });
  return { onPickModel, onOpenChange, refresh };
}

test.each(["codex", "claude", "copilot", "grok", "hermes", "opencode"])(
  "%s reports discovery failure with an immediate retry that preserves selection and menu", async (runtime) => {
    const callbacks = await render(runtime);
    expect(text()).toContain(`Couldn’t load ${runtime} models`);
    const retry = renderer.root.findAllByType("button").find((button) => button.props.children === "Retry model discovery");
    expect(retry).toBeDefined();
    await act(async () => retry!.props.onClick());
    expect(callbacks.refresh).toHaveBeenCalledOnce();
    expect(callbacks.onPickModel).not.toHaveBeenCalled();
    expect(callbacks.onOpenChange).not.toHaveBeenCalled();
    expect(text()).toContain("selected-model");
  },
);
test("loading is distinct from failure and cannot queue another retry", async () => {
  await render("codex", { loading: true });
  expect(text()).toContain("Loading codex models");
  expect(text()).not.toContain("Couldn’t load");
  expect(renderer.root.findAllByType("button").find((button) => button.props.children === "Refreshing models…")!.props.disabled).toBe(true);
});
test("runtime-managed inventories explain ownership without promising discovery", async () => {
  await render("openclaw", { provenance: "runtime-managed", discoveryIssue: "runtime-managed" });
  expect(text()).toContain("openclaw manages its own models");
  expect(text()).not.toContain("Retry model discovery");
});
const itemText = (node: ReactTestInstance): string => node.children.map((child) => typeof child === "string" ? child : itemText(child)).join("");
// #6772: role="menu" may own only menu items, groups and separators. A saved
// model that live discovery no longer lists is explained once, inside the
// disabled current-selection item, not again in a loose paragraph.
test("a saved model missing from live inventory is one disabled item that explains itself", async () => {
  await render("codex", { provenance: "live", discoveryIssue: "no-models" });
  const loose = renderer.root.findAll((node) => node.type === "p" && node.props.role !== "status");
  expect(loose, "no paragraph sits in the menu beside the items").toHaveLength(0);
  const mentions = renderer.root.findAll((node) => typeof node.type === "string" &&
    node.children.some((child) => typeof child === "string" && /still selected for the next message/i.test(child)));
  expect(mentions, "the explanation appears once").toHaveLength(1);
  const current = renderer.root.findAllByType("button").filter((button) => itemText(button).includes("Current selection"));
  expect(current).toHaveLength(1);
  expect(current[0].props.disabled).toBe(true);
  expect(itemText(current[0])).toMatch(/selected-model[\s\S]*not in current inventory[\s\S]*still selected for the next message/i);
});
test("an unlisted selection without a live inventory keeps the plain current-selection item", async () => {
  await render("codex");
  const current = renderer.root.findAllByType("button").filter((button) => itemText(button).includes("Current selection"));
  expect(current).toHaveLength(1);
  expect(itemText(current[0])).not.toMatch(/still selected/i);
});
