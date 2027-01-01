import type { ComponentProps } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import { SessionStatusPill } from "./session-status-pill";

vi.mock("@/lib/icon", () => ({ Icon: ({ name }: { name: string }) => <svg data-icon={name} /> }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

function show(props: ComponentProps<typeof SessionStatusPill>) {
  act(() => { renderer = create(<SessionStatusPill {...props} />); });
  const [pill] = renderer.root.findAll((node) => typeof node.type === "string" && node.props["data-state"] === props.status);
  return {
    text: textContent(pill),
    name: pill.props["aria-label"],
    title: pill.props.title,
    icons: renderer.root.findAllByType("svg").map((icon) => icon.props["data-icon"]),
  };
}

test("a live chat that loses its connection keeps its status and says it is reconnecting", () => {
  expect(show({ status: "running", transport: "reconnecting" })).toEqual({
    text: "Running", name: "Running, reconnecting", title: "Running, reconnecting", icons: [],
  });
});

test.each(["queued", "paused"] as const)("a %s chat can be connecting, shown by the dot in place of its icon", (status) => {
  const pill = show({ status, transport: "connecting" });
  expect(pill.name).toMatch(/, connecting$/);
  expect(pill.icons).toEqual([]);
});

test.each([["completed", "Completed", "ph:check"], ["failed", "Failed", "ph:warning"]] as const)(
  "a %s chat never reads as connecting", (status, label, icon) => {
    expect(show({ status, transport: "connecting" })).toEqual({ text: label, name: undefined, title: label, icons: [icon] });
  },
);
