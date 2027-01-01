import type { ReactNode } from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { createNode } from "@/lib/flow/flow-catalog";
import { emptyFlow, type FlowNode } from "@/lib/flow/flow-doc";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import { WorkflowBuilderInspector } from "./workflow-builder-inspector";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/ui/popover", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/ui/popover")>()),
  Popover: ({ open, children }: { open: boolean; children: ReactNode }) => (open ? children : null),
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => {
  act(() => renderer.unmount());
  vi.clearAllMocks();
});

const on = { onRename: vi.fn(), onParam: vi.fn(), onToggleDisabled: vi.fn(), onRemove: vi.fn(), onClose: vi.fn() };
const step = (type: string, over: Partial<FlowNode> = {}): FlowNode => ({ ...createNode(emptyFlow("wf-1", "Flow", ""), type, { x: 0, y: 0 })!, ...over });
const panel = (node: FlowNode) => <WorkflowBuilderInspector node={node} connections={null} familiars={[{ id: "nova", display_name: "Nova", role: "Helper" }, { id: "echo", display_name: "", role: "Helper" }]} {...on} />;
const show = (node: FlowNode) => act(() => { renderer = create(panel(node)); });

/** The text box a visible label names. */
function field(label: string): ReactTestInstance {
  const id = renderer.root.findAllByType("label").find((item) => textContent(item) === label)!.props.htmlFor;
  return renderer.root.find((item) => (item.type === "input" || item.type === "textarea") && item.props.id === id);
}
const type = (label: string, value: string) => act(() => field(label).props.onChange({ target: { value }, currentTarget: { value }, nativeEvent: {} }));
const leave = (label: string) => act(() => field(label).props.onBlur({ nativeEvent: {} }));
const alerts = () => renderer.root.findAll((item) => typeof item.type === "string" && item.props.role === "alert").map(textContent);

test("typing saves once, when the field is left, and not when nothing changed", () => {
  show(step("http"));
  type("URL", "https://a");
  type("URL", "https://a.test");
  expect(on.onParam).not.toHaveBeenCalled();
  leave("URL");
  expect(on.onParam).toHaveBeenCalledExactlyOnceWith("url", "https://a.test", "URL");
  act(() => renderer.update(panel(step("http", { params: { url: "https://a.test" } }))));
  leave("URL");
  expect(on.onParam).toHaveBeenCalledOnce();
});

test("JSON that cannot be read is explained and never saved", () => {
  show(step("http"));
  type("Body (JSON)", "{oops");
  leave("Body (JSON)");
  expect(alerts()).toEqual(["Enter valid JSON."]);
  expect(on.onParam).not.toHaveBeenCalled();
  type("Body (JSON)", '{"ok":true}');
  leave("Body (JSON)");
  expect(alerts()).toEqual([]);
  expect(on.onParam).toHaveBeenCalledExactlyOnceWith("body", '{"ok":true}', "Body (JSON)");
});

test("putting back the saved text, or an undo, clears the error about the broken one", () => {
  show(step("http", { params: { body: '{"ok":true}' } }));
  const breakIt = () => { type("Body (JSON)", "{oops"); leave("Body (JSON)"); };
  breakIt();
  expect(alerts()).toEqual(["Enter valid JSON."]);
  type("Body (JSON)", '{"ok":true}');
  leave("Body (JSON)");
  expect(alerts()).toEqual([]);
  breakIt();
  act(() => renderer.update(panel(step("http", { params: { body: "{}" } }))));
  expect(alerts()).toEqual([]);
});

test("a number is saved as a number, and words or nothing are refused with a reason", () => {
  show(step("trigger.schedule", { params: { everyMinutes: 30 } }));
  for (const bad of ["soon", "", "  "]) {
    type("Every N minutes", bad);
    leave("Every N minutes");
    expect(alerts()).toEqual(["Enter a number."]);
  }
  expect(on.onParam).not.toHaveBeenCalled();
  type("Every N minutes", "15");
  leave("Every N minutes");
  expect(on.onParam).toHaveBeenCalledExactlyOnceWith("everyMinutes", 15, "Every N minutes");
});

test("a blank step name is refused and a real one is trimmed", () => {
  show(step("http"));
  type("Step name", "   ");
  leave("Step name");
  expect(on.onRename).not.toHaveBeenCalled();
  expect(alerts()).toEqual(["Enter a step name."]);
  type("Step name", "  Fetch news ");
  leave("Step name");
  expect(on.onRename).toHaveBeenCalledExactlyOnceWith("Fetch news");
});

test("a step with no familiar says it needs one, and lists familiars by name or id", () => {
  show(step("familiar"));
  expect(alerts()).toEqual(["Add familiar before running the workflow."]);
  act(() => renderer.root.findAllByType("button").find((item) => item.props["aria-label"] === "Familiar")!.props.onClick({ detail: 1 }));
  const choices = renderer.root.findAllByType("button").filter((item) => item.props.role === "menuitemradio");
  expect(choices.map(textContent)).toEqual(["Nova", "echo"]);
  act(() => choices[1].props.onClick());
  expect(on.onParam).toHaveBeenCalledExactlyOnceWith("familiar", "echo", "Familiar");
});

test("an undo replaces what the field shows", () => {
  show(step("http", { params: { url: "https://new.test" } }));
  act(() => renderer.update(panel(step("http", { params: { url: "https://old.test" } }))));
  expect(field("URL").props.value).toBe("https://old.test");
});

test("Escape closes the settings without closing what is behind them", () => {
  show(step("http"));
  const stopPropagation = vi.fn();
  const keyDown = renderer.root.findByType("aside").props.onKeyDown;
  act(() => keyDown({ key: "a", stopPropagation }));
  expect(on.onClose).not.toHaveBeenCalled();
  act(() => keyDown({ key: "Escape", stopPropagation }));
  expect(on.onClose).toHaveBeenCalledOnce();
  expect(stopPropagation).toHaveBeenCalledOnce();
});
