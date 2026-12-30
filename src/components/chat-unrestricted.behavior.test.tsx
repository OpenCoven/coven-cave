// @ts-nocheck — react-test-renderer has no declarations in this repository.
// Unrestricted belongs to one chat, for as long as nothing about it changes,
// and only after a person confirmed it there (#7178).
import { act, create } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";

const asked = vi.hoisted(() => []);
vi.mock("@/components/ui/confirm-dialog", () => ({
  useOptionalConfirm: () => (options) => new Promise((resolve) => {
    asked.push({ ...options, answer: resolve });
    options.signal?.addEventListener("abort", () => resolve(false), { once: true });
  }),
}));
vi.mock("@/components/ui/live-region", () => ({ useAnnouncer: () => ({ announce: () => {} }) }));
vi.mock("@/lib/icon", () => ({ Icon: ({ name }) => <i data-icon={name} /> }));

import { UnrestrictedBanner, useUnrestrictedAccess, withUnrestrictedOption } from "./chat-unrestricted";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const chat = { familiarId: "nova", familiarName: "Nova", harness: "agy", projectRoot: "/work/cave", host: "local", sessionId: "one", draftKey: "draft", allowed: true, ready: true };
let access;
let renderer;
function Probe(props) { access = useUnrestrictedAccess(props); return null; }
const show = (props = {}) => act(async () => {
  const element = <Probe {...chat} {...props} />;
  if (renderer) renderer.update(element); else renderer = create(element);
});
const answer = (value) => act(async () => { access.request(); await Promise.resolve(); asked.at(-1).answer(value); });
beforeEach(() => { asked.length = 0; renderer = null; vi.stubGlobal("location", { hostname: "127.0.0.1" }); });
afterEach(() => { act(() => renderer?.unmount()); vi.unstubAllGlobals(); });

test("it is off until a person confirms, and Cancel leaves it off", async () => {
  await show();
  expect(access.active).toBe(false);
  await answer(false);
  expect(access.active).toBe(false);
  await answer(true);
  expect(access.active).toBe(true);
  await act(async () => access.clear());
  expect(access.active).toBe(false);
});

test("the question says what can happen, and Cancel is the safe default", async () => {
  await show();
  await act(async () => { access.request(); });
  expect(asked[0].danger).toBe(true);
  expect(asked[0].title).toBe("Turn on Unrestricted for Nova?");
  expect(asked[0].body).toContain("including Cave’s private data");
  expect(asked[0].body).toContain("nothing stops it");
});

test("a new chat keeps it when the first message gives the chat its id", async () => {
  await show({ sessionId: null });
  await answer(true);
  await act(async () => access.adopt("minted"));
  await show({ sessionId: "minted" });
  expect(access.active).toBe(true);
});

test("another chat never starts with it, and coming back asks again", async () => {
  await show();
  await answer(true);
  await show({ sessionId: "two" });
  expect(access.active).toBe(false);
  await show({ sessionId: "one" });
  expect(access.active).toBe(false);
});

for (const change of [{ harness: "codex" }, { projectRoot: "/work/other" }, { host: "ssh:box" }, { familiarId: "cody" }, { allowed: false }]) {
  test(`it ends when the chat changes: ${JSON.stringify(change)}`, async () => {
    await show();
    await answer(true);
    await show(change);
    expect(access.active).toBe(false);
    await show();
    expect(access.active).toBe(false);
  });
}

test("a question left open while the chat changes can't turn it on anywhere", async () => {
  await show();
  await act(async () => { access.request(); });
  await show({ sessionId: "two" });
  expect(asked[0].signal.aborted).toBe(true);
  await act(async () => asked[0].answer(true));
  expect(access.active).toBe(false);
  await show({ sessionId: "one" });
  expect(access.active).toBe(false);
});

test("where it isn't allowed, nothing is asked", async () => {
  await show({ allowed: false });
  await act(async () => { access.request(); });
  expect(asked).toEqual([]);
});

test("it isn't offered until the chat knows its runtime and project, and a later refresh doesn't end it", async () => {
  await show({ ready: false });
  expect(access.offered).toBe(false);
  await act(async () => { access.request(); });
  expect(asked).toEqual([]);
  await show();
  expect(access.offered).toBe(true);
  await answer(true);
  await show({ ready: false });
  expect(access.active).toBe(true);
});

test("a page opened from another device never offers it", async () => {
  vi.stubGlobal("location", { hostname: "my-mac.example.test" });
  await show();
  expect(access.offered).toBe(false);
  await act(async () => { access.request(); });
  expect(asked).toEqual([]);
});

test("the banner stays up, says what it means, and leads back to Build", async () => {
  const end = vi.fn();
  await act(async () => { renderer = create(<UnrestrictedBanner familiarName="Nova" busy={false} onEnd={end} />); });
  expect(textContent(renderer.root)).toContain("Nova can run any command and change files outside this chat’s project without asking.");
  expect(textContent(renderer.root)).not.toContain("when this reply finishes");
  await act(async () => { renderer.root.findByType("button").props.onClick(); });
  expect(end).toHaveBeenCalledOnce();
  await act(async () => { renderer.update(<UnrestrictedBanner familiarName="Nova" busy onEnd={end} />); });
  expect(textContent(renderer.root)).toContain("You can send your next message when this reply finishes.");
});

test("the Access menu shows it only where it's offered, and any other pick turns it off", () => {
  const picked: string[] = [];
  const access = { id: "access", label: "Access", value: "full", options: [{ value: "read", label: "Explore" }, { value: "full", label: "Build" }], onChange: (value: string) => picked.push(value) };
  const other = { ...access, id: "model" };
  const state = { active: true, offered: true, request: () => picked.push("ask"), clear: () => picked.push("off") };
  const [on, untouched] = withUnrestrictedOption([access, other], state, false);
  expect(untouched).toBe(other);
  expect(on.value).toBe("unrestricted");
  on.onChange("unrestricted");
  on.onChange("full");
  expect(picked).toEqual(["ask", "off", "full"]);

  const [busy] = withUnrestrictedOption([access], state, true);
  expect(busy.options.at(-1)).toMatchObject({ value: "unrestricted", disabled: true });
  busy.onChange("unrestricted");
  expect(picked).toEqual(["ask", "off", "full"]);

  const [hidden] = withUnrestrictedOption([access], { ...state, active: false, offered: false }, false);
  expect(hidden.value).toBe("full");
  expect(hidden.options.map((option) => option.value)).toEqual(["read", "full"]);
});
