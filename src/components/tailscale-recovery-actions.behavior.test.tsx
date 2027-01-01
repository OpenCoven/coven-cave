import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LiveRegionProvider } from "@/components/ui/live-region";
import type { PairingRecoveryAttempt } from "@/lib/tailscale-recovery";
import { textContent } from "../../tests/fixtures/react-rendered-text";
import { TailscaleRecoveryActions } from "./tailscale-recovery-actions";

const shell = vi.hoisted(() => ({ desktop: true, invoke: vi.fn<(command: string) => Promise<void>>() }));
vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/lib/tauri-platform", () => ({ isTauri: () => shell.desktop, useIsTauriDesktop: () => shell.desktop }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: shell.invoke }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const SIGNED_OUT = "Tailscale is signed out";
let renderer: ReactTestRenderer;
beforeEach(() => {
  vi.useFakeTimers();
  shell.desktop = true;
  shell.invoke.mockReset().mockResolvedValue();
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
});

function show(failure: string, attempt = vi.fn(async (): Promise<PairingRecoveryAttempt> => ({ ok: true }))) {
  act(() => { renderer = create(<LiveRegionProvider><TailscaleRecoveryActions failure={failure} attempt={attempt} /></LiveRegionProvider>); });
  return attempt;
}
const buttons = () => renderer.root.findAllByType("button");
const names = () => buttons().map(textContent);
const press = (name: string) => act(async () => buttons().find((button) => textContent(button) === name)?.props.onClick());
const announced = () => textContent(renderer.root.findAllByProps({ "aria-atomic": "true" }));

test("the offered way back fits what is wrong and where Cave runs", () => {
  show("Tailscale is not installed");
  expect(names()).toEqual(["Install Tailscale", "Retry"]);
  act(() => renderer.unmount());
  show(SIGNED_OUT);
  expect(names()).toEqual(["Open Tailscale", "Retry"]);
  act(() => renderer.unmount());
  shell.desktop = false;
  show(SIGNED_OUT);
  expect(names()).toEqual(["Retry"]);
});

test("opening Tailscale keeps trying until it connects, with the buttons held meanwhile", async () => {
  const attempt = show(SIGNED_OUT, vi.fn<() => Promise<PairingRecoveryAttempt>>()
    .mockResolvedValueOnce({ ok: false, error: SIGNED_OUT }).mockResolvedValue({ ok: true }));
  await press("Open Tailscale");
  expect(shell.invoke).toHaveBeenCalledWith("open_tailscale_app");
  expect(names()).toContain("Waiting for Tailscale…");
  expect(buttons().every((button) => button.props.disabled)).toBe(true);
  await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
  expect(attempt).toHaveBeenCalledTimes(2);
  expect(announced()).toBe("Tailscale connected. Pairing code ready.");
  expect(buttons().some((button) => button.props.disabled)).toBe(false);
});

test("when Tailscale will not open, the reason and an install button appear", async () => {
  shell.invoke.mockRejectedValue("Tailscale.app was not found");
  const attempt = show(SIGNED_OUT);
  await press("Open Tailscale");
  expect(textContent(renderer.root.findAll((node) => node.type === "p" && node.props.role === "alert"))).toBe("Tailscale.app was not found");
  expect(names()).toContain("Install Tailscale");
  await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
  expect(attempt).not.toHaveBeenCalled();
});

test("a retry that still fails says so and can be pressed again", async () => {
  show(SIGNED_OUT, vi.fn(async () => ({ ok: false })));
  await press("Retry");
  expect(announced()).toBe("Phone pairing still needs attention.");
  expect(buttons().some((button) => button.props.disabled)).toBe(false);
});
