// @ts-expect-error -- react-test-renderer has no declarations in this repository.
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { RosterRecoveryButton } from "./roster-recovery-button";

let renderer: ReactTestRenderer;
afterEach(async () => { if (renderer) await act(async () => renderer.unmount()); });
const button = () => renderer.root.findByType("button");
const text = () => JSON.stringify(renderer.toJSON());

test("a stopped Coven is started, not checked again (#7281)", async () => {
  const onRetry = vi.fn();
  let finish!: () => void;
  const onStartCoven = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
  await act(async () => { renderer = create(<RosterRecoveryButton onStartCoven={onStartCoven} onRetry={onRetry} />); });
  expect(text()).toContain("Start Coven");
  await act(async () => button().props.onClick());
  expect(onStartCoven).toHaveBeenCalledTimes(1);
  expect(onRetry).not.toHaveBeenCalled();
  // The shell withdraws the action once Coven answers; the press still owns the button.
  await act(async () => { renderer.update(<RosterRecoveryButton onRetry={onRetry} />); });
  expect(text()).toContain("Start Coven");
  await act(async () => finish());
  expect(text()).toContain("Retry");
});

test("any other failure offers Retry", async () => {
  const onRetry = vi.fn();
  await act(async () => { renderer = create(<RosterRecoveryButton onRetry={onRetry} />); });
  await act(async () => button().props.onClick());
  expect(onRetry).toHaveBeenCalledTimes(1);
});
