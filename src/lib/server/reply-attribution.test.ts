import { describe, expect, it } from "vitest";
import { checkReply, continueReply, PROFILE, sourceForLaunch } from "./reply-attribution";
import type { DaemonRequest } from "../coven-daemon";

const sessionId = "7a3f1e0c-2b4d-4c6e-8f90-a1b2c3d4e5f6";
const eventId = "1a3f1e0c-2b4d-4c6e-8f90-a1b2c3d4e5f6";
const receiptId = "2a3f1e0c-2b4d-4c6e-8f90-a1b2c3d4e5f6";
const source = { sessionId, eventId, receiptId };
const text = "The tide turns at nine";
const author = { familiarId: "nova", harness: "claude", bindingDigest: "a".repeat(64) };
const request = { kind: "launch" };
const data = JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text }] } });
const reply = { kind: "output", eventId, payload: { data } };
const base = { sessionId, author, request, conversationId: "thread" };
const reference = { ...base, profile: PROFILE, replyEventId: eventId, contentDigest: "b".repeat(64) };
const resolved = { ...base, contract: PROFILE, state: "verified", label: "direct_quotation",
  reply, continuation: { eligible: true } };
const action = { state: "verified", executor: author, observedResult: { status: "completed" },
  receipt: { eventId: receiptId, kind: "exit", digest: "c".repeat(64) } };

function daemon(...responses: unknown[]) {
  const calls: DaemonRequest[] = [];
  return { calls, call: async (req: DaemonRequest) => {
    calls.push(req);
    const data = responses.shift();
    return { ok: !!data, status: data ? 200 : 404, data };
  } };
}
const health = { capabilities: { replyAttributionContracts: [PROFILE] } };
const minted = { ...resolved, reference };

describe("Cave reply attribution", () => {
  it("never asks an older or incompatible daemon", async () => {
    for (const contracts of [undefined, [PROFILE + ".future"], PROFILE]) {
      const { call, calls } = daemon({ capabilities: { replyAttributionContracts: contracts } });
      expect(await checkReply(call, source, text, "nova")).toEqual({ label: "unverified" });
      expect(calls.map(c => c.path)).toEqual(["/api/v1/health"]);
    }
  });
  it("keeps session text and evidence off the presentation", async () => {
    const { call, calls } = daemon(health, minted, { ...resolved, action });
    expect(await checkReply(call, source, text, "nova")).toEqual({
      citation: expect.stringMatching(/^[a-f0-9]{64}$/), label: "direct_quotation", speaker: "nova", runCompleted: true, canContinue: true,
    });
    expect(calls[2].body).toEqual({ reference, action: { receiptEventId: receiptId } });
  });
  it("refuses missing and contradictory evidence", async () => {
    for (const result of [null, { state: "unknown" }, { ...resolved, label: "other" },
      { ...resolved, author: { ...author, familiarId: "other" } },
      { ...resolved, request: { kind: "other" } }, { ...resolved, conversationId: "other" }]) {
      expect(await checkReply(daemon(health, minted, result).call, source, text, "nova"))
        .toEqual({ label: "unverified" });
    }
  });
  it("does not attach evidence to a different display string or an echo", async () => {
    for (const raw of [text, data + "\n" + data, JSON.stringify({ type: "user", text })]) {
      const result = { ...resolved, reply: { ...reply, payload: { data: raw } } };
      expect(await checkReply(daemon(health, { ...result, reference }, result).call, source, text, "nova"))
        .toEqual({ label: "unverified" });
    }
    expect(await checkReply(daemon(health, minted, resolved).call, source, text + "!", "nova"))
      .toEqual({ label: "unverified" });
  });
  it("distinguishes historical, isolated, summary and represented speech", async () => {
    expect(await checkReply(daemon(health, { ...minted, state: "legacy", reference: null }).call,
      source, text, "nova")).toEqual({ label: "unverified_historical_text" });
    const isolated = { ...resolved, label: "isolated_session_output", conversationId: null };
    expect(await checkReply(daemon(health, { ...isolated, reference: { ...reference, conversationId: null } },
      isolated).call, source, text, "nova")).toMatchObject({ label: isolated.label, canContinue: false });
    const summary = { ...resolved, label: "attributed_summary", reply: { eventId, kind: "cast.summary", payload: { text } } };
    expect(await checkReply(daemon(health, { ...summary, reference }, summary).call, source, text, "nova"))
      .toMatchObject({ label: summary.label, canContinue: false });
    const role = { ...resolved, label: "represented_role", representedRole: "Editor" };
    expect(await checkReply(daemon(health, minted, role).call, { ...source, representedRole: "Editor" }, text, "nova"))
      .toMatchObject({ speaker: "nova", role: "Editor", label: role.label });
  });
  it("requires a matching completed exit even if the message claims success", async () => {
    for (const claim of [undefined, { ...action, state: "unverified" },
      { ...action, observedResult: { status: "failed" } }, { ...action, receipt: { ...action.receipt, eventId } }]) {
      expect(await checkReply(daemon(health, minted, { ...resolved, action: claim }).call, source, text, "nova"))
        .toMatchObject({ runCompleted: false });
    }
  });
});

