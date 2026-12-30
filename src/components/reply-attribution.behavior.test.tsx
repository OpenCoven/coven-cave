import { LiveRegionProvider } from "./ui/live-region";
import { createHash } from "node:crypto";
// @ts-expect-error -- the repository's renderer dependency has no declarations.
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";
import { AUTHOR_CHECK_FAILED, AUTHOR_OLDER_THAN_RECORDS, AUTHOR_TEXT_DIFFERS, AUTHOR_UNCONFIRMED } from "@/lib/reply-authorship";
import { describeReply, ReplyAttribution } from "./reply-attribution";

let renderer: ReactTestRenderer | undefined;
afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const text = "The tide turns at nine";
const evidence = {
  label: "direct_quotation", speaker: "nova", citation: "a".repeat(64),
  canContinue: true, runCompleted: false, textDigest: createHash("sha256").update(text).digest("hex"),
} as const;

it("presents only the exact checked reply and distinguishes the role from the speaker", async () => {
  expect(await describeReply(evidence, text + "!")).toBe(AUTHOR_TEXT_DIFFERS);
  expect(await describeReply({ label: "unverified" }, text)).toBe(AUTHOR_UNCONFIRMED);
  expect(await describeReply({ ...evidence, label: "represented_role", role: "Editor" }, text)).toBe("nova speaking as Editor");
  expect(await describeReply({ ...evidence, label: "attributed_summary" }, text)).toBe("Verified summary from nova");
  expect(await describeReply({ ...evidence, label: "isolated_session_output" }, text)).toContain("isolated session");
  expect(await describeReply({ label: "unverified_historical_text" }, text)).toBe(AUTHOR_OLDER_THAN_RECORDS);
  expect(await describeReply({ ...evidence, runCompleted: true }, text)).toBe("Verified quotation from nova · the run that wrote it finished");
});

it("says a check that never got an answer failed, and offers it again", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  await act(async () => { renderer = create(<LiveRegionProvider><ReplyAttribution sessionId="chat" turnId="reply" text={text} /></LiveRegionProvider>); });
  const button = () => renderer!.root.findByType("button");
  expect(JSON.stringify(renderer!.toJSON())).toContain("Check who wrote this");
  await act(async () => { button().props.onClick(); });
  expect(renderer!.root.findByType(ReplyAttribution).findByProps({ role: "status" }).children.join("")).toBe(AUTHOR_CHECK_FAILED);
  expect(JSON.stringify(renderer!.toJSON())).toContain("Check again");
  expect(renderer!.root.findAllByType("form")).toHaveLength(0);
});

it("rechecks the displayed turn, then refuses a continuation without a second send", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const fetch = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => evidence })
    .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ delivery: "unavailable" }) });
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("FormData", class { get() { return "next"; } });
  await act(async () => { renderer = create(<LiveRegionProvider><ReplyAttribution sessionId="chat" turnId="reply" text={text} /></LiveRegionProvider>); });
  const status = () => renderer!.root.findByType(ReplyAttribution).findByProps({ role: "status" }).children.join("");
  // The shared Button doesn't return the handler's promise, so act can't
  // await it. Hold act open until the off-thread hash has resolved.
  const digest = vi.spyOn(crypto.subtle, "digest");
  await act(async () => {
    renderer!.root.findByType("button").props.onClick();
    await vi.waitFor(() => expect(digest).toHaveBeenCalledOnce());
    await digest.mock.results[0].value;
  });
  expect(status()).toBe("Verified quotation from nova");
  await act(async () => renderer!.root.findByType("form").props.onSubmit({ preventDefault() {} }));
  expect(status()).toBe("Continuation unavailable. No new conversation started.");
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ citation: evidence.citation, prompt: "next" });
  expect(renderer!.root.findAllByType("form")).toHaveLength(0);
});

it("checks at once when it is opened from the reply's More menu (#7312)", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const fetch = vi.fn().mockRejectedValue(new Error("offline"));
  vi.stubGlobal("fetch", fetch);
  await act(async () => { renderer = create(<LiveRegionProvider><ReplyAttribution asked={1} sessionId="chat" turnId="reply" text={text} /></LiveRegionProvider>); });
  expect(fetch).toHaveBeenCalledOnce();
  expect(renderer!.root.findByType(ReplyAttribution).findByProps({ role: "status" }).children.join("")).toBe(AUTHOR_CHECK_FAILED);
});

it("asking again while a message is on its way keeps the form busy (#7312)", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const fetch = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => evidence }).mockReturnValue(new Promise(() => {}));
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("FormData", class { get() { return "next"; } });
  const view = (asked: number) => <LiveRegionProvider><ReplyAttribution asked={asked} sessionId="chat" turnId="reply" text={text} /></LiveRegionProvider>;
  const digest = vi.spyOn(crypto.subtle, "digest");
  await act(async () => { renderer = create(view(1)); });
  await act(async () => {
    await vi.waitFor(() => expect(digest).toHaveBeenCalled());
    await digest.mock.results.at(-1)!.value;
  });
  await act(async () => { renderer!.root.findByType("form").props.onSubmit({ preventDefault() {}, currentTarget: {} }); });
  await act(async () => { renderer!.update(view(2)); });
  await act(async () => { renderer!.root.findByType("form").props.onSubmit({ preventDefault() {}, currentTarget: {} }); });
  expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
});

it("a slow earlier check can't replace a newer answer (#7312)", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let answerFirst!: (value: unknown) => void;
  const fetch = vi.fn().mockReturnValueOnce(new Promise((resolve) => { answerFirst = resolve; })).mockRejectedValue(new Error("offline"));
  vi.stubGlobal("fetch", fetch);
  const view = (asked: number) => <LiveRegionProvider><ReplyAttribution asked={asked} sessionId="chat" turnId="reply" text={text} /></LiveRegionProvider>;
  await act(async () => { renderer = create(view(1)); });
  await act(async () => { renderer!.update(view(2)); });
  const digest = vi.spyOn(crypto.subtle, "digest");
  await act(async () => {
    answerFirst({ ok: true, json: async () => evidence });
    await vi.waitFor(() => expect(digest).toHaveBeenCalled());
    await digest.mock.results.at(-1)!.value;
  });
  expect(renderer!.root.findByType(ReplyAttribution).findByProps({ role: "status" }).children.join("")).toBe(AUTHOR_CHECK_FAILED);
  expect(renderer!.root.findAllByType("form")).toHaveLength(0);
});
