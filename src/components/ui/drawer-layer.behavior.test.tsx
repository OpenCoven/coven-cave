import type { ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import { DrawerLayer } from "./drawer-layer";

const portal = vi.hoisted(() => ({ target: null as unknown }));
vi.mock("react-dom", () => ({
  createPortal: (children: ReactNode, target: unknown) => { portal.target = target; return children; },
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => vi.unstubAllGlobals());

test("the drawer sits on the page itself, and pressing beside it closes it", () => {
  const body = {};
  vi.stubGlobal("document", { body });
  const onClose = vi.fn();
  let renderer!: ReactTestRenderer;
  act(() => { renderer = create(<DrawerLayer onClose={onClose}><p>Craft details</p></DrawerLayer>); });
  expect(portal.target).toBe(body);
  expect(renderer.root.findByType("p").children).toEqual(["Craft details"]);
  act(() => renderer.root.findByType("div").props.onClick());
  expect(onClose).toHaveBeenCalledOnce();
  act(() => renderer.unmount());
});

test("a page drawn on the server leaves the drawer out instead of failing", () => {
  expect(renderToStaticMarkup(<DrawerLayer onClose={() => {}}>Craft details</DrawerLayer>)).toBe("");
});
