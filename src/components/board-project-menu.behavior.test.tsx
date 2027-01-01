import type { ComponentProps, ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { BoardProjectMenu } from "./board-project-menu";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@opencoven/ui/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => children,
  DropdownMenuTrigger: (props: ComponentProps<"button">) => <button type="button" {...props} />,
  DropdownMenuContent: ({ children }: { children: ReactNode }) => <div role="menu">{children}</div>,
  DropdownMenuItem: ({ closeOnClick, ...props }: ComponentProps<"div"> & { closeOnClick?: boolean }) => <div data-closes={closeOnClick !== false} {...props} />,
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

const options = [{ key: "cave", label: "Cave", count: 4 }, { key: "site", label: "Site", count: 0 }, { key: "", label: "No project", count: 2 }];
const onToggle = vi.fn();
const onSelectAll = vi.fn();
const show = (selection: ReadonlySet<string> | null, offered = options) => act(() => {
  renderer = create(<BoardProjectMenu options={offered} selection={selection} onToggle={onToggle} onSelectAll={onSelectAll} />);
});
const trigger = () => renderer.root.findByType("button").props["aria-label"];
const items = () => renderer.root.findAll((node) => node.type === "div" && node.props.role === "menuitemcheckbox");
const ticked = () => items().filter((item) => item.props["aria-checked"]).map((item) => textContent(item));

test("there is no menu when there is only one project to choose", () => {
  show(null, options.slice(0, 1));
  expect(renderer.toJSON()).toBeNull();
});

test("with no choice made, every project is shown and the counts are added up", () => {
  show(null);
  expect(trigger()).toBe("Projects: All projects");
  expect(items().map((item) => textContent(item))).toEqual(["All projects6", "Cave4", "Site0", "No project2"]);
  expect(ticked()).toEqual(["All projects6"]);
});

test("one chosen project is named, several are counted, and a project that is gone does not count", () => {
  show(new Set(["cave", "deleted"]));
  expect(trigger()).toBe("Projects: Cave");
  expect(ticked()).toEqual(["Cave4"]);
  act(() => renderer.update(<BoardProjectMenu options={options} selection={new Set(["cave", ""])} onToggle={onToggle} onSelectAll={onSelectAll} />));
  expect(trigger()).toBe("Projects: 2 projects");
});

test("picking a project or all of them is passed on, and the menu stays open", () => {
  show(new Set(["cave"]));
  const [all, , site] = items();
  act(() => site.props.onClick());
  expect(onToggle.mock.calls).toEqual([["site"]]);
  expect(onSelectAll).not.toHaveBeenCalled();
  act(() => all.props.onClick());
  expect(onSelectAll).toHaveBeenCalledOnce();
  expect(items().some((item) => item.props["data-closes"])).toBe(false);
});
