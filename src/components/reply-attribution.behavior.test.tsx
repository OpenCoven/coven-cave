import { LiveRegionProvider } from "./ui/live-region";
import { createHash } from "node:crypto";
// @ts-expect-error -- the repository's renderer dependency has no declarations.
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";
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
  expect(await describeReply(evidence, text + "!")).toBe("Unverified");
  expect(await describeReply({ ...evidence, label: "represented_role", role: "Editor" }, text)).toBe("nova speaking as Editor");
  expect(await describeReply({ ...evidence, label: "attributed_summary" }, text)).toBe("Verified summary from nova");
  expect(await describeReply({ ...evidence, label: "isolated_session_output" }, text)).toContain("isolated session");
  expect(await describeReply({ label: "unverified_historical_text" }, text)).toBe("Historical text · Unverified");
  expect(await describeReply({ ...evidence, runCompleted: true }, text)).toContain("Run completion verified");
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
