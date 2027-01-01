import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { sessionRow } from "../../tests/fixtures/session-row";
import { useUnlistedChatRow } from "./use-unlisted-chat-row";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer | null = null;
let row: ReturnType<typeof useUnlistedChatRow>;
const answer = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const archived = sessionRow({ id: "archived", archived_at: "2026-01-02T00:00:00.000Z" });
const list = (...sessions: unknown[]) => Response.json({ ok: true, sessions });

function Chat({ id }: { id: string | null }) {
  row = useUnlistedChatRow(id);
  return null;
}
const open = (id: string | null) => act(async () => {
  if (renderer) renderer.update(createElement(Chat, { id }));
  else renderer = create(createElement(Chat, { id }));
});
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  answer.mockReset();
  vi.stubGlobal("fetch", answer);
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = null;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("an archived chat's row is found by asking for archived chats too", async () => {
  answer.mockResolvedValue(list(sessionRow(), archived));
  await open("archived");
  expect(row).toEqual(archived);
  expect(new URL(answer.mock.calls[0]![0], "http://cave").searchParams.get("includeArchived")).toBe("1");
});

test("nothing is read when the list already has the chat", async () => {
  await open(null);
  expect(row).toBeNull();
  expect(answer).not.toHaveBeenCalled();
});

test("a failed read is tried again until one answers", async () => {
  answer.mockRejectedValueOnce(new TypeError("offline"));
  answer.mockResolvedValueOnce(Response.json({ ok: false }, { status: 503 }));
  answer.mockResolvedValueOnce(list(archived));
  await open("archived");
  await wait(2_000);
  expect(row).toBeNull();
  await wait(2_000);
  expect(row).toEqual(archived);
});

test("it gives up after three failures, and a chat that does not exist is not asked for again", async () => {
  answer.mockImplementation(async () => new Response("<html>"));
  await open("archived");
  await wait(60_000);
  expect(answer).toHaveBeenCalledTimes(3);

  answer.mockImplementation(async () => list(sessionRow()));
  await open("gone");
  await wait(60_000);
  expect(row).toBeNull();
  expect(answer).toHaveBeenCalledTimes(4);
});

test("a late answer for the chat you left does not replace the one you opened", async () => {
  const other = sessionRow({ id: "other" });
  let answerFirst!: (response: Response) => void;
  answer.mockReturnValueOnce(new Promise((resolve) => { answerFirst = resolve; }));
  answer.mockResolvedValueOnce(list(other));
  await open("archived");
  await open("other");
  await act(async () => answerFirst(list(archived)));
  expect(row).toEqual(other);
  expect(answer.mock.calls[0]![1].signal?.aborted).toBe(true);
});

test("closing the chat stops the retries", async () => {
  answer.mockRejectedValue(new TypeError("offline"));
  await open("archived");
  await open(null);
  await wait(60_000);
  expect(answer).toHaveBeenCalledTimes(1);
});
