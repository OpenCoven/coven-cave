import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test } from "vitest";
import { recordSurfaceHistory, registerSurfaceHistoryLevel, resetSurfaceHistoryForTest } from "@/lib/surface-history";
import { DesktopHistoryNav } from "./desktop-history-nav";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => {
  act(() => renderer.unmount());
  resetSurfaceHistoryForTest();
});

const arrow = (label: string) =>
  renderer.root.find((node) => node.type === "button" && node.props["aria-label"] === label).props;

test("the arrows wake up as places are visited and lead back and forward", () => {
  const shown: unknown[] = [];
  registerSurfaceHistoryLevel({ id: "board:tab", apply: (value) => shown.push(value) });
  act(() => { renderer = create(<DesktopHistoryNav />); });
  expect(arrow("Go back")).toMatchObject({ disabled: true, title: "No previous destination" });
  expect(arrow("Go forward")).toMatchObject({ disabled: true, title: "No next destination" });

  act(() => recordSurfaceHistory("board:tab", "tasks", "queue"));
  expect(arrow("Go back")).toMatchObject({ disabled: false, title: "Back" });
  expect(arrow("Go forward").disabled).toBe(true);

  act(() => arrow("Go back").onClick());
  expect(shown).toEqual(["tasks"]);
  expect(arrow("Go back").disabled).toBe(true);
  expect(arrow("Go forward")).toMatchObject({ disabled: false, title: "Forward" });

  act(() => arrow("Go forward").onClick());
  expect(shown).toEqual(["tasks", "queue"]);
  expect(arrow("Go forward").disabled).toBe(true);
});
