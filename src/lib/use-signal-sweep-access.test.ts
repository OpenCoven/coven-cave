import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { useSignalSweepAccess } from "./use-signal-sweep-access";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Answer = { available: boolean; error?: string };
let pending: Array<{ familiarId: string | null; answer: (body: Answer, status?: number) => Promise<void> }> = [];
let drawn: Array<{ familiarId: string; available: boolean }> = [];
let renderer: ReactTestRenderer | null = null;
let current: ReturnType<typeof useSignalSweepAccess>;

function Probe({ familiarId }: { familiarId: string }) {
  current = useSignalSweepAccess(familiarId);
  drawn.push({ familiarId, available: current.available });
  return null;
}

const show = (familiarId: string) => act(async () => {
  const probe = createElement(Probe, { familiarId });
  if (renderer) renderer.update(probe);
  else renderer = create(probe);
});

beforeEach(() => {
  pending = [];
  drawn = [];
  vi.stubGlobal("fetch", (url: string) => new Promise<Response>((resolve) => {
    pending.push({
      familiarId: new URL(url, "http://localhost").searchParams.get("familiarId"),
      answer: (body, status = 200) => act(async () => resolve(Response.json({ ok: status === 200, ...body }, { status }))),
    });
  }));
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

test("access stays off while it is being checked, then follows the answer", async () => {
  await show("nova & co");
  expect(pending.map((request) => request.familiarId)).toEqual(["nova & co"]);
  expect(current).toMatchObject({ available: false, checking: true });
  await pending[0].answer({ available: true });
  expect(current).toMatchObject({ available: true, checking: false });
});

test("a late answer about the previous familiar never replaces the next one's", async () => {
  await show("nova");
  await show("echo");
  await pending[1].answer({ available: false, error: "Echo can’t start fixes." });
  await pending[0].answer({ available: true });
  expect(current).toMatchObject({ familiarId: "echo", available: false, checking: false, error: "Echo can’t start fixes." });
});

test("access is withdrawn the moment another familiar is shown", async () => {
  await show("nova");
  await pending[0].answer({ available: true });
  await show("echo");
  expect(drawn.filter((entry) => entry.available).map((entry) => entry.familiarId)).toEqual(["nova"]);
});

test("a failed check says so, and checking again clears it", async () => {
  await show("nova");
  await pending[0].answer({ available: true }, 500);
  expect(current).toMatchObject({ available: false, checking: false, error: expect.stringContaining("Check again") });
  await act(async () => { void current.refresh(); });
  expect(current).toMatchObject({ checking: true });
  expect(current.error).toBeUndefined();
  await pending[1].answer({ available: true });
  expect(current).toMatchObject({ available: true, checking: false });
});
