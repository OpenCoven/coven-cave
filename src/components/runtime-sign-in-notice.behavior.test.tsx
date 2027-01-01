import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import type { HarnessAuthFailure } from "@/lib/harness-failure";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { RuntimeSignInNotice } from "./runtime-sign-in-notice";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/harness-auth-terminal", () => ({
  HarnessAuthTerminal: ({ failure, onClose }: { failure: HarnessAuthFailure; onClose: () => void }) => (
    <div role="dialog" aria-label={failure.loginCommand ?? ""}><button type="button" onClick={onClose}>Close</button></div>
  ),
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

const failure: HarnessAuthFailure = { harness: "claude", harnessLabel: "Claude Code", loginCommand: "claude /login", kind: "login" };
const show = (over: Partial<HarnessAuthFailure> = {}) => act(() => { renderer = create(<RuntimeSignInNotice failure={{ ...failure, ...over }} />); });
const button = () => renderer.root.findAllByType("button")[0];
const windows = () => renderer.root.findAllByProps({ role: "dialog" });

test("it names the runtime that was signed out, or says so without a name", () => {
  show();
  expect(textContent(renderer.toJSON())).toContain("Claude Code wasn’t signed in");
  expect(textContent(button())).toContain("Sign in to Claude Code");
  act(() => renderer.update(<RuntimeSignInNotice failure={{ ...failure, harnessLabel: null }} />));
  expect(textContent(renderer.toJSON())).toContain("The runtime wasn’t signed in");
});

test("the sign-in window opens only when asked for, from a focused button, and can be opened again", () => {
  show();
  expect(windows()).toHaveLength(0);
  const focus = vi.fn();
  const press = () => act(() => button().props.onClick({ currentTarget: { focus } }));
  press();
  expect(focus).toHaveBeenCalledOnce();
  expect(windows().map((dialog) => dialog.props["aria-label"])).toEqual(["claude /login"]);
  act(() => windows()[0].findByType("button").props.onClick());
  expect(windows()).toHaveLength(0);
  press();
  expect(windows()).toHaveLength(1);
});