it("revalidates a citation and never retries or rotates on refusal or ambiguous delivery", async () => {
  const view = await checkReply(daemon(health, minted, resolved).call, source, text, "nova");
  if (!("citation" in view)) throw new Error("expected a citation");
  const moved = daemon(health, minted, resolved);
  expect(await continueReply(moved.call, source, text, "nova", "wrong", "next")).toBe("unavailable");
  expect(moved.calls).toHaveLength(3);
  for (const [status, data, outcome] of [
    [409, { error: { code: "continuation_unavailable" } }, "unavailable"],
    [0, null, "unknown"],
    [201, { ok: true, contract: PROFILE, author, conversationId: "changed" }, "unknown"],
    [201, { ok: true, contract: PROFILE, author, conversationId: "thread" }, "delivered"],
  ] as const) {
    const { call, calls } = daemon(health, minted, resolved);
    const result = await continueReply(async req => {
      const fallback = await call(req);
      return req.path.endsWith("/continue") ? { ok: status === 201, status, data } : fallback;
    }, source, text, "nova", view.citation, "next");
    expect(result).toBe(outcome);
    expect(calls).toHaveLength(4);
    expect(calls[3]).toMatchObject({ path: "/api/v1/attribution/continue", retryTransportFailure: false,
      body: { reference, prompt: "next" } });
  }
});

it("ties desktop confirmation to one immutable proposal and discards expired requests", async () => {
  const { continuationReview } = await import("./continuation-review");
  let now = 0;
  const review = continuationReview(() => now);
  expect(review.propose("one", "original")).toBe(true);
  expect(review.propose("one", "replacement")).toBe(false);
  const id = review.read("one")!.id;
  expect(review.take("two", id)).toBeUndefined();
  expect(review.take("one", "other")).toBeUndefined();
  expect(review.take("one", id)).toBe("original");
  expect(review.take("one", id)).toBeUndefined();
  expect(review.propose("one", "later")).toBe(true);
  const next = review.read("one")!.id;
  now = 300_000;
  expect(review.take("one", next)).toBeUndefined();
});

it("requires a complete, unambiguous event page from this launch", async () => {
  const output = { id: eventId, session_id: sessionId, kind: "output" };
  const exit = { id: receiptId, session_id: sessionId, kind: "exit" };
  const page = { events: [output, exit], hasMore: false };
  expect(await sourceForLaunch(daemon(page).call, sessionId)).toEqual(source);
  for (const bad of [
    { ...page, hasMore: true },
    { events: [output] },
    ...[[exit], [output, output], [{ ...output, session_id: eventId }],
      [output, { ...exit, kind: "input" }], [output, { ...exit, kind: "output_truncated" }]]
      .map(events => ({ ...page, events })),
  ]) {
    expect(await sourceForLaunch(daemon(bad).call, sessionId)).toBeUndefined();
  }
});
